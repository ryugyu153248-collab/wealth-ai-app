import { z } from "zod";
import { CSV_COLUMNS } from "./csvTemplate";
import { extractJson, type LlmClient } from "../llm/llm";

/** LLM อ่านรูปเพื่อ "ถอดข้อความ" เท่านั้น: ห้ามเดาค่าที่อ่านไม่ออก (ให้เป็น null) และทุกแถวต้องผ่าน preview + ผู้ใช้ตรวจแก้ก่อนบันทึก */
const conf = z.enum(["high", "low"]);
const cell = z.union([z.string(), z.number()]).nullable().optional().transform((v) => (v === null || v === undefined ? null : String(v)));
const row = z.object({
  datetime: cell, type: cell, symbol: cell, quantity: cell, price_usd: cell, fx_rate: cell, fee_usd: cell,
  amount: cell, currency: cell, settle_currency: cell,
  confidence: z.record(z.string(), conf).optional().default({}),
});
const out = z.object({ rows: z.array(row).max(200) });

export interface ExtractedRow { values: Record<string, string>; lowConfidence: string[]; missingRequired: string[] }

export const SCREENSHOT_SYSTEM = `คุณถอดข้อมูลรายการซื้อขายหุ้นจากภาพหน้าจอประวัติคำสั่งซื้อขาย ตอบเป็น JSON เท่านั้น: {"rows":[{"datetime":"YYYY-MM-DD HH:mm"|null,"type":"buy"|"sell"|"dividend"|...|null,"symbol":string|null,"quantity":string|null,"price_usd":string|null,"fx_rate":string|null,"fee_usd":string|null,"amount":string|null,"currency":string|null,"settle_currency":string|null,"confidence":{"<field>":"high"|"low"}}]}
กฎ: คัดลอกตัวเลขตามที่เห็นในภาพเท่านั้น ห้ามคำนวณ ห้ามเดา ห้ามเติมค่าที่ไม่เห็น (ใส่ null) ถ้าอ่านไม่ชัดให้ confidence เป็น "low"`;

const REQUIRED: Record<string, string[]> = {
  buy: ["datetime", "symbol", "quantity", "price_usd", "fx_rate"],
  sell: ["datetime", "symbol", "quantity", "price_usd", "fx_rate"],
  dividend: ["datetime", "symbol", "amount", "fx_rate"],
};

export function normalizeExtraction(raw: unknown): ExtractedRow[] {
  const parsed = out.parse(raw);
  return parsed.rows.map((r) => {
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(r)) if (k !== "confidence" && v !== null) values[k] = String(v).trim();
    const low = Object.entries(r.confidence).filter(([, c]) => c === "low").map(([k]) => k);
    const missing = (REQUIRED[values.type ?? ""] ?? ["type"]).filter((f) => !values[f]);
    return { values, lowConfidence: low, missingRequired: missing };
  });
}

/** แถวที่ได้ -> CSV ตาม template (ช่องที่ไม่มีเว้นว่าง; ผู้ใช้แก้ในช่องข้อความแล้วเข้า preview ปกติ) */
export function toCsvText(rows: ExtractedRow[]): string {
  const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [CSV_COLUMNS.join(","), ...rows.map((r) => CSV_COLUMNS.map((c) => esc(c === "note" ? "จาก screenshot (ตรวจแล้ว)" : r.values[c] ?? "")).join(","))].join("\n");
}

export async function extractFromScreenshot(image: { mediaType: string; data: string }, llm: LlmClient): Promise<ExtractedRow[]> {
  const text = await llm.complete({ system: SCREENSHOT_SYSTEM, user: "ถอดรายการจากภาพนี้", imageBase64: image });
  return normalizeExtraction(extractJson(text));
}

export const ALLOWED_IMAGE = ["image/png", "image/jpeg", "image/webp"];
export const MAX_IMAGE_BYTES = 4_000_000;
