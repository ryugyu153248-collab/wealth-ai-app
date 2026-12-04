import type { SupabaseClient } from "@supabase/supabase-js";
import { matchCycles, type CycleMatch } from "@/lib/planning/dca";
import { dec } from "@/lib/money";
import type { LedgerState } from "@/lib/service/store";

export interface PlanRow { id: string; name: string; asset_id: string; symbol: string; amount_thb: string; frequency: "weekly" | "biweekly" | "monthly"; day_of_cycle: number | null; start_date: string; active: boolean }
export interface PlanStats { plan: PlanRow; cycles: CycleMatch[]; done: number; missed: number; next: string | null; investedThb: string }

export async function loadPlans(sb: SupabaseClient, state: LedgerState, today = new Date().toISOString().slice(0, 10)): Promise<PlanStats[]> {
  const { data, error } = await sb.from("dca_plans").select("id,name,asset_id,amount_thb,frequency,day_of_cycle,start_date,active,assets(symbol)").order("created_at");
  if (error) throw new Error(error.message);
  const buys = state.transactions.filter((t) => t.type === "buy" && !t.deleted_at && t.asset_id).map((t) => ({
    txId: t.id, assetId: t.asset_id!, date: new Date(new Date(t.executed_at).getTime() + 7 * 3600_000).toISOString().slice(0, 10), // วันที่ตามเวลาไทย
    amountThb: t.amount_thb_actual ?? "0",
  }));
  return (data ?? []).map((p: any) => {
    const plan: PlanRow = { id: p.id, name: p.name, asset_id: p.asset_id, symbol: p.assets?.symbol ?? "?", amount_thb: String(p.amount_thb), frequency: p.frequency, day_of_cycle: p.day_of_cycle, start_date: p.start_date, active: p.active };
    const cycles = matchCycles({ id: plan.id, assetId: plan.asset_id, frequency: plan.frequency, startDate: plan.start_date, dayOfCycle: plan.day_of_cycle }, buys, today);
    const doneTx = new Set(cycles.filter((c) => c.status === "done").map((c) => c.txId));
    const invested = buys.filter((b) => doneTx.has(b.txId)).reduce((s, b) => s.plus(dec(b.amountThb)), dec(0));
    return { plan, cycles, done: doneTx.size, missed: cycles.filter((c) => c.status === "missed").length, next: cycles.find((c) => c.status === "upcoming")?.cycleDate ?? null, investedThb: invested.toFixed() };
  });
}
