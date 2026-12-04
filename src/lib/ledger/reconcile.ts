/** กระทบยอดกับตัวเลขที่เห็นในแอป Dime! และสร้างรายการปรับยอด (พร้อมเหตุผล) */
import { Dec, ZERO, dec, isZero, toDb } from "../money";
import type { LedgerResult } from "./types";

export interface ObservedBalances {
  shares: Record<string, string>;          // symbol -> จำนวนหุ้นในแอป Dime!
  cash: { THB?: string; USD?: string };
}
export interface ReconItem {
  kind: "shares" | "cash";
  key: string;                              // symbol หรือ THB/USD
  assetId?: string;
  app: Dec;
  system: Dec;
  diff: Dec;                                // app - system
  matched: boolean;
}

export function reconcile(
  ledger: LedgerResult, assetIdBySymbol: Map<string, string>, observed: ObservedBalances,
): ReconItem[] {
  const items: ReconItem[] = [];
  const symbols = new Set<string>(Object.keys(observed.shares).map((s) => s.toUpperCase()));
  // หุ้นที่ระบบมีแต่ไม่ได้กรอกในแอป ถือว่าแอปมี 0 เพื่อให้เห็นส่วนต่าง
  for (const [sym, id] of assetIdBySymbol) if (ledger.positions.has(id)) symbols.add(sym);
  for (const sym of [...symbols].sort()) {
    const id = assetIdBySymbol.get(sym);
    const raw = observed.shares[sym] ?? observed.shares[sym.toLowerCase()];
    const app = raw === undefined || raw === "" ? ZERO : dec(raw);
    const system = id ? (ledger.positions.get(id)?.qty ?? ZERO) : ZERO;
    const diff = app.minus(system);
    items.push({ kind: "shares", key: sym, assetId: id, app, system, diff, matched: isZero(diff) });
  }
  for (const cur of ["THB", "USD"] as const) {
    const raw = observed.cash[cur];
    if (raw === undefined || raw === "") continue;
    const app = dec(raw), system = ledger.cash[cur], diff = app.minus(system);
    items.push({ kind: "cash", key: cur, app, system, diff, matched: diff.abs().lt("0.005") });
  }
  return items;
}

/** แปลงส่วนต่างเป็นรายการปรับยอด (ต้องมีเหตุผลเสมอ) */
export function buildAdjustmentRows(
  items: ReconItem[], reason: string, executedAtIso: string, newId: () => string,
) {
  if (!reason.trim()) throw new Error("ต้องระบุเหตุผลในการปรับยอด");
  return items.filter((i) => !i.matched).map((i) => {
    const base = { id: newId(), executed_at: executedAtIso, note: `ปรับยอดตามแอป Dime!: ${reason.trim()}`, fee: "0" };
    return i.kind === "shares"
      ? { table: "transactions" as const, op: "insert" as const, data: { ...base, type: "share_adjustment", asset_id: i.assetId, quantity: toDb(i.diff) } }
      : { table: "transactions" as const, op: "insert" as const, data: { ...base, type: "cash_adjustment", amount: toDb(i.diff), currency: i.key } };
  });
}
