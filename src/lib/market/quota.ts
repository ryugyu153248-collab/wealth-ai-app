/** งบเรียกใช้ต่อผู้ให้บริการ (แผนฟรี) — ตัวเลขเป็นค่าตั้งต้นที่ต้องยืนยันกับเอกสารทางการ ปรับได้ที่นี่ */
export interface Budget {
  perDay: number;
  perMinute: number;
}
export const DEFAULT_BUDGETS: Record<string, Budget> = {
  twelvedata: { perDay: 800, perMinute: 8 },
  finnhub: { perDay: 60 * 60 * 24, perMinute: 60 },
  frankfurter: { perDay: 1000, perMinute: 60 },
};

export class QuotaTracker {
  private day = new Map<string, number>();
  private minute = new Map<string, number[]>();
  constructor(private budgets: Record<string, Budget> = DEFAULT_BUDGETS, initialDay: Record<string, number> = {}) {
    for (const [k, v] of Object.entries(initialDay)) this.day.set(k, v);
  }
  /** วินาทีที่ต้องรอจึงจะเรียกได้ (0 = เรียกได้เลย, Infinity = หมดงบรายวัน) */
  waitSeconds(provider: string, now: Date): number {
    const b = this.budgets[provider];
    if (!b) return 0;
    if ((this.day.get(provider) ?? 0) >= b.perDay) return Infinity;
    const recent = (this.minute.get(provider) ?? []).filter((t) => now.getTime() - t < 60_000);
    if (recent.length >= b.perMinute) return Math.ceil((60_000 - (now.getTime() - recent[0])) / 1000);
    return 0;
  }
  consume(provider: string, now: Date) {
    this.day.set(provider, (this.day.get(provider) ?? 0) + 1);
    const recent = (this.minute.get(provider) ?? []).filter((t) => now.getTime() - t < 60_000);
    recent.push(now.getTime());
    this.minute.set(provider, recent);
  }
  usedToday(provider: string) {
    return this.day.get(provider) ?? 0;
  }
}
