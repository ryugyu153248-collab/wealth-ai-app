import { describe, expect, it } from "vitest";
import { dedupeNews, fetchCompanyNews, fetchEarnings, titleHash } from "../../src/lib/news/news";
import { extractJson, summarizeNewsTh, type LlmClient } from "../../src/lib/llm/llm";
import type { Fetcher } from "../../src/lib/market/types";

// fixture เขียนเองตามรูปแบบเอกสาร ไม่ใช่การตอบจริงของ API
const ok = (body: unknown, status = 200): Fetcher => async () => ({ status, json: async () => body });

describe("N01-N08 ข่าว", () => {
  it("N01 พาดหัวต่างเครื่องหมาย/ตัวพิมพ์ = hash เดียวกัน", () => {
    expect(titleHash("NVIDIA beats Q3 estimates!")).toBe(titleHash("  nvidia  BEATS q3 estimates "));
  });
  it("N02 dedupe: url ซ้ำ และพาดหัวซ้ำต่างแหล่ง ถูกตัด เก็บฉบับเก่าสุด", () => {
    const base = { symbol: "NVDA", source: "x" };
    const r = dedupeNews([
      { ...base, url: "https://a/1", headline: "Big news", publishedAt: "2026-01-02T10:00:00Z" },
      { ...base, url: "https://b/9", headline: "big NEWS", publishedAt: "2026-01-02T09:00:00Z" },
      { ...base, url: "https://a/1", headline: "Other", publishedAt: "2026-01-02T11:00:00Z" },
      { ...base, url: "https://c/3", headline: "Different", publishedAt: "2026-01-02T12:00:00Z" },
    ]);
    expect(r.map((x) => x.url)).toEqual(["https://b/9", "https://c/3"]);
  });
  it("N03 พาดหัวเดียวกันต่าง symbol ไม่ถูกตัด", () => {
    const r = dedupeNews([{ symbol: "A", source: "x", url: "u1", headline: "h", publishedAt: "2026-01-01T00:00:00Z" }, { symbol: "B", source: "x", url: "u2", headline: "h", publishedAt: "2026-01-01T00:00:00Z" }]);
    expect(r).toHaveLength(2);
  });
  it("N04 parse company-news และข้ามแถวพัง", async () => {
    const r = await fetchCompanyNews("NVDA", "2026-01-01", "2026-01-05", "k", ok([{ headline: "H", url: "https://x/1", source: "S", datetime: 1767830400 }, { headline: "", url: "bad", datetime: 1 }]));
    expect(r).toHaveLength(1);
    expect(r[0].publishedAt).toBe("2026-01-08T00:00:00.000Z");
  });
  it("N05 429 -> rate_limit; ไม่ใช่ array -> parse", async () => {
    await expect(fetchCompanyNews("X", "a", "b", "k", ok([], 429))).rejects.toMatchObject({ kind: "rate_limit" });
    await expect(fetchCompanyNews("X", "a", "b", "k", ok({ error: "x" }))).rejects.toMatchObject({ kind: "parse" });
  });
  it("N06 earnings: parse และข้ามแถววันที่พัง; 403 -> auth", async () => {
    const r = await fetchEarnings("2026-01-01", "2026-01-31", "k", ok({ earningsCalendar: [{ symbol: "NVDA", date: "2026-02-25", hour: "amc" }, { symbol: "X", date: "bad" }] }));
    expect(r).toEqual([{ symbol: "NVDA", date: "2026-02-25", detail: { hour: "amc" } }]);
    await expect(fetchEarnings("a", "b", "k", ok({}, 403))).rejects.toMatchObject({ kind: "auth" });
  });
  it("N07 LLM สรุป: รับ JSON ครอบ ```json และตรวจ schema", async () => {
    const llm: LlmClient = { complete: async () => '```json\n{"summary_th":"บริษัทประกาศผลประกอบการ","sentiment":"positive"}\n```' };
    expect(await summarizeNewsTh("h", null, llm)).toEqual({ summary_th: "บริษัทประกาศผลประกอบการ", sentiment: "positive" });
  });
  it("N08 LLM ตอบ sentiment นอกรายการ/ไม่ใช่ JSON -> throw (ไม่เก็บค่าเดา)", async () => {
    await expect(summarizeNewsTh("h", null, { complete: async () => '{"summary_th":"x","sentiment":"bullish"}' })).rejects.toThrow();
    await expect(summarizeNewsTh("h", null, { complete: async () => "ไม่มี json" })).rejects.toThrow();
    expect(extractJson('text {"a":1}')).toEqual({ a: 1 });
  });
});

import { extractFromScreenshot, normalizeExtraction, toCsvText } from "../../src/lib/import/screenshot";
import { csvTemplateParser } from "../../src/lib/import/csvTemplate";

describe("S50-S55 screenshot import (LLM จำลอง — ไม่ได้ทดสอบกับ LLM/ภาพจริง)", () => {
  const fake = (json: unknown): LlmClient => ({ complete: async () => JSON.stringify(json) });
  it("S50 แถวสมบูรณ์ -> CSV -> ผ่าน csv parser เดิมได้ draft", async () => {
    const rows = await extractFromScreenshot({ mediaType: "image/png", data: "x" }, fake({ rows: [{ datetime: "2026-01-05 21:30", type: "buy", symbol: "NVDA", quantity: "0.5", price_usd: "180.25", fx_rate: "32.1", fee_usd: "0", settle_currency: "THB" }] }));
    expect(rows[0].missingRequired).toEqual([]);
    const parsed = csvTemplateParser.parse(toCsvText(rows));
    expect(parsed.fileErrors).toEqual([]);
    expect(parsed.rows[0].draft?.symbol).toBe("NVDA");
  });
  it("S51 ช่องที่ LLM ไม่เห็นเป็น null -> ไม่ถูกเติมค่า และถูกรายงานว่าขาด", () => {
    const [r] = normalizeExtraction({ rows: [{ datetime: "2026-01-05", type: "buy", symbol: "NVDA", quantity: "1", price_usd: null }] });
    expect(r.values.price_usd).toBeUndefined();
    expect(r.missingRequired).toContain("price_usd");
    expect(r.missingRequired).toContain("fx_rate");
  });
  it("S52 ความมั่นใจต่ำถูกส่งต่อให้ UI ไฮไลต์", () => {
    const [r] = normalizeExtraction({ rows: [{ type: "buy", symbol: "NVDA", confidence: { symbol: "low", quantity: "high" } }] });
    expect(r.lowConfidence).toEqual(["symbol"]);
  });
  it("S53 ตัวเลขที่เป็น number ถูกแปลงเป็น string; โครงสร้างผิดถูกปฏิเสธ", () => {
    expect(normalizeExtraction({ rows: [{ type: "buy", quantity: 0.5 }] })[0].values.quantity).toBe("0.5");
    expect(() => normalizeExtraction({ rows: "nope" })).toThrow();
  });
  it("S54 CSV escape: คอมมาใน note/ค่า ไม่ทำให้คอลัมน์เลื่อน", () => {
    const csv = toCsvText([{ values: { type: "buy", symbol: 'A,"B' }, lowConfidence: [], missingRequired: [] }]);
    expect(csv.split("\n")[1]).toContain('"A,""B"');
  });
  it("S55 ไม่ใช่ JSON -> throw (ไม่สร้างรายการจากข้อความมั่ว)", async () => {
    await expect(extractFromScreenshot({ mediaType: "image/png", data: "x" }, { complete: async () => "อ่านไม่ออก" })).rejects.toThrow();
  });
});
