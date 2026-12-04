import { describe, expect, it } from "vitest";
import { CSV_COLUMNS, CSV_TEMPLATE_TEXT, normalizeDateTime, parseCsv, parseCsvTemplate } from "../../src/lib/import/csvTemplate";
import { dcaIdempotencyKey, importKeys } from "../../src/lib/import/hash";
import { PARSERS } from "../../src/lib/import/registry";
import { txDraftSchema } from "../../src/lib/schemas";

const H = CSV_COLUMNS.join(",");

describe("T30 CSV template parser", () => {
  it("อ่านไฟล์ตัวอย่างของระบบได้ครบ", () => {
    const r = parseCsvTemplate(CSV_TEMPLATE_TEXT);
    expect(r.fileErrors).toEqual([]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows.every((x) => x.draft && x.issues.length === 0)).toBe(true);
    expect(r.rows[0].draft!.executedAt).toBe("2025-01-15T14:30:00.000Z"); // 21:30 เวลาไทย
    expect(r.rows[0].draft!.quantity).toBe("0.123456");
  });
  it("รองรับ CRLF, BOM, เครื่องหมายคำพูดและคอมมาใน note", () => {
    const csv = `﻿${H}\r\n2025-01-15,buy,nvda,1,100,34,0,,,,,THB,,"ซื้อ, ""DCA"""\r\n`;
    const r = parseCsvTemplate(csv);
    expect(r.rows[0].draft!.symbol).toBe("NVDA");
    expect(r.rows[0].draft!.note).toBe('ซื้อ, "DCA"');
  });
  it("ประเภทภาษาไทย", () => {
    const r = parseCsvTemplate(`${H}\n2025-01-15,ซื้อ,NVDA,1,100,34,0,,,,,THB,,\n`);
    expect(r.rows[0].draft!.type).toBe("buy");
  });
  it("แถวผิดถูกไฮไลต์พร้อมเหตุผล และไม่กระทบแถวอื่น", () => {
    const r = parseCsvTemplate(`${H}\n2025-01-15,buy,NVDA,abc,100,34,0,,,,,THB,,\n2025-01-16,buy,NVDA,1,0,34,0,,,,,THB,,\n2025-13-40,buy,NVDA,1,100,34,0,,,,,THB,,\n2025-01-17,buy,NVDA,1,100,34,0,,,,,THB,,\n`);
    expect(r.rows.map((x) => x.draft === null)).toEqual([true, true, true, false]);
    expect(r.rows[0].issues[0].field).toBe("quantity");
    expect(r.rows[1].issues[0].field).toBe("price");
    expect(r.rows[2].issues[0].field).toBe("datetime");
  });
  it("ไฟล์ผิดรูปแบบ: ไม่มีหัวตาราง / ว่าง / คอลัมน์แปลก", () => {
    expect(parseCsvTemplate("").fileErrors).toHaveLength(1);
    expect(parseCsvTemplate("a,b,c\n1,2,3\n").fileErrors[0]).toMatch(/คอลัมน์ที่จำเป็น/);
    expect(parseCsvTemplate(`${H},foo\n`).fileErrors[0]).toMatch(/ไม่รู้จัก/);
    expect(parseCsvTemplate(`${H}\n`).fileErrors[0]).toMatch(/ไม่มีข้อมูล/);
  });
  it("วันที่ในอนาคตถูกปฏิเสธ และวันที่ไม่มีจริง (31 ก.พ.) ถูกปฏิเสธ", () => {
    expect(normalizeDateTime("2025-02-31")).toBeNull();
    const r = parseCsvTemplate(`${H}\n2099-01-01,buy,NVDA,1,100,34,0,,,,,THB,,\n`);
    expect(r.rows[0].issues[0].field).toBe("executedAt");
  });
  it("parseCsv ไม่ตัดแถวว่าง", () => expect(parseCsv("a,b\n\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]));
});

describe("T31 Idempotency key ของการนำเข้า", () => {
  const rows = (csv: string) => parseCsvTemplate(csv).rows.map((r) => r.draft!);
  const f = `${H}\n2025-01-15,buy,NVDA,1,100,34,0,,,,,THB,,\n2025-01-15,buy,NVDA,1,100,34,0,,,,,THB,,\n2025-01-16,sell,NVDA,1,110,34,0,,,,,THB,,\n`;
  it("ไฟล์เดิมนำเข้าซ้ำ -> key ชุดเดิมทุกตัว", () => {
    expect(importKeys(rows(f), "csv")).toEqual(importKeys(rows(f), "csv"));
  });
  it("รายการเหมือนกันสองบรรทัดในไฟล์เดียว -> key ต่างกัน (ไม่ถูกมองเป็นซ้ำ)", () => {
    const k = importKeys(rows(f), "csv");
    expect(new Set(k).size).toBe(3);
  });
  it("แก้ note ไม่ทำให้ key เปลี่ยน", () => {
    const a = importKeys(rows(`${H}\n2025-01-15,buy,NVDA,1,100,34,0,,,,,THB,,a\n`), "csv");
    const b = importKeys(rows(`${H}\n2025-01-15,buy,NVDA,1,100,34,0,,,,,THB,,b\n`), "csv");
    expect(a).toEqual(b);
  });
  it("ตัวเลขเท่ากันแต่เขียนต่างกัน (1 กับ 1.000) -> key เดียวกัน", () => {
    const a = importKeys(rows(`${H}\n2025-01-15,buy,NVDA,1,100,34,0,,,,,THB,,\n`), "csv");
    const b = importKeys(rows(`${H}\n2025-01-15,buy,NVDA,1.000,100.00,34.0,0,,,,,THB,,\n`), "csv");
    expect(a).toEqual(b);
  });
  it("DCA key = plan + วันที่รอบ", () => expect(dcaIdempotencyKey("p1", "2025-03-01")).toBe("dca:p1:2025-03-01"));
});

describe("T32 ช่องทางที่ยังรอไฟล์จริงต้องไม่เดา", () => {
  it("parser ของ Dime statement ไม่พร้อมใช้งานและคืน error", () => {
    const p = PARSERS.find((x) => x.id === "dime_statement")!;
    expect(p.status).toBe("awaiting_sample");
    expect(p.parse("anything").fileErrors).toHaveLength(1);
    expect(p.parse("anything").rows).toHaveLength(0);
  });
});

describe("T33 zod: ตรวจ input ของธุรกรรม", () => {
  const ok = { type: "buy", executedAt: "2025-01-01T00:00:00Z", symbol: "nvda", quantity: "1,000.5", price: "10", fxRate: "34", settleCurrency: "THB" };
  it("ผ่านและ normalize (ตัด , และทำตัวพิมพ์ใหญ่)", () => {
    const r = txDraftSchema.parse(ok);
    expect(r.symbol).toBe("NVDA");
    expect(r.quantity).toBe("1000.5");
  });
  it("ปฏิเสธ: ราคา 0 / ไม่มี FX / ขาด symbol / fx_exchange สกุลเดียวกัน / ปรับยอดไม่มีเหตุผล", () => {
    expect(txDraftSchema.safeParse({ ...ok, price: "0" }).success).toBe(false);
    expect(txDraftSchema.safeParse({ ...ok, fxRate: "" }).success).toBe(false);
    expect(txDraftSchema.safeParse({ ...ok, symbol: "" }).success).toBe(false);
    expect(txDraftSchema.safeParse({ type: "fx_exchange", executedAt: "2025-01-01T00:00:00Z", amount: "1", counterAmount: "1", currency: "USD", counterCurrency: "USD" }).success).toBe(false);
    expect(txDraftSchema.safeParse({ type: "cash_adjustment", executedAt: "2025-01-01T00:00:00Z", amount: "5", currency: "THB" }).success).toBe(false);
  });
});
