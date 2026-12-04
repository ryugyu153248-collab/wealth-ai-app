import { createHash } from "node:crypto";
import { dec } from "../money";
import type { TxDraft } from "../schemas";

const n = (v: string | null) => (v === null ? "" : dec(v).toFixed());

/** รูปแบบมาตรฐานของรายการ ใช้ทำ idempotency key (ไม่รวมช่อง note เพื่อให้แก้ note แล้วนำเข้าซ้ำไม่เกิดรายการซ้ำ) */
export function normalizeForKey(d: TxDraft): string {
  return JSON.stringify([
    new Date(d.executedAt).toISOString(), d.type, d.symbol ?? "", n(d.quantity), n(d.price), n(d.fxRate), n(d.fee),
    n(d.amount), d.currency ?? "", n(d.counterAmount), d.counterCurrency ?? "", d.settleCurrency ?? "",
  ]);
}

/** key = sha256(รายการ + ลำดับที่ซ้ำกันในไฟล์เดียวกัน) — นำเข้าไฟล์เดิมซ้ำจึงได้ key เดิมทุกครั้ง */
export function importKeys(drafts: TxDraft[], source: string): string[] {
  const seen = new Map<string, number>();
  return drafts.map((d) => {
    const norm = normalizeForKey(d);
    const occ = (seen.get(norm) ?? 0) + 1;
    seen.set(norm, occ);
    return "imp:" + createHash("sha256").update(`${source}|${norm}|#${occ}`).digest("hex");
  });
}

export function fileSha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** idempotency key ของ DCA = dca_plan_id + วันที่ของรอบ (ใช้ในเฟส 2) */
export function dcaIdempotencyKey(planId: string, cycleDate: string): string {
  return `dca:${planId}:${cycleDate}`;
}
