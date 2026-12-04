import type { CostMethod, LedgerCorpAction, LedgerTx } from "../ledger/types";

export interface AssetRow { id: string; symbol: string; name: string | null; asset_class: string; currency: string; sector: string | null }
export interface DbTxRow {
  id: string; type: LedgerTx["type"]; executed_at: string; created_at: string; asset_id: string | null;
  quantity: string | null; price: string | null; fx_rate: string | null; fee: string | null; amount: string | null;
  currency: LedgerTx["currency"]; counter_amount: string | null; counter_currency: LedgerTx["counterCurrency"];
  settle_currency: LedgerTx["settleCurrency"]; amount_thb_actual: string | null; note: string | null;
  idempotency_key: string; import_batch_id: string | null; deleted_at: string | null;
}
export interface DbCaRow {
  id: string; action_type: LedgerCorpAction["actionType"]; asset_id: string; new_asset_id: string | null;
  ratio_new: string | null; ratio_old: string | null; effective_at: string; created_at: string; note: string | null;
  idempotency_key: string; deleted_at: string | null;
}
export interface LedgerState {
  portfolio: { id: string; name: string; cost_method: CostMethod; ledger_version: string };
  assets: AssetRow[];
  transactions: DbTxRow[];
  corporate_actions: DbCaRow[];
  manual_quotes: { kind: "price" | "fx"; symbol: string; value: string; as_of: string }[];
}

export type Op = { table: "transactions" | "corporate_actions"; op: "insert" | "update" | "soft_delete" | "restore"; id?: string; data?: Record<string, unknown> };

export interface ApplyArgs {
  portfolioId: string; expectedVersion: string; ops: Op[];
  lots: Record<string, unknown>[]; allocs: Record<string, unknown>[];
  batch?: Record<string, unknown> | null; recon?: Record<string, unknown> | null;
}

/** ชั้นเก็บข้อมูล: Supabase (production) และ pg ตรง (integration test) ใช้ interface เดียวกัน */
export interface LedgerStore {
  load(portfolioId: string): Promise<LedgerState>;
  ensureAsset(symbol: string): Promise<AssetRow>;
  apply(args: ApplyArgs): Promise<{ version: string; inserted: number; updated: number }>;
  setMethod(args: { portfolioId: string; expectedVersion: string; method: CostMethod; impact: unknown; lots: Record<string, unknown>[]; allocs: Record<string, unknown>[] }): Promise<{ version: string }>;
}

/** ข้อผิดพลาดจากฐานข้อมูลที่แปลงเป็นรหัสแล้ว */
export class StoreError extends Error {
  constructor(public code: "version_conflict" | "negative_shares" | "idempotency_conflict" | "forbidden" | "future_date" | "other", message: string, public detail?: string) {
    super(message);
  }
}

/** แปลงข้อความ exception ของ Postgres ที่เรากำหนดเองเป็น StoreError */
export function mapDbError(message: string): StoreError {
  const m = message.replace(/^.*?ERROR:\s*/s, "");
  if (m.startsWith("version_conflict")) return new StoreError("version_conflict", "ข้อมูลพอร์ตถูกแก้ไขจากที่อื่น กรุณาลองใหม่");
  if (m.startsWith("negative_shares")) return new StoreError("negative_shares", `จำนวนหุ้นจะติดลบ (${m.split(":")[1] ?? ""})`, m.split(":")[1]);
  if (m.startsWith("idempotency_conflict")) return new StoreError("idempotency_conflict", "รายการนี้ถูกบันทึกไว้แล้ว", m.split(":")[1]);
  if (m.startsWith("forbidden") || m.includes("permission denied")) return new StoreError("forbidden", "ไม่มีสิทธิ์เข้าถึงข้อมูลนี้");
  if (m.startsWith("future_date")) return new StoreError("future_date", "วันที่อยู่ในอนาคต");
  return new StoreError("other", message);
}
