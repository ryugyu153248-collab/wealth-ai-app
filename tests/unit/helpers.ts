import { expect } from "vitest";
import type { Dec } from "../../src/lib/money";
import type { LedgerCorpAction, LedgerTx } from "../../src/lib/ledger/types";

let seq = 0;
export const A = "asset-A";
export const B = "asset-B";

type Over = Partial<LedgerTx> & { at: string };
export function tx(o: Over): LedgerTx {
  seq++;
  const { at, ...rest } = o;
  return {
    id: rest.id ?? `tx-${String(seq).padStart(4, "0")}`,
    type: "buy", executedAt: at, createdAt: new Date(Date.UTC(2025, 0, 1, 0, 0, seq)).toISOString(),
    assetId: A, quantity: null, price: null, fxRate: null, fee: "0", amount: null, currency: null,
    counterAmount: null, counterCurrency: null, settleCurrency: "THB", amountThbActual: null, note: null, deletedAt: null,
    ...rest,
  };
}
export const buy = (at: string, qty: string, price: string, fx: string, extra: Partial<LedgerTx> = {}) =>
  tx({ at, type: "buy", quantity: qty, price, fxRate: fx, ...extra });
export const sell = (at: string, qty: string, price: string, fx: string, extra: Partial<LedgerTx> = {}) =>
  tx({ at, type: "sell", quantity: qty, price, fxRate: fx, ...extra });

let caSeq = 0;
export function ca(o: Partial<LedgerCorpAction> & { at: string; actionType: LedgerCorpAction["actionType"] }): LedgerCorpAction {
  caSeq++;
  const { at, ...rest } = o;
  return {
    id: rest.id ?? `ca-${caSeq}`, assetId: A, newAssetId: null, ratioNew: null, ratioOld: null,
    effectiveAt: at, createdAt: new Date(Date.UTC(2025, 0, 1, 1, 0, caSeq)).toISOString(), deletedAt: null, ...rest,
  };
}

/** เทียบ Decimal กับค่าที่คำนวณมือ (ทศนิยม dp ตำแหน่ง) */
export function expectDec(actual: Dec | null, expected: string, dp = 6) {
  expect(actual, "ค่าเป็น null").not.toBeNull();
  expect(actual!.toDecimalPlaces(dp).toFixed(dp)).toBe(Number(expected).toFixed(dp) === "NaN" ? expected : new (actual!.constructor as any)(expected).toDecimalPlaces(dp).toFixed(dp));
}
