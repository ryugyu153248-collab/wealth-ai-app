import { flagBars, freshness } from "./anomaly";
import type { MarketCache } from "./cache";
import { QuotaTracker } from "./quota";
import { ProviderError, type Bar, type DataClass, type Fetcher, type MarketProvider } from "./types";

export interface Attempt {
  provider: string;
  ok: boolean;
  error?: string;
}

export interface MarketBarsView {
  symbol: string;
  bars: Bar[];
  flaggedDates: string[];
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
  lastBarDate: string;
  /** true = ข้อมูลเก่า (ดึงใหม่ไม่ได้หรือแท่งล่าสุดเก่าเกินกำหนด) -> UI ต้องเตือนและห้ามวิเคราะห์เป็นข้อมูลล่าสุด */
  stale: boolean;
  staleReason: string | null;
  fromCache: boolean;
  attempts: Attempt[];
}

export interface Deps {
  providers: MarketProvider[]; // เรียงตามลำดับ: ตัวแรก = หลัก, ที่เหลือ = สำรอง
  cache: MarketCache;
  quota: QuotaTracker;
  fetcher: Fetcher;
  now: () => Date;
}

/** ดึงแท่งราคารายวัน: ลองตามลำดับ (ข้ามตัวที่หมดโควตา) -> ตรวจความผิดปกติ -> เขียนแคช; ล้มเหลวทั้งหมดใช้แคชและติด stale; ไม่มีแคช = null ("ไม่มีข้อมูล") */
export async function getBars(symbol: string, deps: Deps, size = 400): Promise<MarketBarsView | null> {
  const attempts: Attempt[] = [];
  const now = deps.now();
  for (const p of deps.providers) {
    if (!p.getDailyBars) continue;
    const wait = deps.quota.waitSeconds(p.name, now);
    if (wait > 0) {
      attempts.push({ provider: p.name, ok: false, error: wait === Infinity ? "หมดโควตารายวัน (ข้าม)" : `เกินโควตาต่อนาที (รอ ${wait}s)` });
      continue;
    }
    deps.quota.consume(p.name, now);
    try {
      const r = await p.getDailyBars(symbol, size, deps.fetcher, now);
      const flagged = flagBars(r.bars);
      const kept = flagged.filter((f) => !f.rejected);
      if (kept.length === 0) throw new ProviderError("parse", p.name, "ทุกแถวไม่ผ่านการตรวจความผิดปกติ");
      await deps.cache.writeBars(symbol, kept.map((f) => ({ bar: f.bar, flagged: f.flagged, reason: f.reason })), {
        source: r.source,
        dataClass: r.dataClass,
        fetchedAt: r.fetchedAt,
      });
      attempts.push({ provider: p.name, ok: true });
      return view(symbol, kept.map((f) => f.bar), kept.filter((f) => f.flagged).map((f) => f.bar.date), r.source, r.dataClass, r.fetchedAt, false, attempts, now, null);
    } catch (e) {
      attempts.push({ provider: p.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const cached = await deps.cache.readBars(symbol);
  if (!cached || cached.bars.length === 0) return null;
  const reason = "ดึงข้อมูลใหม่ไม่สำเร็จจากผู้ให้บริการทุกราย จึงแสดงข้อมูลจากแคช";
  return view(symbol, cached.bars, cached.flaggedDates, cached.source, cached.dataClass, cached.fetchedAt, true, attempts, now, reason);
}

function view(symbol: string, bars: Bar[], flaggedDates: string[], source: string, dataClass: DataClass, fetchedAt: string, fromCache: boolean, attempts: Attempt[], now: Date, cacheReason: string | null): MarketBarsView {
  const last = bars[bars.length - 1].date;
  const fr = freshness(last, now);
  const reasons: string[] = [];
  if (cacheReason) reasons.push(cacheReason);
  if (fr.stale) reasons.push(`แท่งราคาล่าสุดคือ ${last} (เก่า ${fr.ageDays} วัน)`);
  return { symbol, bars, flaggedDates, source, dataClass, fetchedAt, lastBarDate: last, stale: fromCache || fr.stale, staleReason: reasons.length ? reasons.join(" / ") : null, fromCache, attempts };
}

export interface FxView {
  rate: string;
  rateDate: string;
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
  attempts: Attempt[];
}

/** อัตรา USD/THB: ผู้ให้บริการตามลำดับ -> แคช(stale) -> null */
export async function getFx(deps: Deps): Promise<FxView | null> {
  const attempts: Attempt[] = [];
  const now = deps.now();
  for (const p of deps.providers) {
    if (!p.getFx) continue;
    const wait = deps.quota.waitSeconds(p.name, now);
    if (wait > 0) {
      attempts.push({ provider: p.name, ok: false, error: "เกินโควตา (ข้าม)" });
      continue;
    }
    deps.quota.consume(p.name, now);
    try {
      const r = await p.getFx("USDTHB", deps.fetcher, now);
      const n = Number(r.rate);
      if (!Number.isFinite(n) || n <= 0) throw new ProviderError("parse", p.name, "เรตเป็น 0/ลบ");
      // THB/USD ปกติอยู่ราว 25-45; นอกช่วง 15-60 ถือว่าผิดปกติและไม่ใช้
      if (n < 15 || n > 60) {
        await deps.cache.writeFx(r, true);
        throw new ProviderError("parse", p.name, `เรต ${r.rate} ผิดปกติ (นอกช่วง 15–60)`);
      }
      await deps.cache.writeFx(r, false);
      attempts.push({ provider: p.name, ok: true });
      const fr = freshness(r.rateDate, now);
      return { rate: r.rate, rateDate: r.rateDate, source: r.source, dataClass: r.dataClass, fetchedAt: r.fetchedAt, stale: fr.stale, staleReason: fr.stale ? `เรตล่าสุดวันที่ ${r.rateDate}` : null, attempts };
    } catch (e) {
      attempts.push({ provider: p.name, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const c = await deps.cache.readFx("USDTHB");
  if (!c) return null;
  return { ...c, stale: true, staleReason: "ดึงเรตใหม่ไม่สำเร็จ จึงแสดงเรตจากแคช", attempts };
}
