import { computeLedger } from "../ledger/engine";
import type { LedgerCorpAction, LedgerTx } from "../ledger/types";
import { ZERO, dec, type Dec } from "../money";

export interface SeriesPoint {
  date: string;
  valueThb: Dec;
  principalThb: Dec; // ต้นทุนของหุ้นที่ถือ ณ วันนั้น (รวมค่าธรรมเนียม)
  fxCarried: boolean; // true = ใช้เรตของวันก่อนหน้า (ไม่มีเรตวันนั้น)
}
export interface SeriesResult {
  points: SeriesPoint[];
  /** วันที่ข้ามไปเพราะไม่มีราคาของบางสินทรัพย์ที่ถืออยู่ หรือไม่มีเรตเลย (ไม่แต่งตัวเลขแทน) */
  skipped: { date: string; reason: string }[];
}

/** มูลค่าพอร์ตเทียบเงินต้นรายวัน จากธุรกรรม + ราคาปิดจริงในแคช; ราคา = ปิดล่าสุดที่ไม่เกินวันนั้น (carry-forward ไม่เกิน maxCarryDays) */
export function portfolioSeries(p: {
  transactions: LedgerTx[];
  corporateActions: LedgerCorpAction[];
  method: "WAC" | "FIFO";
  dates: string[]; // เรียงเก่า -> ใหม่
  closes: Map<string, { date: string; close: string }[]>; // assetId -> แท่งเรียงตามวัน
  fx: { date: string; rate: string }[]; // เรียงตามวัน
  maxCarryDays?: number;
}): SeriesResult {
  const carry = p.maxCarryDays ?? 5;
  const points: SeriesPoint[] = [];
  const skipped: { date: string; reason: string }[] = [];
  for (const date of p.dates) {
    const end = new Date(date + "T23:59:59Z");
    const L = computeLedger({ transactions: p.transactions.filter((t) => new Date(t.executedAt) <= end), corporateActions: p.corporateActions.filter((c) => new Date(c.effectiveAt) <= end), method: p.method, now: end });
    const fxRow = lastOnOrBefore(p.fx, date);
    if (!fxRow || ageDays(fxRow.date, date) > carry) { skipped.push({ date, reason: "ไม่มีอัตราแลกเปลี่ยน" }); continue; }
    let value = ZERO, principal = ZERO, missing: string | null = null;
    for (const pos of L.positions.values()) {
      if (pos.qty.lte(0)) continue;
      const bar = lastOnOrBefore(p.closes.get(pos.assetId) ?? [], date);
      if (!bar || ageDays(bar.date, date) > carry) { missing = pos.assetId; break; }
      value = value.plus(pos.qty.times(dec(bar.close)).times(dec(fxRow.rate)));
      principal = principal.plus(pos.costThb);
    }
    if (missing) { skipped.push({ date, reason: `ไม่มีราคาของสินทรัพย์ ${missing}` }); continue; }
    points.push({ date, valueThb: value, principalThb: principal, fxCarried: fxRow.date !== date });
  }
  return { points, skipped };
}

function lastOnOrBefore<T extends { date: string }>(rows: T[], date: string): T | null {
  let r: T | null = null;
  for (const x of rows) { if (x.date <= date) r = x; else break; }
  return r;
}
function ageDays(a: string, b: string) {
  return Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86_400_000);
}
