import { txDraftSchema } from "../schemas";
import type { ImportParser, ParseResult, ParsedRow } from "./types";

export const CSV_COLUMNS = [
  "datetime", "type", "symbol", "quantity", "price_usd", "fx_rate", "fee_usd", "amount",
  "currency", "counter_amount", "counter_currency", "settle_currency", "amount_thb", "note",
] as const;

export const CSV_TEMPLATE_TEXT =
  CSV_COLUMNS.join(",") + "\n" +
  "2025-01-15 21:30,buy,NVDA,0.123456,140.25,34.10,0,,,,,THB,,ตัวอย่าง DEMO ซื้อ\n" +
  "2025-02-03,dividend,NVDA,,,34.50,,0.02,USD,,,THB,,ตัวอย่าง DEMO ปันผล\n";

const TYPE_ALIASES: Record<string, string> = {
  buy: "buy", ซื้อ: "buy", sell: "sell", ขาย: "sell", dividend: "dividend", ปันผล: "dividend",
  tax: "tax", ภาษี: "tax", fee: "fee", ค่าธรรมเนียม: "fee", fx_exchange: "fx_exchange", แลกเงิน: "fx_exchange",
  deposit: "deposit", ฝาก: "deposit", withdraw: "withdraw", ถอน: "withdraw",
  share_adjustment: "share_adjustment", cash_adjustment: "cash_adjustment",
};

/** CSV ตาม RFC 4180 แบบย่อ: รองรับ "..." , "" ในเครื่องหมายคำพูด, CRLF, BOM */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQ = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
      else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

/** วันที่ไม่มี offset ถือเป็นเวลาไทย (+07:00); ถ้ามีแต่วันที่ใช้เวลา 12:00 */
export function normalizeDateTime(input: string): string | null {
  const s = input.trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:\d{2})?$/);
  if (!m) return null;
  const [, y, mo, d, h = "12", mi = "00", sec = "00", tz = "+07:00"] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${sec}${tz}`;
  const probe = new Date(Date.UTC(+y, +mo - 1, +d));
  if (probe.getUTCMonth() !== +mo - 1 || probe.getUTCDate() !== +d || +h > 23 || +mi > 59 || +sec > 59) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t.toISOString();
}

export function parseCsvTemplate(text: string): ParseResult {
  const base: ParseResult = { parserId: "csv_template", rows: [], fileErrors: [] };
  if (!text.trim()) return { ...base, fileErrors: ["ไฟล์ว่างเปล่า"] };
  const table = parseCsv(text);
  const header = table[0].map((h) => h.trim().toLowerCase());
  const missing = ["datetime", "type"].filter((c) => !header.includes(c));
  const unknown = header.filter((h) => h && !(CSV_COLUMNS as readonly string[]).includes(h));
  if (missing.length) return { ...base, fileErrors: [`ไม่พบคอลัมน์ที่จำเป็น: ${missing.join(", ")} — ใช้ไฟล์ template ของระบบ`] };
  if (unknown.length) return { ...base, fileErrors: [`พบคอลัมน์ที่ระบบไม่รู้จัก: ${unknown.join(", ")}`] };
  if (table.length < 2) return { ...base, fileErrors: ["ไม่มีข้อมูลหลังหัวตาราง"] };

  const rows: ParsedRow[] = table.slice(1).map((cells, idx) => {
    const line = idx + 2;
    const raw: Record<string, string> = {};
    header.forEach((h, i) => { raw[h] = (cells[i] ?? "").trim(); });
    const issues: ParsedRow["issues"] = [];
    const type = TYPE_ALIASES[raw.type?.toLowerCase() ?? ""] ?? TYPE_ALIASES[raw.type ?? ""];
    if (!type) issues.push({ field: "type", message: `ประเภทรายการไม่รู้จัก: "${raw.type}"`, level: "error" });
    const executedAt = normalizeDateTime(raw.datetime ?? "");
    if (!executedAt) issues.push({ field: "datetime", message: `วันที่-เวลาไม่ถูกต้อง: "${raw.datetime}" (ใช้ YYYY-MM-DD หรือ YYYY-MM-DD HH:mm)`, level: "error" });
    if (issues.length) return { line, draft: null, issues, raw };

    const parsed = txDraftSchema.safeParse({
      type, executedAt, symbol: raw.symbol, quantity: raw.quantity, price: raw.price_usd, fxRate: raw.fx_rate,
      fee: raw.fee_usd, amount: raw.amount, currency: raw.currency?.toUpperCase(), counterAmount: raw.counter_amount,
      counterCurrency: raw.counter_currency?.toUpperCase(), settleCurrency: raw.settle_currency?.toUpperCase(),
      amountThbActual: raw.amount_thb, note: raw.note,
    });
    if (!parsed.success) {
      return {
        line, draft: null, raw,
        issues: parsed.error.issues.map((i) => ({ field: String(i.path[0] ?? ""), message: i.message, level: "error" as const })),
      };
    }
    return { line, draft: parsed.data, issues, raw };
  });
  return { ...base, rows };
}

export const csvTemplateParser: ImportParser = {
  id: "csv_template",
  label: "CSV template ของระบบ (กรอกจาก Excel / Google Sheets)",
  status: "ready",
  accepts: [".csv", "text/csv"],
  parse: parseCsvTemplate,
};
