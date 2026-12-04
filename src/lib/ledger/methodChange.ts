/** ผลกระทบของการเปลี่ยน WAC <-> FIFO: คำนวณ ledger ใหม่ทั้งหมด แล้วเทียบก่อน/หลัง */
import { Dec, ZERO, isZero } from "../money";
import { computeLedger } from "./engine";
import type { CostMethod, LedgerInput, LedgerResult } from "./types";

export interface MethodImpactRow {
  assetId: string;
  costBefore: Dec; costAfter: Dec;
  realizedBefore: Dec; realizedAfter: Dec;
}
export interface MethodImpact {
  from: CostMethod; to: CostMethod;
  rows: MethodImpactRow[];
  totalRealizedBefore: Dec; totalRealizedAfter: Dec;
  totalCostBefore: Dec; totalCostAfter: Dec;
  /** จำนวนหุ้นรายตัวและเงินสดต้องเท่าเดิม */
  invariantsOk: boolean;
  invariantViolations: string[];
  before: LedgerResult; after: LedgerResult;
}

export function previewMethodChange(input: Omit<LedgerInput, "method">, to: CostMethod, from: CostMethod): MethodImpact {
  const before = computeLedger({ ...input, method: from });
  const after = computeLedger({ ...input, method: to });
  const ids = new Set([...before.positions.keys(), ...after.positions.keys(), ...before.sells.map((s) => s.assetId), ...after.sells.map((s) => s.assetId)]);
  const violations: string[] = [];
  const rows: MethodImpactRow[] = [...ids].map((assetId) => {
    const pb = before.positions.get(assetId), pa = after.positions.get(assetId);
    if (!isZero((pb?.qty ?? ZERO).minus(pa?.qty ?? ZERO))) violations.push(`จำนวนหุ้น ${assetId} เปลี่ยน`);
    const rb = before.sells.filter((s) => s.assetId === assetId).reduce((s, x) => s.plus(x.realizedThb), ZERO);
    const ra = after.sells.filter((s) => s.assetId === assetId).reduce((s, x) => s.plus(x.realizedThb), ZERO);
    return { assetId, costBefore: pb?.costThb ?? ZERO, costAfter: pa?.costThb ?? ZERO, realizedBefore: rb, realizedAfter: ra };
  });
  for (const cur of ["THB", "USD"] as const)
    if (!before.cash[cur].eq(after.cash[cur])) violations.push(`เงินสด ${cur} เปลี่ยน`);
  const sum = (f: (r: MethodImpactRow) => Dec) => rows.reduce((s, r) => s.plus(f(r)), ZERO);
  return {
    from, to, rows,
    totalRealizedBefore: sum((r) => r.realizedBefore), totalRealizedAfter: sum((r) => r.realizedAfter),
    totalCostBefore: sum((r) => r.costBefore), totalCostAfter: sum((r) => r.costAfter),
    invariantsOk: violations.length === 0, invariantViolations: violations, before, after,
  };
}
