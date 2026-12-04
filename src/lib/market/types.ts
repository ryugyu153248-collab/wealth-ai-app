/** ชนิดข้อมูลตลาด — ทุกค่าติดป้ายแหล่งที่มา/ประเภท/เวลาอัปเดต (กฎความถูกต้องของข้อมูล) */
export type DataClass = "realtime" | "delayed" | "end_of_day";

export interface Bar {
  date: string; // YYYY-MM-DD
  open: string | null;
  high: string | null;
  low: string | null;
  close: string;
  volume: string | null;
}

export interface BarsResult {
  symbol: string;
  bars: Bar[]; // เรียงวันเก่า -> ใหม่
  source: string;
  dataClass: DataClass;
  fetchedAt: string; // ISO
}

export interface QuoteResult {
  symbol: string;
  price: string;
  asOf: string | null; // เวลาของราคาจากผู้ให้บริการ (ถ้ามี)
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
}

export interface FxResult {
  pair: string; // USDTHB
  rate: string;
  rateDate: string;
  source: string;
  dataClass: DataClass;
  fetchedAt: string;
}

export type ProviderErrorKind = "rate_limit" | "auth" | "network" | "parse" | "no_data" | "unsupported" | "quota_local";

export class ProviderError extends Error {
  constructor(public kind: ProviderErrorKind, public provider: string, message: string) {
    super(`[${provider}] ${kind}: ${message}`);
  }
}

/** fetch แบบฉีดได้ (ทดสอบด้วยของปลอม; production ใช้ global fetch ฝั่งเซิร์ฟเวอร์เท่านั้น) */
export interface HttpResponseLike {
  status: number;
  json(): Promise<unknown>;
}
export type Fetcher = (url: string) => Promise<HttpResponseLike>;

export interface MarketProvider {
  readonly name: string;
  getDailyBars?(symbol: string, size: number, f: Fetcher, now: Date): Promise<BarsResult>;
  getQuote?(symbol: string, f: Fetcher, now: Date): Promise<QuoteResult>;
  getFx?(pair: "USDTHB", f: Fetcher, now: Date): Promise<FxResult>;
}
