import { describe, expect, it } from "vitest";
import { flagBars, freshness } from "../../src/lib/market/anomaly";
import { MemoryCache } from "../../src/lib/market/cache";
import { QuotaTracker } from "../../src/lib/market/quota";
import { getBars, getFx, type Deps } from "../../src/lib/market/service";
import { twelveData } from "../../src/lib/market/providers/twelvedata";
import { finnhub } from "../../src/lib/market/providers/finnhub";
import { frankfurter } from "../../src/lib/market/providers/frankfurter";
import type { Fetcher, MarketProvider } from "../../src/lib/market/types";
import { ProviderError } from "../../src/lib/market/types";

// หมายเหตุ: ข้อมูลทั้งหมดในไฟล์นี้เป็น "fixture ที่เขียนเองตามรูปแบบเอกสาร" ไม่ใช่การตอบจริงจาก API (sandbox เรียกโฮสต์ตลาดไม่ได้)
const NOW = new Date("2026-01-12T00:00:00Z"); // จันทร์
const ok = (body: unknown, status = 200): Fetcher => async () => ({ status, json: async () => body });
const tdBody = (rows: [string, string][]) => ({
  status: "ok",
  values: rows.map(([d, c]) => ({ datetime: d, open: c, high: c, low: c, close: c, volume: "1000" })),
});

function deps(providers: MarketProvider[], f: Fetcher, cache = new MemoryCache(), quota = new QuotaTracker()): Deps {
  return { providers, cache, quota, fetcher: f, now: () => NOW };
}

describe("M01-M05 anomaly flags", () => {
  const bar = (date: string, close: string, o: Partial<Record<"open" | "high" | "low", string>> = {}) => ({ date, open: o.open ?? close, high: o.high ?? close, low: o.low ?? close, close, volume: null });
  it("M01 ราคา 0 ถูกปฏิเสธ", () => {
    const [r] = flagBars([bar("2026-01-02", "0")]);
    expect(r.rejected).toBe(true);
  });
  it("M02 ราคาติดลบถูกปฏิเสธ", () => {
    expect(flagBars([bar("2026-01-02", "-5")])[0].rejected).toBe(true);
  });
  it("M03 กระโดด 50% ติดธงแต่ไม่ปฏิเสธ", () => {
    const r = flagBars([bar("2026-01-02", "100"), bar("2026-01-03", "150")]);
    expect(r[1].flagged).toBe(true);
    expect(r[1].rejected).toBe(false);
  });
  it("M04 กระโดด 10% ไม่ติดธง", () => {
    const r = flagBars([bar("2026-01-02", "100"), bar("2026-01-03", "110")]);
    expect(r[1].flagged).toBe(false);
  });
  it("M05 high<low ติดธง", () => {
    expect(flagBars([bar("2026-01-02", "10", { high: "9", low: "11" })])[0].flagged).toBe(true);
  });
});

describe("M06-M07 freshness", () => {
  it("M06 ศุกร์->จันทร์ (3 วัน) ยังไม่ stale", () => {
    expect(freshness("2026-01-09", NOW)).toEqual({ stale: false, ageDays: 3 });
  });
  it("M07 เก่า 10 วัน = stale; ไม่มีข้อมูล = stale", () => {
    expect(freshness("2026-01-02", NOW).stale).toBe(true);
    expect(freshness(null, NOW).stale).toBe(true);
  });
});

describe("M08-M12 provider parsing & error mapping", () => {
  it("M08 twelvedata parse ปกติ", async () => {
    const r = await twelveData("k").getDailyBars!("NVDA", 2, ok(tdBody([["2026-01-08", "180.5"], ["2026-01-09", "182"]])), NOW);
    expect(r.bars.map((b) => b.close)).toEqual(["180.5", "182"]);
    expect(r.dataClass).toBe("end_of_day");
  });
  it("M09 twelvedata HTTP 429 -> rate_limit", async () => {
    await expect(twelveData("k").getDailyBars!("NVDA", 2, ok({}, 429), NOW)).rejects.toMatchObject({ kind: "rate_limit" });
  });
  it("M10 twelvedata 200 + code 429 ในเนื้อหา -> rate_limit", async () => {
    await expect(twelveData("k").getDailyBars!("NVDA", 2, ok({ status: "error", code: 429, message: "limit" }), NOW)).rejects.toMatchObject({ kind: "rate_limit" });
  });
  it("M11 finnhub symbol ไม่รู้จัก (c=0,t=0) -> no_data", async () => {
    await expect(finnhub("k").getQuote!("ZZZZ", ok({ c: 0, t: 0 }), NOW)).rejects.toMatchObject({ kind: "no_data" });
  });
  it("M12 finnhub ปกติ ติดป้าย delayed (ไม่สมมติ real-time)", async () => {
    const q = await finnhub("k").getQuote!("NVDA", ok({ c: 181.2, t: 1767830400 }), NOW);
    expect(q.price).toBe("181.2");
    expect(q.dataClass).toBe("delayed");
  });
  it("M13 frankfurter parse เรต", async () => {
    const r = await frankfurter().getFx!("USDTHB", ok({ base: "USD", date: "2026-01-09", rates: { THB: 32.1 } }), NOW);
    expect(r.rate).toBe("32.1");
    expect(r.dataClass).toBe("end_of_day");
  });
  it("M14 JSON พัง -> parse", async () => {
    const f: Fetcher = async () => ({ status: 200, json: async () => { throw new Error("x"); } });
    await expect(twelveData("k").getDailyBars!("NVDA", 2, f, NOW)).rejects.toMatchObject({ kind: "parse" });
  });
});

describe("M20-M29 fallback + cache + stale", () => {
  const failing = (kind: "rate_limit" | "network"): MarketProvider => ({
    name: "primary",
    async getDailyBars() {
      throw new ProviderError(kind, "primary", "down");
    },
  });
  const working = (rows: [string, string][]): MarketProvider => ({
    name: "backup",
    async getDailyBars(symbol) {
      return { symbol, bars: rows.map(([date, close]) => ({ date, open: close, high: close, low: close, close, volume: null })), source: "backup", dataClass: "end_of_day", fetchedAt: NOW.toISOString() };
    },
  });
  const noFetch: Fetcher = async () => { throw new Error("no http"); };

  it("M20 หลัก 429 -> ใช้สำรอง และไม่ stale", async () => {
    const v = await getBars("NVDA", deps([failing("rate_limit"), working([["2026-01-09", "100"]])], noFetch));
    expect(v?.source).toBe("backup");
    expect(v?.stale).toBe(false);
    expect(v?.attempts.map((a) => a.ok)).toEqual([false, true]);
  });
  it("M21 หลักล่ม+สำรองล่ม+มีแคช -> แสดงแคชพร้อม stale", async () => {
    const cache = new MemoryCache();
    await cache.writeBars("NVDA", [{ bar: { date: "2026-01-09", open: "1", high: "1", low: "1", close: "1", volume: null }, flagged: false, reason: null }], { source: "old", dataClass: "end_of_day", fetchedAt: "2026-01-09T22:00:00Z" });
    const v = await getBars("NVDA", deps([failing("network"), failing("rate_limit")], noFetch, cache));
    expect(v?.fromCache).toBe(true);
    expect(v?.stale).toBe(true);
    expect(v?.staleReason).toContain("แคช");
  });
  it("M22 ล่มทั้งหมดและไม่มีแคช -> null (ไม่มีข้อมูล ไม่แต่งตัวเลข)", async () => {
    expect(await getBars("NVDA", deps([failing("network")], noFetch))).toBeNull();
  });
  it("M23 ทุกแถวราคา 0 -> ไม่เขียนแคช และถือว่าล้มเหลว", async () => {
    const cache = new MemoryCache();
    const v = await getBars("NVDA", deps([working([["2026-01-09", "0"]])], noFetch, cache));
    expect(v).toBeNull();
    expect(await cache.readBars("NVDA")).toBeNull();
  });
  it("M24 แถวราคา 0 ถูกตัดออก แถวดีถูกเก็บ", async () => {
    const cache = new MemoryCache();
    const v = await getBars("NVDA", deps([working([["2026-01-08", "0"], ["2026-01-09", "100"]])], noFetch, cache));
    expect(v?.bars.map((b) => b.date)).toEqual(["2026-01-09"]);
  });
  it("M25 หมดโควตารายวันของหลัก -> ข้ามไปสำรองโดยไม่เรียกหลัก", async () => {
    let called = 0;
    const primary: MarketProvider = { name: "primary", async getDailyBars() { called++; throw new Error("should not"); } };
    const quota = new QuotaTracker({ primary: { perDay: 1, perMinute: 8 }, backup: { perDay: 10, perMinute: 8 } }, { primary: 1 });
    const v = await getBars("NVDA", deps([primary, working([["2026-01-09", "100"]])], noFetch, new MemoryCache(), quota));
    expect(called).toBe(0);
    expect(v?.source).toBe("backup");
    expect(v?.attempts[0].error).toContain("โควตา");
  });
  it("M26 แท่งล่าสุดเก่า 10 วัน -> stale แม้ดึงสำเร็จ", async () => {
    const v = await getBars("NVDA", deps([working([["2026-01-02", "100"]])], noFetch));
    expect(v?.stale).toBe(true);
    expect(v?.fromCache).toBe(false);
  });
  it("M27 โควตาต่อนาที: ครบ 8 ครั้งต้องรอ แล้วปล่อยหลังพ้น 60 วินาที", () => {
    const q = new QuotaTracker({ p: { perDay: 800, perMinute: 8 } });
    for (let i = 0; i < 8; i++) q.consume("p", NOW);
    expect(q.waitSeconds("p", NOW)).toBe(60);
    expect(q.waitSeconds("p", new Date(NOW.getTime() + 61_000))).toBe(0);
  });
  it("M28 FX: ผู้ให้บริการหลักล่ม -> ใช้สำรอง", async () => {
    const p1: MarketProvider = { name: "p1", async getFx() { throw new ProviderError("network", "p1", "x"); } };
    const p2: MarketProvider = { name: "p2", async getFx() { return { pair: "USDTHB", rate: "32.5", rateDate: "2026-01-09", source: "p2", dataClass: "end_of_day", fetchedAt: NOW.toISOString() }; } };
    const v = await getFx(deps([p1, p2], noFetch));
    expect(v?.source).toBe("p2");
    expect(v?.stale).toBe(false);
  });
  it("M29 FX เรตผิดปกติ (3.2) ถูกปฏิเสธ ไม่ใช้", async () => {
    const p: MarketProvider = { name: "p", async getFx() { return { pair: "USDTHB", rate: "3.2", rateDate: "2026-01-09", source: "p", dataClass: "end_of_day", fetchedAt: NOW.toISOString() }; } };
    expect(await getFx(deps([p], noFetch))).toBeNull();
  });
});
