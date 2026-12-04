/**
 * ศูนย์กลางการคำนวณตัวเลขการเงินทั้งระบบ
 * - ใช้ decimal.js เท่านั้น (ห้าม float)
 * - precision/การปัดเศษกำหนดที่นี่ที่เดียว
 * - ปัดเศษเฉพาะตอน "แสดงผล" หรือ "บันทึกลงฐานข้อมูล" เท่านั้น
 */
import Decimal from "decimal.js";

export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);
export const ONE = new D(1);
/** ค่าความคลาดเคลื่อนที่ยอมรับได้ของจำนวนหุ้น (เท่ากับ scale ใน DB) */
export const SHARE_EPS = new D("1e-12");

export const DB_SCALE = 12; // numeric(38,12)
export const SHARE_DISPLAY_DP = 6; // เศษหุ้นแสดงอย่างน้อย 6 ตำแหน่ง
export const MONEY_DISPLAY_DP = 2;
export const FX_DISPLAY_DP = 4;

export type DecInput = Dec | string | number | bigint | null | undefined;

/** แปลงเป็น Decimal; ค่าจาก Supabase (numeric) มาเป็น string อยู่แล้ว */
export function dec(v: DecInput): Dec {
  if (v === null || v === undefined || v === "") return new D(0);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("ตัวเลขไม่ถูกต้อง (NaN/Infinity)");
    return new D(String(v));
  }
  const d = new D(v as string | Dec | bigint);
  if (d.isNaN()) throw new Error("ตัวเลขไม่ถูกต้อง");
  return d;
}

/** เหมือน dec แต่คืน null เมื่อไม่มีค่า */
export function decOrNull(v: DecInput): Dec | null {
  if (v === null || v === undefined || v === "") return null;
  return dec(v);
}

/** แปลงเป็น string สำหรับบันทึกลง numeric(38,12) */
export function toDb(v: Dec): string {
  return v.toDecimalPlaces(DB_SCALE, Decimal.ROUND_HALF_UP).toFixed();
}
export function toDbOrNull(v: Dec | null): string | null {
  return v === null ? null : toDb(v);
}

export function isZero(v: Dec): boolean {
  return v.abs().lte(SHARE_EPS);
}

// ---------- รูปแบบการแสดงผล (ปัดตรงนี้เท่านั้น) ----------
function group(s: string): string {
  const neg = s.startsWith("-");
  const [i, f] = (neg ? s.slice(1) : s).split(".");
  const gi = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + gi + (f !== undefined ? "." + f : "");
}
export function fmtFixed(v: Dec, dp: number): string {
  return group(v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP).toFixed(dp));
}
export const fmtMoney = (v: Dec) => fmtFixed(v, MONEY_DISPLAY_DP);
export const fmtShares = (v: Dec) => fmtFixed(v, SHARE_DISPLAY_DP);
export const fmtFx = (v: Dec) => fmtFixed(v, FX_DISPLAY_DP);
export function fmtSigned(v: Dec, dp = MONEY_DISPLAY_DP): string {
  const s = fmtFixed(v, dp);
  return v.gt(0) && !s.startsWith("-") ? "+" + s : s;
}
export function fmtPct(v: Dec | null, dp = 2): string {
  if (v === null) return "ไม่มีข้อมูล";
  return fmtSigned(v.mul(100), dp) + "%";
}
export function ratio(num: Dec, den: Dec): Dec | null {
  return den.isZero() ? null : num.div(den);
}
