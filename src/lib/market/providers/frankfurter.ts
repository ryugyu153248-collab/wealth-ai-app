import { ProviderError, type Fetcher, type FxResult, type MarketProvider } from "../types";

const NAME = "frankfurter";

/** Frankfurter (อัตราอ้างอิง ECB รายวัน, ไม่ต้องใช้ key): {base,date,rates:{THB}} — เป็นข้อมูลสิ้นวัน ไม่ใช่เรตธนาคาร/Dime */
export function frankfurter(): MarketProvider {
  return {
    name: NAME,
    async getFx(pair, f: Fetcher, now): Promise<FxResult> {
      let res;
      try {
        res = await f("https://api.frankfurter.dev/v1/latest?base=USD&symbols=THB");
      } catch (e) {
        throw new ProviderError("network", NAME, (e as Error).message);
      }
      if (res.status === 429) throw new ProviderError("rate_limit", NAME, "HTTP 429");
      if (res.status >= 400) throw new ProviderError("network", NAME, `HTTP ${res.status}`);
      let b: { date?: string; rates?: { THB?: number } };
      try {
        b = (await res.json()) as typeof b;
      } catch {
        throw new ProviderError("parse", NAME, "ตอบกลับไม่ใช่ JSON");
      }
      const r = b.rates?.THB;
      if (typeof r !== "number" || !b.date) throw new ProviderError("no_data", NAME, "ไม่มีเรต THB");
      return { pair, rate: String(r), rateDate: b.date, source: NAME, dataClass: "end_of_day", fetchedAt: now.toISOString() };
    },
  };
}
