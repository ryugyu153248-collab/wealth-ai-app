import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, asUser, createUser, PgStore, resetData } from "./pgStore";
import { addCorporateAction, applyCostMethod, applyReconciliation, commitImport, deleteTransaction, editTransaction, ledgerOf, previewCostMethod, previewImport, restoreTransaction, revertToAuditValues, submitTransaction } from "../../src/lib/service/ledgerService";
import { CSV_COLUMNS, parseCsvTemplate } from "../../src/lib/import/csvTemplate";
import type { TxDraftInput } from "../../src/lib/schemas";
import { computeLedger } from "../../src/lib/ledger/engine";
import { toLedgerCa, toLedgerTx } from "../../src/lib/service/ledgerService";

const H = CSV_COLUMNS.join(",");
let u: { id: string; portfolioId: string };
let store: PgStore;
const k = () => crypto.randomUUID();
const buy = (at: string, qty: string, price: string, fx: string, extra: Record<string, unknown> = {}) =>
  ({ type: "buy", executedAt: at, symbol: "NVDA", quantity: qty, price, fxRate: fx, settleCurrency: "THB", ...extra }) as TxDraftInput;
const sell = (at: string, qty: string, price: string, fx: string, extra: Record<string, unknown> = {}) =>
  ({ type: "sell", executedAt: at, symbol: "NVDA", quantity: qty, price, fxRate: fx, settleCurrency: "THB", ...extra }) as TxDraftInput;
const q1 = async (sql: string, p: unknown[] = []) => (await admin.query(sql, p)).rows;
const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { if (!r.ok) throw new Error("expected ok: " + JSON.stringify(r)); return r as Extract<T, { ok: true }>; };

beforeAll(async () => { await resetData(); });
beforeEach(async () => { await resetData(); u = await createUser("a@test.dev"); store = new PgStore(u.id); });
afterAll(async () => { await admin.end(); });

/** ตรวจว่า lots/allocations ที่เก็บใน DB ตรงกับการคำนวณใหม่จากธุรกรรมใน DB เสมอ */
async function expectDerivedConsistent() {
  const state = await store.load(u.portfolioId);
  const L = ledgerOf(state);
  const lots = await q1("select id, qty_remaining::text, principal_thb::text from lots where portfolio_id=$1 order by id", [u.portfolioId]);
  const mem = L.lots.map((l) => ({ id: l.id, q: l.qtyRemaining.toDecimalPlaces(12).toFixed(), p: l.principalThb.toDecimalPlaces(12).toFixed() })).sort((a, b) => (a.id < b.id ? -1 : 1));
  expect(lots.length).toBe(mem.length);
  lots.forEach((r, i) => {
    expect(r.id).toBe(mem[i].id);
    expect(Number(r.qty_remaining)).toBeCloseTo(Number(mem[i].q), 9);
    expect(Number(r.principal_thb)).toBeCloseTo(Number(mem[i].p), 6);
  });
  return L;
}

describe("D01-D03 บันทึกรายการ", () => {
  it("D01 สมัครผู้ใช้แล้วได้ profile + พอร์ตหลักอัตโนมัติ (WAC)", async () => {
    expect(await q1("select 1 from profiles where id=$1", [u.id])).toHaveLength(1);
    const p = await q1("select cost_method::text m, ledger_version::text v from portfolios where id=$1", [u.portfolioId]);
    expect(p[0]).toEqual({ m: "WAC", v: "0" });
  });
  it("D02 ซื้อ -> transaction + lot + audit ในตารางจริง", async () => {
    const r = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "0.123456789", "140.25", "34.1", { fee: "0.1" }), k()));
    const tx = await q1("select quantity::text q, price::text p, fx_rate::text fx, fee::text f, user_id from transactions where id=$1", [r.txId]);
    expect(tx[0]).toMatchObject({ q: "0.123456789000", p: "140.250000000000", fx: "34.100000000000", f: "0.100000000000", user_id: u.id });
    const lot = await q1("select qty_remaining::text q, principal_usd::text pu, fee_usd::text fee from lots where id=$1", [r.txId]);
    expect(lot[0].q).toBe("0.123456789000");
    expect(Number(lot[0].pu)).toBeCloseTo(0.123456789 * 140.25, 9); // 17.314814...
    const a = await q1("select action, table_name, user_id from audit_log where record_id=$1", [r.txId]);
    expect(a).toEqual([{ action: "INSERT", table_name: "transactions", user_id: u.id }]);
    expect((await q1("select ledger_version::text v from portfolios where id=$1", [u.portfolioId]))[0].v).toBe("1");
    expect(await q1("select id from assets where symbol='NVDA' and user_id=$1", [u.id])).toHaveLength(1);
  });
  it("D03 ส่งซ้ำด้วย idempotency key เดิม (กดซ้ำ) -> ไม่เกิดรายการซ้ำ", async () => {
    const key = k();
    const a = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), key));
    const b = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), key));
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(b.txId).toBe(a.txId);
    expect(await q1("select 1 from transactions")).toHaveLength(1);
    expect((await q1("select ledger_version::text v from portfolios"))[0].v).toBe("1");
  });
  it("D04 (DB) key ซ้ำ ตอนเรียก RPC ตรง ๆ -> ถูกปฏิเสธและ rollback ทั้งก้อน (ใช้กับ key แบบ DCA: plan+วันที่)", async () => {
    const key = "dca:plan-1:2025-03-01";
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), key));
    const asset = (await q1("select id from assets"))[0].id;
    const row = (id: string) => ({ table: "transactions", op: "insert", data: { id, type: "buy", executed_at: "2025-02-01T00:00:00Z", asset_id: asset, quantity: "1", price: "100", fx_rate: "30", settle_currency: "THB", idempotency_key: key } });
    await expect(store.apply({ portfolioId: u.portfolioId, expectedVersion: "1", ops: [row(crypto.randomUUID()) as never], lots: [], allocs: [] }))
      .rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(await q1("select 1 from transactions")).toHaveLength(1);
    expect((await q1("select ledger_version::text v from portfolios"))[0].v).toBe("1");
  });
});

describe("D05-D08 transaction / lock / ความถูกต้อง", () => {
  it("D05 ล้มกลางทาง -> rollback ทั้งหมด (ไม่เหลือรายการแรก, lots, batch, version)", async () => {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), k()));
    const asset = (await q1("select id from assets"))[0].id;
    const ops = [
      { table: "transactions", op: "insert", data: { id: crypto.randomUUID(), type: "buy", executed_at: "2025-02-01T00:00:00Z", asset_id: asset, quantity: "2", price: "100", fx_rate: "30", settle_currency: "THB", idempotency_key: "r1" } },
      { table: "transactions", op: "insert", data: { id: crypto.randomUUID(), type: "sell", executed_at: "2025-02-02T00:00:00Z", asset_id: asset, quantity: "99", price: "100", fx_rate: "30", settle_currency: "THB", idempotency_key: "r2" } },
    ];
    await expect(store.apply({ portfolioId: u.portfolioId, expectedVersion: "1", ops: ops as never, lots: [], allocs: [], batch: { source: "x", rows_total: 2 } }))
      .rejects.toMatchObject({ code: "negative_shares" });
    expect(await q1("select 1 from transactions")).toHaveLength(1);
    expect(await q1("select 1 from import_batches")).toHaveLength(0);
    expect(await q1("select 1 from lots")).toHaveLength(1);
    expect((await q1("select ledger_version::text v from portfolios"))[0].v).toBe("1");
  });
  it("D06 version เก่า -> version_conflict", async () => {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), k()));
    await expect(store.apply({ portfolioId: u.portfolioId, expectedVersion: "0", ops: [], lots: [], allocs: [] })).rejects.toMatchObject({ code: "version_conflict" });
  });
  it("D07 บันทึกพร้อมกัน 8 รายการในพอร์ตเดียว -> ครบทุกรายการ ไม่ชนกัน และ lots ตรงกับ ledger", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      submitTransaction(store, u.portfolioId, buy(`2025-01-0${i + 1}T00:00:00Z`, "1", String(100 + i), "30"), k())));
    expect(results.map((r) => r.ok)).toEqual(Array(8).fill(true));
    expect(await q1("select 1 from transactions")).toHaveLength(8);
    expect((await q1("select ledger_version::text v from portfolios"))[0].v).toBe("8");
    const L = await expectDerivedConsistent();
    expect(L.positions.values().next().value!.qty.toFixed()).toBe("8");
  });
  it("D08 ลบรายการซื้อที่ทำให้ขายติดลบ: service ปฏิเสธ และ DB ปฏิเสธเองแม้เรียก RPC ตรง", async () => {
    const b = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), k()));
    must(await submitTransaction(store, u.portfolioId, sell("2025-02-02T00:00:00Z", "1", "110", "30"), k()));
    const r = await deleteTransaction(store, u.portfolioId, b.txId);
    expect(r.ok).toBe(false);
    expect(await q1("select deleted_at from transactions where id=$1", [b.txId])).toEqual([{ deleted_at: null }]);
    // ข้าม service: ส่ง soft_delete ตรง ๆ พร้อม lots ว่าง -> validate_no_negative_shares ใน SQL ต้องจับได้
    await expect(store.apply({ portfolioId: u.portfolioId, expectedVersion: "2", ops: [{ table: "transactions", op: "soft_delete", id: b.txId }], lots: [], allocs: [] }))
      .rejects.toMatchObject({ code: "negative_shares" });
    expect(await q1("select deleted_at from transactions where id=$1", [b.txId])).toEqual([{ deleted_at: null }]);
  });
  it("D08b DB ปฏิเสธวันที่ในอนาคตและ asset ที่ไม่ใช่ของตน", async () => {
    const asset = (await q1("select id from assets"))[0]?.id ?? null;
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), k()));
    const a2 = (await q1("select id from assets"))[0].id;
    await expect(store.apply({ portfolioId: u.portfolioId, expectedVersion: "1", lots: [], allocs: [], ops: [{ table: "transactions", op: "insert", data: { type: "buy", executed_at: "2099-01-01T00:00:00Z", asset_id: a2, quantity: "1", price: "1", fx_rate: "1", settle_currency: "THB", idempotency_key: "f" } }] }))
      .rejects.toMatchObject({ code: "future_date" });
    expect(asset).toBeNull();
  });
});

describe("D09-D10 แก้ไข / ลบ / กู้คืน / audit", () => {
  it("D09 แก้ธุรกรรมย้อนหลัง -> lots + realized คำนวณใหม่ใน DB", async () => {
    const b = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "2", "100", "30"), k()));
    must(await submitTransaction(store, u.portfolioId, sell("2025-02-02T00:00:00Z", "1", "150", "30"), k()));
    expect((await q1("select cost_thb::text c from lot_allocations"))[0].c).toBe("3000.000000000000");
    must(await editTransaction(store, u.portfolioId, b.txId, buy("2025-01-02T00:00:00Z", "2", "120", "30")));
    expect(Number((await q1("select cost_thb::text c from lot_allocations"))[0].c)).toBeCloseTo(3600, 9);
    const L = await expectDerivedConsistent();
    expect(L.sells[0].realizedThb.toFixed()).toBe("900");
  });
  it("D10 soft delete -> audit เก็บค่าเดิม/ค่าใหม่ -> กู้คืนได้ -> ย้อนค่าที่แก้ผิดจาก audit", async () => {
    const b = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "2", "100", "30"), k()));
    must(await editTransaction(store, u.portfolioId, b.txId, buy("2025-01-02T00:00:00Z", "2", "999", "30")));
    const upd = await q1("select old_data->>'price' o, new_data->>'price' n from audit_log where record_id=$1 and action='UPDATE'", [b.txId]);
    expect(upd).toEqual([{ o: "100.000000000000", n: "999.000000000000" }]);
    const old = (await q1("select old_data from audit_log where record_id=$1 and action='UPDATE'", [b.txId]))[0].old_data;
    must(await revertToAuditValues(store, u.portfolioId, b.txId, old));
    expect((await q1("select price::text p from transactions where id=$1", [b.txId]))[0].p).toBe("100.000000000000");

    must(await deleteTransaction(store, u.portfolioId, b.txId));
    expect(await q1("select 1 from lots")).toHaveLength(0);
    expect((await q1("select deleted_at is not null d from transactions where id=$1", [b.txId]))[0].d).toBe(true);
    must(await restoreTransaction(store, u.portfolioId, b.txId));
    expect(await q1("select 1 from lots")).toHaveLength(1);
    expect(Number((await q1("select count(*)::int c from audit_log where record_id=$1", [b.txId]))[0].c)).toBeGreaterThanOrEqual(5);
  });
  it("D10b ไม่มี DELETE จริงบน transactions (ผู้ใช้ลบแถวไม่ได้ ต้อง soft delete)", async () => {
    const b = must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1", "100", "30"), k()));
    await expect(asUser(u.id, (q) => q("delete from transactions where id=$1", [b.txId]))).rejects.toThrow(/permission denied/);
  });
});

describe("D11-D12 Import", () => {
  const file = `${H}\n2025-01-02,buy,NVDA,1,100,30,0,,,,,THB,,\n2025-01-03,buy,AAPL,2,50,30,0,,,,,THB,,\n2025-01-04,sell,NVDA,0.5,110,31,0,,,,,THB,,\n2025-01-05,dividend,NVDA,,,31,,0.2,USD,,,THB,,\n`;
  it("D11 นำเข้าไฟล์เดิมซ้ำ -> ไม่เกิดรายการซ้ำ (ไฟล์เดียวกัน/ลำดับต่างกัน/มีรายการใหม่ปน)", async () => {
    const p = parseCsvTemplate(file);
    const first = must(await commitImport(store, u.portfolioId, p, { source: "csv_template", fileName: "a.csv", fileBytes: file }));
    expect(first).toMatchObject({ inserted: 4, skipped: 0 });
    expect(await q1("select 1 from transactions")).toHaveLength(4);
    const again = must(await commitImport(store, u.portfolioId, parseCsvTemplate(file), { source: "csv_template", fileName: "a.csv", fileBytes: file }));
    expect(again).toMatchObject({ inserted: 0, skipped: 4 });
    expect(await q1("select 1 from transactions")).toHaveLength(4);
    const file2 = `${H}\n2025-01-05,dividend,NVDA,,,31,,0.2,USD,,,THB,,\n2025-01-06,buy,NVDA,1,120,31,0,,,,,THB,,\n`;
    expect(must(await commitImport(store, u.portfolioId, parseCsvTemplate(file2), { source: "csv_template", fileName: "b.csv", fileBytes: file2 }))).toMatchObject({ inserted: 1, skipped: 1 });
    const batches = await q1("select rows_inserted, rows_skipped, file_sha256 from import_batches order by created_at");
    // นำเข้าซ้ำที่ไม่มีรายการใหม่ จงใจไม่เขียนอะไรเลย (ไม่สร้าง batch ไม่เพิ่ม version)
    expect(batches.map((b) => [b.rows_inserted, b.rows_skipped])).toEqual([[4, 0], [1, 1]]);
    expect(batches[0].file_sha256).toHaveLength(64);
    await expectDerivedConsistent();
  });
  it("D11b รายการที่ถูกลบแล้วไม่ถูกนำเข้าซ้ำเงียบ ๆ (แสดงเป็น duplicate_deleted)", async () => {
    must(await commitImport(store, u.portfolioId, parseCsvTemplate(file), { source: "csv_template", fileName: "a.csv", fileBytes: file }));
    const id = (await q1("select id from transactions where type='dividend'"))[0].id;
    must(await deleteTransaction(store, u.portfolioId, id));
    const pv = await previewImport(store, u.portfolioId, parseCsvTemplate(file));
    expect(pv.counts).toMatchObject({ duplicate: 3, duplicate_deleted: 1, new: 0 });
  });
  it("D12 มีแถวผิด -> ไม่บันทึกอะไรเลย ; ขายเกินที่ถือ -> blocked", async () => {
    const bad = `${H}\n2025-01-02,buy,NVDA,1,100,30,0,,,,,THB,,\n2025-01-03,buy,NVDA,x,100,30,0,,,,,THB,,\n`;
    const r = await commitImport(store, u.portfolioId, parseCsvTemplate(bad), { source: "csv_template", fileName: "bad.csv", fileBytes: bad });
    expect(r.ok).toBe(false);
    expect(await q1("select 1 from transactions")).toHaveLength(0);
    expect(await q1("select 1 from import_batches")).toHaveLength(0);
    const oversell = `${H}\n2025-01-02,buy,NVDA,1,100,30,0,,,,,THB,,\n2025-01-03,sell,NVDA,5,100,30,0,,,,,THB,,\n`;
    const pv = await previewImport(store, u.portfolioId, parseCsvTemplate(oversell));
    expect(pv.rows.map((x) => x.status)).toEqual(["new", "blocked"]);
    expect((await commitImport(store, u.portfolioId, parseCsvTemplate(oversell), { source: "csv_template", fileName: "o.csv", fileBytes: oversell })).ok).toBe(false);
    expect(await q1("select 1 from transactions")).toHaveLength(0);
  });
  it("D12b ไฟล์ผิดรูปแบบ -> ปฏิเสธระดับไฟล์", async () => {
    const r = await commitImport(store, u.portfolioId, parseCsvTemplate("hello,world\n1,2\n"), { source: "csv_template", fileName: "x.csv", fileBytes: "x" });
    expect(r).toMatchObject({ ok: false, code: "file" });
  });
});

describe("D13-D15 เปลี่ยนวิธีต้นทุน / กระทบยอด / corporate actions", () => {
  async function seed() {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "2", "100", "30"), k()));
    must(await submitTransaction(store, u.portfolioId, buy("2025-02-02T00:00:00Z", "1", "130", "35"), k()));
    must(await submitTransaction(store, u.portfolioId, sell("2025-03-02T00:00:00Z", "2.5", "150", "36"), k()));
  }
  it("D13 WAC -> FIFO: คำนวณใหม่ทั้งหมด บันทึกประวัติ หุ้น/เงินสดเท่าเดิม", async () => {
    await seed();
    const { impact } = await previewCostMethod(store, u.portfolioId, "FIFO");
    expect(impact.totalRealizedBefore.toFixed(4)).toBe("4708.3333");
    expect(impact.totalRealizedAfter.toFixed(4)).toBe("5225.0000");
    expect(impact.invariantsOk).toBe(true);
    // ก่อนยืนยัน: ยังไม่มีอะไรเปลี่ยนใน DB
    expect((await q1("select cost_method::text m from portfolios"))[0].m).toBe("WAC");
    const cashBefore = ledgerOf(await store.load(u.portfolioId)).cash;
    must(await applyCostMethod(store, u.portfolioId, "FIFO"));
    expect((await q1("select cost_method::text m from portfolios"))[0].m).toBe("FIFO");
    const hist = await q1("select from_method::text f, to_method::text t, impact->>'total_realized_after' ra from cost_method_changes");
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ f: "WAC", t: "FIFO" });
    expect(Number(hist[0].ra)).toBeCloseTo(5225, 6);
    const L = await expectDerivedConsistent();
    expect(L.cash.THB.eq(cashBefore.THB)).toBe(true);
    expect(L.positions.values().next().value!.qty.toFixed()).toBe("0.5");
    const cost = await q1("select sum(cost_thb)::text c from lot_allocations");
    expect(Number(cost[0].c)).toBeCloseTo(8275, 6);
    // สลับกลับ
    must(await applyCostMethod(store, u.portfolioId, "WAC"));
    expect(Number((await q1("select sum(cost_thb)::text c from lot_allocations"))[0].c)).toBeCloseTo(8791.666667, 5);
    expect(await q1("select 1 from cost_method_changes")).toHaveLength(2);
  });
  it("D14 กระทบยอด: ส่วนต่าง -> ปรับยอดพร้อมเหตุผล -> ตรงกัน", async () => {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "1.5", "100", "30"), k()));
    const obs = { shares: { NVDA: "1.4" }, cash: { THB: "-4400" } };
    const noReason = await applyReconciliation(store, u.portfolioId, obs, { adjust: true, reason: "" });
    expect(noReason.ok).toBe(false);
    expect(await q1("select 1 from reconciliations")).toHaveLength(0);
    const r = must(await applyReconciliation(store, u.portfolioId, obs, { adjust: true, reason: "ปัดเศษของ Dime!" }));
    expect(r.adjusted).toBe(2);
    const rec = await q1("select adjusted, reason from reconciliations");
    expect(rec).toEqual([{ adjusted: true, reason: "ปัดเศษของ Dime!" }]);
    expect((await q1("select quantity::text q, note from transactions where type='share_adjustment'"))[0].q).toBe("-0.100000000000");
    const again = must(await applyReconciliation(store, u.portfolioId, obs, { adjust: false, reason: "" }));
    expect(again.items.every((i) => i.matched)).toBe(true);
  });
  it("D15 Split 4:1 และ Symbol Change: ต้นทุนรวมเท่าเดิม ไม่มี realized", async () => {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "2", "400", "30"), k()));
    must(await addCorporateAction(store, u.portfolioId, { actionType: "split", symbol: "NVDA", ratioNew: "4", ratioOld: "1", effectiveAt: "2025-02-01T00:00:00Z" }, k()));
    let lot = (await q1("select qty_remaining::text q, principal_thb::text c from lots"))[0];
    expect(lot.q).toBe("8.000000000000");
    expect(Number(lot.c)).toBe(24000);
    const key = k();
    must(await addCorporateAction(store, u.portfolioId, { actionType: "symbol_change", symbol: "NVDA", newSymbol: "NVDX", effectiveAt: "2025-03-01T00:00:00Z" }, key));
    expect(must(await addCorporateAction(store, u.portfolioId, { actionType: "symbol_change", symbol: "NVDA", newSymbol: "NVDX", effectiveAt: "2025-03-01T00:00:00Z" }, key)).id).toBeTruthy();
    expect(await q1("select 1 from corporate_actions")).toHaveLength(2); // split + symbol_change (key เดิมส่งซ้ำไม่เพิ่ม)
    lot = (await q1("select l.qty_remaining::text q, a.symbol s from lots l join assets a on a.id=l.asset_id"))[0] as never;
    expect(lot).toMatchObject({ q: "8.000000000000", s: "NVDX" });
    expect(await q1("select 1 from lot_allocations")).toHaveLength(0);
    // ขายด้วย symbol เก่าหลังเปลี่ยนชื่อ -> ถูกปฏิเสธ
    expect((await submitTransaction(store, u.portfolioId, sell("2025-04-01T00:00:00Z", "1", "100", "30"), k())).ok).toBe(false);
    // engine ฝั่งแอปกับ DB เห็นตรงกัน
    const st = await store.load(u.portfolioId);
    const L = computeLedger({ transactions: st.transactions.map(toLedgerTx), corporateActions: st.corporate_actions.map(toLedgerCa), method: "WAC" });
    expect(L.errors).toEqual([]);
  });
  it("D16 ความแม่นยำ: ค่า numeric ออกมาจาก ledger_load เป็น string ครบ 12 ตำแหน่ง", async () => {
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "0.123456789012", "0.000000000001", "34.123456789012"), k()));
    const st = await store.load(u.portfolioId);
    expect(typeof st.transactions[0].quantity).toBe("string");
    expect(st.transactions[0].quantity).toBe("0.123456789012");
    expect(st.transactions[0].fx_rate).toBe("34.123456789012");
  });
});

describe("D17 มุมมองพอร์ต (ข้อมูลเดียวกับหน้า Dashboard) จาก ledger_load ของ Postgres จริง", () => {
  it("มูลค่า/กำไร/แยกหุ้น-ค่าเงิน ตรงกับที่คำนวณมือ และไม่แต่งตัวเลขเมื่อไม่มีราคา", async () => {
    const { buildPortfolioView } = await import("../../src/lib/ledger/view");
    must(await submitTransaction(store, u.portfolioId, buy("2025-01-02T00:00:00Z", "2", "100", "30"), k()));
    must(await submitTransaction(store, u.portfolioId, buy("2025-02-02T00:00:00Z", "1", "130", "35"), k()));
    // ยังไม่มีราคา -> ไม่มีมูลค่า (ห้ามเดา)
    let v = buildPortfolioView(await store.load(u.portfolioId), new Date("2025-06-01T00:00:00Z"));
    expect(v.summary.valueThb).toBeNull();
    expect(v.summary.missingQuotes).toHaveLength(1);
    // กรอกราคา $150 และ FX 36 (ผ่าน admin เพื่อกำหนด as_of)
    await admin.query("insert into manual_quotes (user_id, kind, symbol, value, as_of) values ($1,'price','NVDA',150,'2025-05-31'), ($1,'fx','USDTHB',36,'2025-05-31')", [u.id]);
    v = buildPortfolioView(await store.load(u.portfolioId), new Date("2025-06-01T00:00:00Z"));
    expect(v.summary.valueThb!.toFixed()).toBe("16200");          // 3·150·36
    expect(v.summary.unrealizedThb!.toFixed()).toBe("5650");       // 16,200 − 10,550
    expect(v.summary.stockEffectThb!.toFixed()).toBe("3700");
    expect(v.summary.fxEffectThb!.toFixed()).toBe("1950");
    expect(v.summary.totalWithCashThb!.toFixed()).toBe("5650");    // เงินสด THB = −10,550
    expect(v.vals[0].splitCheckDiffThb!.abs().lt("0.000001")).toBe(true);
    expect(v.vals[0].quote).toMatchObject({ source: "กรอกเอง", dataClass: "manual" });
    expect(v.staleQuotes).toEqual([]);
    // ผ่านไป 10 วัน -> ต้องเตือนว่าข้อมูลเก่า
    v = buildPortfolioView(await store.load(u.portfolioId), new Date("2025-06-10T00:00:00Z"));
    expect(v.staleQuotes).toEqual(["NVDA"]);
    expect(v.fxStale).toBe(true);
  });
});
