import { D } from "../money";
import type { Bar } from "./types";

export interface Flagged {
  bar: Bar;
  flagged: boolean;
  /** true = ห้ามเก็บ/ห้ามใช้ (เช่น ราคา ≤ 0) ; false+flagged = เก็บไว้แต่ติดธง */
  rejected: boolean;
  reason: string | null;
}

export const DEFAULT_JUMP_PCT = 40;

/** ตรวจความผิดปกติ: ราคา ≤ 0 / OHLC ขัดกันเอง / วันต่อวันกระโดดเกิน jumpPct% */
export function flagBars(bars: Bar[], jumpPct = DEFAULT_JUMP_PCT): Flagged[] {
  const out: Flagged[] = [];
  let prev: Bar | null = null;
  for (const bar of bars) {
    const reasons: string[] = [];
    let rejected = false;
    const close = safe(bar.close);
    if (close === null || close.lte(0)) {
      rejected = true;
      reasons.push("ราคาปิดเป็น 0/ลบ/ไม่ใช่ตัวเลข");
    }
    for (const k of ["open", "high", "low"] as const) {
      const v = bar[k];
      if (v !== null && (safe(v) === null || safe(v)!.lte(0))) {
        rejected = true;
        reasons.push(`${k} เป็น 0/ลบ`);
      }
    }
    if (!rejected) {
      const hi = bar.high === null ? null : safe(bar.high);
      const lo = bar.low === null ? null : safe(bar.low);
      if (hi && lo && hi.lt(lo)) reasons.push("high < low");
      if (close && hi && close.gt(hi)) reasons.push("close > high");
      if (close && lo && close.lt(lo)) reasons.push("close < low");
      if (prev && close) {
        const pc = safe(prev.close);
        if (pc && pc.gt(0)) {
          const chg = close.minus(pc).div(pc).abs().times(100);
          if (chg.gt(jumpPct)) reasons.push(`ราคาเปลี่ยน ${chg.toFixed(1)}% จากวันก่อนหน้า (เกิน ${jumpPct}%)`);
        }
      }
    }
    out.push({ bar, flagged: reasons.length > 0, rejected, reason: reasons.length ? reasons.join("; ") : null });
    if (!rejected) prev = bar;
  }
  return out;
}

function safe(s: string) {
  try {
    const d = new D(s);
    return d.isNaN() ? null : d;
  } catch {
    return null;
  }
}

/** ความสดของข้อมูลรายวัน: ปล่อยให้ช้าได้ 4 วันปฏิทิน (ครอบคลุมเสาร์-อาทิตย์+วันหยุด) ก่อนเตือน */
export const STALE_DAYS = 4;
export function freshness(lastBarDate: string | null, now: Date): { stale: boolean; ageDays: number | null } {
  if (!lastBarDate) return { stale: true, ageDays: null };
  const age = Math.floor((now.getTime() - new Date(lastBarDate + "T00:00:00Z").getTime()) / 86_400_000);
  return { stale: age > STALE_DAYS, ageDays: age };
}
