/**
 * Service ของ ledger: ทุกการเปลี่ยนแปลง = ตรวจ input -> คำนวณ ledger ใหม่ทั้งหมดในหน่วยความจำ -> ปฏิเสธถ้าผิดกติกา
 * -> ส่งไป Postgres RPC (transaction เดียว + lock พอร์ต) -> ฐานข้อมูลตรวจซ้ำอีกชั้น
 */
import { computeLedger } from "../ledger/engine";
import { previewMethodChange } from "../ledger/methodChange";
import { buildAdjustmentRows, reconcile, type ObservedBalances, type ReconItem } from "../ledger/reconcile";
import type { Allocation, CostMethod, LedgerCorpAction, LedgerIssue, LedgerResult, LedgerTx, Lot } from "../ledger/types";
import { toDb, toDbOrNull } from "../money";
import { corpActionSchema, txDraftSchema, type TxDraft, type TxDraftInput } from "../schemas";
import { importKeys, fileSha256 } from "../import/hash";
import type { ParseResult } from "../import/types";
import { StoreError, type AssetRow, type DbCaRow, type DbTxRow, type LedgerState, type LedgerStore, type Op } from "./store";

export type Fail = { ok: false; code: string; message: string; issues?: { field?: string; message: string }[] };
export type Ok<T> = { ok: true } & T;
export type Result<T> = Ok<T> | Fail;
const fail = (code: string, message: string, issues?: Fail["issues"]): Fail => ({ ok: false, code, message, issues });

// ---------- mapping ----------
export const toLedgerTx = (r: DbTxRow): LedgerTx => ({
  id: r.id, type: r.type, executedAt: r.executed_at, createdAt: r.created_at, assetId: r.asset_id, quantity: r.quantity,
  price: r.price, fxRate: r.fx_rate, fee: r.fee, amount: r.amount, currency: r.currency, counterAmount: r.counter_amount,
  counterCurrency: r.counter_currency, settleCurrency: r.settle_currency, amountThbActual: r.amount_thb_actual,
  note: r.note, deletedAt: r.deleted_at,
});
export const toLedgerCa = (r: DbCaRow): LedgerCorpAction => ({
  id: r.id, actionType: r.action_type, assetId: r.asset_id, newAssetId: r.new_asset_id, ratioNew: r.ratio_new,
  ratioOld: r.ratio_old, effectiveAt: r.effective_at, createdAt: r.created_at, deletedAt: r.deleted_at,
});
export function ledgerOf(state: LedgerState, method?: CostMethod, now?: Date): LedgerResult {
  return computeLedger({
    transactions: state.transactions.map(toLedgerTx), corporateActions: state.corporate_actions.map(toLedgerCa),
    method: method ?? state.portfolio.cost_method, now,
  });
}

export function draftToRow(d: TxDraft, assetId: string | null) {
  return {
    type: d.type, executed_at: d.executedAt, asset_id: assetId, quantity: d.quantity, price: d.price, fx_rate: d.fxRate,
    fee: d.fee ?? "0", amount: d.amount, currency: d.currency, counter_amount: d.counterAmount,
    counter_currency: d.counterCurrency, settle_currency: d.settleCurrency, amount_thb_actual: d.amountThbActual, note: d.note,
  };
}

export function serializeDerived(l: LedgerResult): { lots: Record<string, unknown>[]; allocs: Record<string, unknown>[] } {
  const lot = (x: Lot) => ({
    id: x.id, asset_id: x.assetId, acquired_at: x.acquiredAt, qty_original: toDb(x.qtyOriginal), qty_remaining: toDb(x.qtyRemaining),
    principal_usd: toDb(x.principalUsd), principal_thb: toDb(x.principalThb), qty_fx: toDb(x.qtyFx), fee_usd: toDb(x.feeUsd), fee_thb: toDb(x.feeThb),
  });
  const alloc = (a: Allocation) => ({
    sell_tx_id: a.sellTxId, lot_id: a.lotId, qty: toDb(a.qty), cost_thb: toDb(a.costThb), cost_usd: toDb(a.costUsd),
    realized_stock_thb: toDb(a.realizedStockThb), realized_fx_thb: toDb(a.realizedFxThb), realized_fee_thb: toDb(a.realizedFeeThb),
  });
  return { lots: l.lots.map(lot), allocs: l.allocations.map(alloc) };
}

const issueMsg = (e: LedgerIssue) => ({ message: e.message });
const newId = () => globalThis.crypto.randomUUID();

/** ลองใหม่อัตโนมัติเมื่อมีคนบันทึกพอร์ตเดียวกันพร้อมกัน (version_conflict) */
async function withRetry<T>(fn: () => Promise<Result<T>>, tries = 12): Promise<Result<T>> {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (e instanceof StoreError && e.code === "version_conflict" && i < tries - 1) {
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 35)); // jitter กันชนกันซ้ำ
        continue;
      }
      if (e instanceof StoreError) return fail(e.code, e.message);
      throw e;
    }
  }
}

function symbolMap(assets: AssetRow[]) { return new Map(assets.map((a) => [a.symbol, a])); }

/** ตรวจ ledger ใหม่ทั้งหมดด้วยรายการที่จะเปลี่ยน; asset ใหม่ที่ยังไม่ถูกสร้างใช้ id ชั่วคราว */
function simulate(state: LedgerState, txs: DbTxRow[], cas: DbCaRow[], method: CostMethod) {
  return ledgerOf({ ...state, transactions: txs, corporate_actions: cas }, method);
}

// ---------- เพิ่มรายการเอง ----------
export async function submitTransaction(store: LedgerStore, portfolioId: string, input: TxDraftInput, idempotencyKey: string): Promise<Result<{ txId: string; duplicate: boolean }>> {
  const parsed = txDraftSchema.safeParse(input);
  if (!parsed.success) return fail("validation", "ข้อมูลไม่ถูกต้อง", parsed.error.issues.map((i) => ({ field: String(i.path[0]), message: i.message })));
  const d = parsed.data;
  return withRetry(async () => {
    const state = await store.load(portfolioId);
    const dup = state.transactions.find((t) => t.idempotency_key === idempotencyKey);
    if (dup) return { ok: true as const, txId: dup.id, duplicate: true };

    const known = d.symbol ? symbolMap(state.assets).get(d.symbol) : undefined;
    const row = (assetId: string | null): DbTxRow => ({
      id: newId(), ...draftToRow(d, assetId), created_at: new Date().toISOString(), idempotency_key: idempotencyKey,
      import_batch_id: null, deleted_at: null,
    });
    const probe = row(known?.id ?? (d.symbol ? "pending-asset" : null));
    const check = simulate(state, [...state.transactions, probe], state.corporate_actions, state.portfolio.cost_method);
    if (check.errors.length) return fail("ledger", check.errors[0].message, check.errors.map(issueMsg));

    const asset = d.symbol ? (known ?? (await store.ensureAsset(d.symbol))) : null;
    const final = { ...probe, asset_id: asset?.id ?? null };
    const ledger = simulate(state, [...state.transactions, final], state.corporate_actions, state.portfolio.cost_method);
    const derived = serializeDerived(ledger);
    const res = await store.apply({
      portfolioId, expectedVersion: state.portfolio.ledger_version,
      ops: [{ table: "transactions", op: "insert", data: { ...final } }], ...derived,
    });
    return { ok: true as const, txId: final.id, duplicate: false, version: res.version } as Ok<{ txId: string; duplicate: boolean }>;
  });
}

// ---------- แก้ไข / ลบ / กู้คืน ----------
async function mutateExisting(
  store: LedgerStore, portfolioId: string, txId: string,
  build: (existing: DbTxRow, state: LedgerState) => Promise<{ next: DbTxRow; op: Op } | Fail>,
): Promise<Result<{ version: string }>> {
  return withRetry(async () => {
    const state = await store.load(portfolioId);
    const existing = state.transactions.find((t) => t.id === txId);
    if (!existing) return fail("not_found", "ไม่พบรายการ");
    const built = await build(existing, state);
    if ("ok" in built) return built;
    const txs = state.transactions.map((t) => (t.id === txId ? built.next : t));
    const ledger = simulate(state, txs, state.corporate_actions, state.portfolio.cost_method);
    if (ledger.errors.length) return fail("ledger", ledger.errors[0].message, ledger.errors.map(issueMsg));
    const res = await store.apply({ portfolioId, expectedVersion: state.portfolio.ledger_version, ops: [built.op], ...serializeDerived(ledger) });
    return { ok: true as const, version: res.version };
  });
}

export function editTransaction(store: LedgerStore, portfolioId: string, txId: string, input: TxDraftInput) {
  const parsed = txDraftSchema.safeParse(input);
  if (!parsed.success) return Promise.resolve(fail("validation", "ข้อมูลไม่ถูกต้อง", parsed.error.issues.map((i) => ({ field: String(i.path[0]), message: i.message }))));
  const d = parsed.data;
  return mutateExisting(store, portfolioId, txId, async (existing, state) => {
    if (existing.deleted_at) return fail("deleted", "รายการนี้ถูกลบแล้ว — กู้คืนก่อนจึงจะแก้ไขได้");
    const asset = d.symbol ? (symbolMap(state.assets).get(d.symbol) ?? (await store.ensureAsset(d.symbol))) : null;
    const data = draftToRow(d, asset?.id ?? null);
    return { next: { ...existing, ...data }, op: { table: "transactions", op: "update", id: txId, data } };
  });
}
export function deleteTransaction(store: LedgerStore, portfolioId: string, txId: string) {
  return mutateExisting(store, portfolioId, txId, async (existing) => {
    if (existing.deleted_at) return fail("deleted", "รายการนี้ถูกลบไปแล้ว");
    return { next: { ...existing, deleted_at: new Date().toISOString() }, op: { table: "transactions", op: "soft_delete", id: txId } };
  });
}
export function restoreTransaction(store: LedgerStore, portfolioId: string, txId: string) {
  return mutateExisting(store, portfolioId, txId, async (existing) => {
    if (!existing.deleted_at) return fail("not_deleted", "รายการนี้ไม่ได้ถูกลบ");
    return { next: { ...existing, deleted_at: null }, op: { table: "transactions", op: "restore", id: txId } };
  });
}

/** กู้คืนจาก audit log: ย้อนค่าของรายการ transactions กลับเป็นค่าเดิมก่อนแก้ */
export function revertToAuditValues(store: LedgerStore, portfolioId: string, txId: string, oldData: Record<string, unknown>) {
  const pick = ["type", "executed_at", "asset_id", "quantity", "price", "fx_rate", "fee", "amount", "currency", "counter_amount", "counter_currency", "settle_currency", "amount_thb_actual", "note", "deleted_at"] as const;
  const data: Record<string, unknown> = {};
  for (const k of pick) if (k in oldData) data[k] = oldData[k];
  return mutateExisting(store, portfolioId, txId, async (existing) => ({
    next: { ...existing, ...(data as Partial<DbTxRow>) },
    op: { table: "transactions", op: "update", id: txId, data },
  }));
}

// ---------- Corporate actions ----------
export async function addCorporateAction(store: LedgerStore, portfolioId: string, input: unknown, idempotencyKey: string): Promise<Result<{ id: string }>> {
  const parsed = corpActionSchema.safeParse(input);
  if (!parsed.success) return fail("validation", "ข้อมูลไม่ถูกต้อง", parsed.error.issues.map((i) => ({ field: String(i.path[0]), message: i.message })));
  const v = parsed.data;
  return withRetry(async () => {
    const state = await store.load(portfolioId);
    const dup = state.corporate_actions.find((c) => c.idempotency_key === idempotencyKey);
    if (dup) return { ok: true as const, id: dup.id };
    const asset = symbolMap(state.assets).get(v.symbol);
    if (!asset) return fail("unknown_asset", `ไม่พบสินทรัพย์ ${v.symbol} ในพอร์ต`);
    const newAsset = v.newSymbol ? (symbolMap(state.assets).get(v.newSymbol) ?? (await store.ensureAsset(v.newSymbol))) : null;
    const row: DbCaRow = {
      id: newId(), action_type: v.actionType, asset_id: asset.id, new_asset_id: newAsset?.id ?? null,
      ratio_new: v.ratioNew, ratio_old: v.ratioOld, effective_at: v.effectiveAt, created_at: new Date().toISOString(),
      note: v.note, idempotency_key: idempotencyKey, deleted_at: null,
    };
    const ledger = simulate(state, state.transactions, [...state.corporate_actions, row], state.portfolio.cost_method);
    if (ledger.errors.length) return fail("ledger", ledger.errors[0].message, ledger.errors.map(issueMsg));
    await store.apply({
      portfolioId, expectedVersion: state.portfolio.ledger_version,
      ops: [{ table: "corporate_actions", op: "insert", data: { ...row } }], ...serializeDerived(ledger),
    });
    return { ok: true as const, id: row.id };
  });
}

// ---------- Import ----------
export type RowStatus = "new" | "duplicate" | "duplicate_deleted" | "error" | "blocked";
export interface PreviewRow { line: number; status: RowStatus; draft: TxDraft | null; issues: { field: string; message: string; level: "error" | "warn" }[]; key: string | null }
export interface ImportPreview { rows: PreviewRow[]; counts: Record<RowStatus, number>; fileErrors: string[] }

export async function previewImport(store: LedgerStore, portfolioId: string, parsed: ParseResult): Promise<ImportPreview> {
  const state = await store.load(portfolioId);
  return classify(state, parsed).preview;
}

function classify(state: LedgerState, parsed: ParseResult) {
  const existing = new Map(state.transactions.map((t) => [t.idempotency_key, t]));
  const ok = parsed.rows.filter((r) => r.draft);
  const keys = importKeys(ok.map((r) => r.draft!), parsed.parserId);
  const keyOf = new Map(ok.map((r, i) => [r, keys[i]]));
  const rows: PreviewRow[] = parsed.rows.map((r) => {
    if (!r.draft) return { line: r.line, status: "error", draft: null, issues: r.issues, key: null };
    const key = keyOf.get(r)!;
    const ex = existing.get(key);
    const status: RowStatus = ex ? (ex.deleted_at ? "duplicate_deleted" : "duplicate") : "new";
    return { line: r.line, status, draft: r.draft, issues: r.issues, key };
  });

  // จำลองผลทั้งหมดก่อนบันทึก: แถวที่ทำให้ ledger ผิดกติกา (เช่น ขายเกินจำนวนที่ถือ) จะถูกติดป้าย blocked
  const assetBySym = symbolMap(state.assets);
  const fakeId = (s: string) => assetBySym.get(s)?.id ?? `pending:${s}`;
  const base = Date.now();
  const newRows = rows.filter((r) => r.status === "new");
  const fakeTxs: DbTxRow[] = newRows.map((r, i) => ({
    id: `import-${r.line}`, ...draftToRow(r.draft!, r.draft!.symbol ? fakeId(r.draft!.symbol) : null),
    created_at: new Date(base + i).toISOString(), idempotency_key: r.key!, import_batch_id: null, deleted_at: null,
  }));
  const sim = simulate(state, [...state.transactions, ...fakeTxs], state.corporate_actions, state.portfolio.cost_method);
  for (const e of sim.errors) {
    const m = e.txId.match(/^import-(\d+)$/);
    const row = m && newRows.find((r) => r.line === Number(m[1]));
    if (row) { row.status = "blocked"; row.issues = [...row.issues, { field: "", message: e.message, level: "error" }]; }
  }
  const counts: Record<RowStatus, number> = { new: 0, duplicate: 0, duplicate_deleted: 0, error: 0, blocked: 0 };
  for (const r of rows) counts[r.status]++;
  return { preview: { rows, counts, fileErrors: parsed.fileErrors } as ImportPreview, fakeTxs };
}

export interface ImportMeta { source: string; fileName: string | null; fileBytes: Uint8Array | string | null; storagePath?: string | null }

/** บันทึกเฉพาะแถวใหม่ที่ผ่านทุกด่าน ทั้งหมดใน transaction เดียว (ถ้ามีแถวใดผิด ไม่บันทึกอะไรเลย) */
export async function commitImport(store: LedgerStore, portfolioId: string, parsed: ParseResult, meta: ImportMeta): Promise<Result<{ inserted: number; skipped: number; batchId: string }>> {
  if (parsed.fileErrors.length) return fail("file", parsed.fileErrors[0]);
  return withRetry(async () => {
    const state = await store.load(portfolioId);
    const { preview } = classify(state, parsed);
    const bad = preview.rows.filter((r) => r.status === "error" || r.status === "blocked");
    if (bad.length) return fail("rows", `มี ${bad.length} แถวที่ผิดพลาด แก้ไฟล์แล้วนำเข้าใหม่ (รายการที่เคยนำเข้าแล้วจะถูกข้ามอัตโนมัติ)`, bad.flatMap((r) => r.issues.filter((i) => i.level === "error").map((i) => ({ field: String(r.line), message: `บรรทัด ${r.line}: ${i.message}` }))));
    const fresh = preview.rows.filter((r) => r.status === "new");
    const skipped = preview.rows.length - fresh.length;
    const batchId = newId();
    if (fresh.length === 0) return { ok: true as const, inserted: 0, skipped, batchId };

    const assets = symbolMap(state.assets);
    for (const sym of new Set(fresh.map((r) => r.draft!.symbol).filter((s): s is string => !!s)))
      if (!assets.has(sym)) assets.set(sym, await store.ensureAsset(sym));
    const base = Date.now();
    const rows: DbTxRow[] = fresh.map((r, i) => ({
      id: newId(), ...draftToRow(r.draft!, r.draft!.symbol ? assets.get(r.draft!.symbol)!.id : null),
      created_at: new Date(base + i).toISOString(), idempotency_key: r.key!, import_batch_id: batchId, deleted_at: null,
    }));
    const ledger = simulate(state, [...state.transactions, ...rows], state.corporate_actions, state.portfolio.cost_method);
    if (ledger.errors.length) return fail("ledger", ledger.errors[0].message);
    await store.apply({
      portfolioId, expectedVersion: state.portfolio.ledger_version,
      ops: rows.map((r) => ({ table: "transactions" as const, op: "insert" as const, data: { ...r } })), ...serializeDerived(ledger),
      batch: {
        id: batchId, source: meta.source, file_name: meta.fileName, file_sha256: meta.fileBytes ? fileSha256(meta.fileBytes) : null,
        storage_path: meta.storagePath ?? null, rows_total: preview.rows.length, rows_inserted: rows.length, rows_skipped: skipped,
      },
    });
    return { ok: true as const, inserted: rows.length, skipped, batchId };
  });
}

// ---------- เปลี่ยนวิธีต้นทุน ----------
export async function previewCostMethod(store: LedgerStore, portfolioId: string, to: CostMethod) {
  const state = await store.load(portfolioId);
  const from = state.portfolio.cost_method;
  return { state, impact: previewMethodChange({ transactions: state.transactions.map(toLedgerTx), corporateActions: state.corporate_actions.map(toLedgerCa) }, to, from) };
}

export async function applyCostMethod(store: LedgerStore, portfolioId: string, to: CostMethod): Promise<Result<{ version: string }>> {
  return withRetry(async () => {
    const { state, impact } = await previewCostMethod(store, portfolioId, to);
    if (state.portfolio.cost_method === to) return fail("same_method", "ใช้วิธีนี้อยู่แล้ว");
    if (impact.after.errors.length) return fail("ledger", impact.after.errors[0].message);
    if (!impact.invariantsOk) return fail("invariant", `จำนวนหุ้น/เงินสดไม่เท่าเดิมหลังเปลี่ยนวิธี: ${impact.invariantViolations.join(", ")}`);
    const sym = new Map(state.assets.map((a) => [a.id, a.symbol]));
    const summary = {
      from: impact.from, to: impact.to, total_realized_before: toDb(impact.totalRealizedBefore), total_realized_after: toDb(impact.totalRealizedAfter),
      total_cost_before: toDb(impact.totalCostBefore), total_cost_after: toDb(impact.totalCostAfter),
      rows: impact.rows.map((r) => ({ symbol: sym.get(r.assetId) ?? r.assetId, cost_before: toDb(r.costBefore), cost_after: toDb(r.costAfter), realized_before: toDb(r.realizedBefore), realized_after: toDb(r.realizedAfter) })),
    };
    const res = await store.setMethod({ portfolioId, expectedVersion: state.portfolio.ledger_version, method: to, impact: summary, ...serializeDerived(impact.after) });
    return { ok: true as const, version: res.version };
  });
}

// ---------- กระทบยอด ----------
export async function previewReconciliation(store: LedgerStore, portfolioId: string, observed: ObservedBalances) {
  const state = await store.load(portfolioId);
  const ledger = ledgerOf(state);
  const ids = new Map(state.assets.map((a) => [a.symbol, a.id]));
  return { state, items: reconcile(ledger, ids, observed) };
}

export async function applyReconciliation(store: LedgerStore, portfolioId: string, observed: ObservedBalances, opts: { adjust: boolean; reason: string; executedAt?: string }): Promise<Result<{ items: ReconItem[]; adjusted: number }>> {
  return withRetry(async () => {
    const { state, items } = await previewReconciliation(store, portfolioId, observed);
    const mismatches = items.filter((i) => !i.matched);
    const serial = items.map((i) => ({ kind: i.kind, key: i.key, app: toDb(i.app), system: toDb(i.system), diff: toDb(i.diff), matched: i.matched }));
    const recon = { items: serial, adjusted: opts.adjust && mismatches.length > 0, reason: opts.reason || null, as_of: new Date().toISOString() };
    if (!opts.adjust || mismatches.length === 0) {
      const ledger = ledgerOf(state);
      await store.apply({ portfolioId, expectedVersion: state.portfolio.ledger_version, ops: [], ...serializeDerived(ledger), recon });
      return { ok: true as const, items, adjusted: 0 };
    }
    if (!opts.reason.trim()) return fail("reason", "ต้องระบุเหตุผลในการปรับยอด");
    // หุ้นที่ยังไม่เคยมีในระบบ ต้องสร้าง asset ก่อนจึงปรับยอดได้
    const assets = symbolMap(state.assets);
    for (const i of mismatches) if (i.kind === "shares" && !i.assetId) { const a = await store.ensureAsset(i.key); assets.set(i.key, a); i.assetId = a.id; }
    const ops = buildAdjustmentRows(mismatches, opts.reason, opts.executedAt ?? new Date().toISOString(), newId).map((o, idx) => ({
      ...o, data: { ...o.data, idempotency_key: `recon:${newId()}`, created_at: new Date(Date.now() + idx).toISOString() },
    }));
    const rows: DbTxRow[] = ops.map((o) => ({
      id: o.data.id, type: o.data.type, executed_at: o.data.executed_at, created_at: o.data.created_at, asset_id: (o.data as { asset_id?: string }).asset_id ?? null,
      quantity: (o.data as { quantity?: string }).quantity ?? null, price: null, fx_rate: null, fee: "0",
      amount: (o.data as { amount?: string }).amount ?? null, currency: ((o.data as { currency?: string }).currency ?? null) as DbTxRow["currency"],
      counter_amount: null, counter_currency: null, settle_currency: null, amount_thb_actual: null, note: o.data.note, idempotency_key: o.data.idempotency_key, import_batch_id: null, deleted_at: null,
    } as DbTxRow));
    const ledger = simulate(state, [...state.transactions, ...rows], state.corporate_actions, state.portfolio.cost_method);
    if (ledger.errors.length) return fail("ledger", ledger.errors[0].message);
    await store.apply({ portfolioId, expectedVersion: state.portfolio.ledger_version, ops, ...serializeDerived(ledger), recon });
    return { ok: true as const, items, adjusted: ops.length };
  });
}

export { toDbOrNull };
