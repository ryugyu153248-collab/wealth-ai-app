import type { MarketCache } from "./cache";
import { getBars, getFx, type Deps } from "./service";

export interface SyncReport {
  fx: { ok: boolean; source?: string; stale?: boolean };
  symbols: { symbol: string; ok: boolean; source?: string; stale?: boolean; skippedFresh?: boolean; error?: string }[];
  deferred: string[]; // ยังไม่ได้ดึงในรอบนี้ (เกิน maxPerRun) — รอบถัดไปจะได้ก่อนเพราะเก่าที่สุด
}

/** ดึงข้อมูลตลาดให้ชุด symbol: ข้ามตัวที่แคชสดอยู่แล้ว, ทำตัวที่เก่าที่สุดก่อน, จำกัดจำนวนต่อรอบให้อยู่ในโควตา/เวลาของฟังก์ชัน */
export async function syncMarket(symbols: string[], deps: Deps, cache: MarketCache, opts: { maxPerRun?: number; freshHours?: number } = {}): Promise<SyncReport> {
  const max = opts.maxPerRun ?? 6;
  const freshMs = (opts.freshHours ?? 12) * 3_600_000;
  const now = deps.now().getTime();
  const uniq = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const aged = await Promise.all(uniq.map(async (s) => ({ s, at: (await cache.readBars(s))?.fetchedAt ?? null })));
  aged.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const report: SyncReport = { fx: { ok: false }, symbols: [], deferred: [] };
  const fx = await getFx(deps);
  report.fx = fx ? { ok: true, source: fx.source, stale: fx.stale } : { ok: false };
  let done = 0;
  for (const { s, at } of aged) {
    if (at && now - new Date(at).getTime() < freshMs) { report.symbols.push({ symbol: s, ok: true, skippedFresh: true }); continue; }
    if (done >= max) { report.deferred.push(s); continue; }
    done++;
    const v = await getBars(s, deps);
    report.symbols.push(v ? { symbol: s, ok: true, source: v.source, stale: v.stale } : { symbol: s, ok: false, error: "ไม่มีข้อมูล" });
  }
  return report;
}
