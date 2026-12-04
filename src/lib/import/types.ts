import type { TxDraft } from "../schemas";

export interface RowIssue { field: string; message: string; level: "error" | "warn" }

export interface ParsedRow {
  /** บรรทัดในไฟล์ (นับจาก 1 รวมหัวตาราง) */
  line: number;
  draft: TxDraft | null;
  issues: RowIssue[];
  /** ข้อมูลดิบ เก็บไว้แสดงใน preview */
  raw: Record<string, string>;
}

export interface ParseResult {
  parserId: string;
  rows: ParsedRow[];
  /** ข้อผิดพลาดระดับไฟล์ (เช่น หัวตารางไม่ครบ ไฟล์ว่าง) */
  fileErrors: string[];
}

/** parser แบบ adapter: เพิ่มรูปแบบใหม่ (Dime statement / email / screenshot) ได้โดยไม่แก้ส่วนอื่น */
export interface ImportParser {
  id: string;
  label: string;
  /** "ready" = ใช้ได้ ; "awaiting_sample" = รอไฟล์ตัวอย่างจริงก่อนเขียน (ห้ามเดารูปแบบ) */
  status: "ready" | "awaiting_sample";
  statusNote?: string;
  accepts: string[];
  parse(text: string): ParseResult;
}
