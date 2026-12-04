import type { SupabaseClient } from "@supabase/supabase-js";
import type { CostMethod } from "../ledger/types";
import { mapDbError, StoreError, type ApplyArgs, type AssetRow, type LedgerState, type LedgerStore } from "./store";

/** LedgerStore ตัวจริง: ใช้ Supabase client ของผู้ใช้ (JWT ของผู้ใช้ -> RLS + auth.uid() ทำงาน) */
export class SupabaseStore implements LedgerStore {
  constructor(private sb: SupabaseClient) {}

  async load(portfolioId: string): Promise<LedgerState> {
    const { data, error } = await this.sb.rpc("ledger_load", { p_portfolio: portfolioId });
    if (error) throw mapDbError(error.message);
    return data as LedgerState;
  }

  async ensureAsset(symbol: string): Promise<AssetRow> {
    const cols = "id, symbol, name, asset_class, currency, sector";
    const found = await this.sb.from("assets").select(cols).eq("symbol", symbol).maybeSingle();
    if (found.error) throw mapDbError(found.error.message);
    if (found.data) return found.data as AssetRow;
    const ins = await this.sb.from("assets").insert({ symbol }).select(cols).single();
    if (ins.error) {
      if (ins.error.code === "23505") { // ชนกับคำสั่งอื่นที่สร้างพร้อมกัน
        const again = await this.sb.from("assets").select(cols).eq("symbol", symbol).single();
        if (again.data) return again.data as AssetRow;
      }
      throw mapDbError(ins.error.message);
    }
    return ins.data as AssetRow;
  }

  async apply(a: ApplyArgs) {
    const { data, error } = await this.sb.rpc("ledger_apply", {
      p_portfolio: a.portfolioId, p_expected_version: a.expectedVersion, p_ops: a.ops, p_lots: a.lots, p_allocs: a.allocs,
      p_batch: a.batch ?? null, p_recon: a.recon ?? null,
    });
    if (error) throw mapDbError(error.message);
    const v = data as { version: number | string; inserted: number; updated: number };
    return { version: String(v.version), inserted: v.inserted, updated: v.updated };
  }

  async setMethod(a: { portfolioId: string; expectedVersion: string; method: CostMethod; impact: unknown; lots: Record<string, unknown>[]; allocs: Record<string, unknown>[] }) {
    const { data, error } = await this.sb.rpc("set_cost_method", {
      p_portfolio: a.portfolioId, p_expected_version: a.expectedVersion, p_method: a.method, p_impact: a.impact, p_lots: a.lots, p_allocs: a.allocs,
    });
    if (error) throw mapDbError(error.message);
    return { version: String((data as { version: number | string }).version) };
  }
}
export { StoreError };
