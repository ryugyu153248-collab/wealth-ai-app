import { describe, expect, it } from "vitest";
import { computeLedger } from "../../src/lib/ledger/engine";
import { buildAdjustmentRows, reconcile } from "../../src/lib/ledger/reconcile";
import { A, buy, expectDec, tx } from "./helpers";

const now = new Date("2026-01-01T00:00:00Z");
const mk = (extra: ReturnType<typeof tx>[] = []) =>
  computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "1.5", "100", "30"), ...extra], corporateActions: [], method: "WAC", now });
const ids = new Map([["NVDA", A]]);

describe("T23 กระทบยอดกับแอป Dime!", () => {
  it("ตรงกัน", () => {
    const items = reconcile(mk(), ids, { shares: { NVDA: "1.5" }, cash: { THB: "-4500" } });
    expect(items.every((i) => i.matched)).toBe(true);
  });
  it("หุ้นในแอปน้อยกว่า 0.1 -> ส่วนต่าง -0.1", () => {
    const [it] = reconcile(mk(), ids, { shares: { NVDA: "1.4" }, cash: {} });
    expectDec(it.diff, "-0.1");
    expect(it.matched).toBe(false);
  });
  it("หุ้นที่ระบบมีแต่ไม่ได้กรอก ถือว่าแอปมี 0", () => {
    const [it] = reconcile(mk(), ids, { shares: {}, cash: {} });
    expectDec(it.diff, "-1.5");
  });
  it("ต้องมีเหตุผลจึงปรับยอดได้", () => {
    const items = reconcile(mk(), ids, { shares: { NVDA: "1.4" }, cash: {} });
    expect(() => buildAdjustmentRows(items, "  ", "2025-06-01T00:00:00Z", () => "x")).toThrow();
  });
  it("ปรับยอดแล้วกระทบยอดอีกครั้งต้องตรง (หุ้น + เงินสด)", () => {
    const L0 = mk();
    const obs = { shares: { NVDA: "1.4" }, cash: { THB: "-4400", USD: "2" } };
    const items = reconcile(L0, ids, obs);
    const rows = buildAdjustmentRows(items, "ปัดเศษของ Dime!", "2025-06-01T00:00:00Z", (() => { let i = 0; return () => `adj-${++i}`; })());
    expect(rows).toHaveLength(3);
    const adj = rows.map((r) => tx({ at: r.data.executed_at, id: r.data.id, type: r.data.type as never, assetId: (r.data as { asset_id?: string }).asset_id ?? null,
      quantity: (r.data as { quantity?: string }).quantity ?? null, amount: (r.data as { amount?: string }).amount ?? null,
      currency: ((r.data as { currency?: string }).currency ?? null) as never, settleCurrency: null, note: r.data.note }));
    const L1 = mk(adj);
    expect(L1.errors).toEqual([]);
    expect(reconcile(L1, ids, obs).every((i) => i.matched)).toBe(true);
  });
});
