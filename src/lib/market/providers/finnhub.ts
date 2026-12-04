import { ProviderError, type Fetcher, type MarketProvider, type QuoteResult } from "../types";

const NAME = "finnhub";

/** Finnhub /quote: {c,d,dp,h,l,o,pc,t}. symbol ไม่รู้จักจะได้ c=0,t=0 -> no_data */
export function finnhub(token: string): MarketProvider {
  return {
    name: NAME,
    async getQuote(symbol, f: Fetcher, now): Promise<QuoteResult> {
      let res;
      try {
        res = await f(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(token)}`);
      } catch (e) {
        throw new ProviderError("network", NAME, (e as Error).message);
      }
      if (res.status === 429) throw new ProviderError("rate_limit", NAME, "HTTP 429");
      if (res.status === 401 || res.status === 403) throw new ProviderError("auth", NAME, `HTTP ${res.status}`);
      if (res.status >= 500) throw new ProviderError("network", NAME, `HTTP ${res.status}`);
      let b: Record<string, unknown>;
      try {
        b = (await res.json()) as Record<string, unknown>;
      } catch {
        throw new ProviderError("parse", NAME, "ตอบกลับไม่ใช่ JSON");
      }
      const c = b.c;
      const t = Number(b.t);
      if (typeof c !== "number" || !Number.isFinite(c)) throw new ProviderError("parse", NAME, "ไม่มีฟิลด์ c");
      if (c === 0 && (!t || t === 0)) throw new ProviderError("no_data", NAME, `ไม่มีข้อมูล ${symbol}`);
      // ไม่สมมติว่าเป็น real-time: ติดป้าย "delayed" จนกว่าจะยืนยันกับแผนที่ใช้จริง
      return {
        symbol,
        price: String(c),
        asOf: t ? new Date(t * 1000).toISOString() : null,
        source: NAME,
        dataClass: "delayed",
        fetchedAt: now.toISOString(),
      };
    },
  };
}
