import { ProviderError, type BarsResult, type Fetcher, type FxResult, type MarketProvider } from "../types";

const NAME = "twelvedata";

/** Twelve Data: time_series รายวัน; ข้อผิดพลาดอาจมาเป็น HTTP 429 หรือ 200 + {status:"error",code} */
export function twelveData(apiKey: string): MarketProvider {
  const base = "https://api.twelvedata.com";
  async function call(path: string, f: Fetcher): Promise<Record<string, unknown>> {
    let res;
    try {
      res = await f(`${base}${path}&apikey=${encodeURIComponent(apiKey)}`);
    } catch (e) {
      throw new ProviderError("network", NAME, (e as Error).message);
    }
    if (res.status === 429) throw new ProviderError("rate_limit", NAME, "HTTP 429");
    if (res.status === 401 || res.status === 403) throw new ProviderError("auth", NAME, `HTTP ${res.status}`);
    let body: Record<string, unknown>;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      throw new ProviderError("parse", NAME, "ตอบกลับไม่ใช่ JSON");
    }
    if (body.status === "error") {
      const code = Number(body.code);
      if (code === 429) throw new ProviderError("rate_limit", NAME, String(body.message));
      if (code === 401 || code === 403) throw new ProviderError("auth", NAME, String(body.message));
      if (code === 404 || code === 400) throw new ProviderError("no_data", NAME, String(body.message));
      throw new ProviderError("parse", NAME, `code ${code}: ${body.message}`);
    }
    if (res.status >= 500) throw new ProviderError("network", NAME, `HTTP ${res.status}`);
    return body;
  }
  const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));
  return {
    name: NAME,
    async getDailyBars(symbol, size, f, now): Promise<BarsResult> {
      const b = await call(`/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=${size}&order=ASC`, f);
      const values = b.values;
      if (!Array.isArray(values) || values.length === 0) throw new ProviderError("no_data", NAME, `ไม่มีข้อมูล ${symbol}`);
      const bars = values.map((v: Record<string, unknown>) => {
        const close = str(v.close);
        if (!str(v.datetime) || close === null) throw new ProviderError("parse", NAME, "แถวข้อมูลไม่ครบ");
        return { date: String(v.datetime).slice(0, 10), open: str(v.open), high: str(v.high), low: str(v.low), close, volume: str(v.volume) };
      });
      // ไม่สมมติว่าแผนฟรีให้ real-time: ติดป้าย "end_of_day" (แท่งรายวัน)
      return { symbol, bars, source: NAME, dataClass: "end_of_day", fetchedAt: now.toISOString() };
    },
    async getFx(pair, f, now): Promise<FxResult> {
      const b = await call(`/time_series?symbol=USD/THB&interval=1day&outputsize=1`, f);
      const v = Array.isArray(b.values) ? (b.values[0] as Record<string, unknown> | undefined) : undefined;
      if (!v || !str(v.close) || !str(v.datetime)) throw new ProviderError("no_data", NAME, "ไม่มีข้อมูลอัตราแลกเปลี่ยน");
      return { pair, rate: String(v.close), rateDate: String(v.datetime).slice(0, 10), source: NAME, dataClass: "end_of_day", fetchedAt: now.toISOString() };
    },
  };
}
