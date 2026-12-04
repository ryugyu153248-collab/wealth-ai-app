import { csvTemplateParser } from "./csvTemplate";
import type { ImportParser } from "./types";

/**
 * Dime! ไม่มี API สาธารณะ และเรายังไม่มีไฟล์ตัวอย่างจริง จึง "ไม่เดา" รูปแบบ statement:
 * รายการด้านล่างแสดงใน UI เป็นช่องทางที่ยังรอไฟล์ตัวอย่าง (parse() จะไม่ถูกเรียก)
 */
const awaiting = (id: string, label: string, note: string): ImportParser => ({
  id, label, status: "awaiting_sample", statusNote: note, accepts: [],
  parse: () => ({ parserId: id, rows: [], fileErrors: ["parser นี้ยังไม่พร้อมใช้งาน — รอไฟล์ตัวอย่างจริงจาก Dime!"] }),
});

export const PARSERS: ImportParser[] = [
  csvTemplateParser,
  awaiting("dime_statement", "Statement จาก Dime! (PDF/CSV)", "รอไฟล์ตัวอย่างจริงที่ลบข้อมูลส่วนตัวแล้ว — ไม่เดารูปแบบไฟล์"),
  awaiting("dime_email", "อีเมลยืนยันรายการจาก Dime!", "เฟส 2 — รอตัวอย่างอีเมลจริง"),
  awaiting("dime_screenshot", "Screenshot ประวัติคำสั่งซื้อขาย (LLM อ่านรูป)", "เฟส 2"),
];
export const getParser = (id: string) => PARSERS.find((p) => p.id === id);
