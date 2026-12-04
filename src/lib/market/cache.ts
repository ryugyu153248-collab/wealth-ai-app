import type { Bar, DataClass, FxResult } from "./types";

export interface CachedBars {
  bars: Bar[];
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
  flaggedDates: string[];
}
export interface CachedFx {
  rate: string;
  rateDate: string;
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
}

/** ที่เก็บแคช (production = Supabase ด้วย service role ฝั่งเซิร์ฟเวอร์; ทดสอบ = หน่วยความจำ) */
export interface MarketCache {
  readBars(symbol: string): Promise<CachedBars | null>;
  writeBars(symbol: string, rows: { bar: Bar; flagged: boolean; reason: string | null }[], meta: { source: string; dataClass: DataClass; fetchedAt: string }): Promise<void>;
  readFx(pair: string): Promise<CachedFx | null>;
  writeFx(fx: FxResult, flagged: boolean): Promise<void>;
}

export class MemoryCache implements MarketCache {
  bars = new Map<string, CachedBars>();
  fx = new Map<string, CachedFx>();
  async readBars(symbol: string) {
    return this.bars.get(symbol) ?? null;
  }
  async writeBars(symbol: string, rows: { bar: Bar; flagged: boolean; reason?: string | null }[], meta: { source: string; dataClass: DataClass; fetchedAt: string }) {
    this.bars.set(symbol, { bars: rows.map((r) => r.bar), flaggedDates: rows.filter((r) => r.flagged).map((r) => r.bar.date), ...meta });
  }
  async readFx(pair: string) {
    return this.fx.get(pair) ?? null;
  }
  /** เรตที่ติดธงผิดปกติ "ห้ามถูกอ่านกลับมาใช้" (production: เก็บไว้เพื่อตรวจสอบ แต่ readFx กรอง flagged=false) */
  async writeFx(fx: FxResult, flagged: boolean) {
    if (flagged) return;
    this.fx.set(fx.pair, { rate: fx.rate, rateDate: fx.rateDate, source: fx.source, dataClass: fx.dataClass, fetchedAt: fx.fetchedAt });
  }
}
