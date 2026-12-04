"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCtx } from "@/server/context";
import {
  addCorporateAction, applyCostMethod, applyReconciliation, commitImport, deleteTransaction, editTransaction,
  previewImport, previewReconciliation, restoreTransaction, revertToAuditValues, submitTransaction,
  type ImportPreview, type Fail,
} from "@/lib/service/ledgerService";
import { getParser } from "@/lib/import/registry";
import type { TxDraftInput } from "@/lib/schemas";
import { toDb, dec } from "@/lib/money";

export interface FormState { ok?: boolean; message?: string; errors?: { field?: string; message: string }[]; nonce?: number }
const bangkok = (local: string) => (/[zZ+]|-\d\d:\d\d$/.test(local) ? local : `${local.length === 16 ? local + ":00" : local}+07:00`);
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const failState = (r: Fail): FormState => ({ ok: false, message: r.message, errors: r.issues });

// ---------- Auth ----------
export async function signInAction(_: FormState, f: FormData): Promise<FormState> {
  const sb = await createClient();
  const { error } = await sb.auth.signInWithPassword({ email: str(f, "email"), password: str(f, "password") });
  if (error) return { ok: false, message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" };
  redirect("/");
}
export async function signUpAction(_: FormState, f: FormData): Promise<FormState> {
  const password = str(f, "password");
  if (password.length < 8) return { ok: false, message: "รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร" };
  const sb = await createClient();
  const { data, error } = await sb.auth.signUp({ email: str(f, "email"), password });
  if (error) return { ok: false, message: error.message };
  if (!data.session) return { ok: true, message: "สมัครสำเร็จ — กรุณายืนยันอีเมลก่อนเข้าสู่ระบบ" };
  redirect("/");
}
export async function signOutAction() {
  const sb = await createClient();
  await sb.auth.signOut();
  redirect("/login");
}

// ---------- ธุรกรรม ----------
function draftFromForm(f: FormData): TxDraftInput {
  const dt = str(f, "executedAt");
  return {
    type: str(f, "type") as TxDraftInput["type"], executedAt: dt ? new Date(bangkok(dt)).toISOString() : "",
    symbol: str(f, "symbol"), quantity: str(f, "quantity"), price: str(f, "price"), fxRate: str(f, "fxRate"), fee: str(f, "fee"),
    amount: str(f, "amount"), currency: str(f, "currency"), counterAmount: str(f, "counterAmount"),
    counterCurrency: str(f, "counterCurrency"), settleCurrency: str(f, "settleCurrency"),
    amountThbActual: str(f, "amountThbActual"), note: str(f, "note"),
  };
}
const refresh = () => { for (const p of ["/", "/transactions", "/import", "/reconcile", "/settings", "/audit"]) revalidatePath(p); };

export async function addTransactionAction(_: FormState, f: FormData): Promise<FormState> {
  const { store, portfolioId } = await getCtx();
  const key = str(f, "idempotencyKey");
  if (!key) return { ok: false, message: "ไม่พบ idempotency key" };
  const r = await submitTransaction(store, portfolioId, draftFromForm(f), key);
  if (!r.ok) return failState(r);
  refresh();
  return { ok: true, message: r.duplicate ? "รายการนี้ถูกบันทึกไว้แล้ว (ไม่บันทึกซ้ำ)" : "บันทึกแล้ว", nonce: Date.now() };
}
export async function editTransactionAction(_: FormState, f: FormData): Promise<FormState> {
  const { store, portfolioId } = await getCtx();
  const r = await editTransaction(store, portfolioId, str(f, "id"), draftFromForm(f));
  if (!r.ok) return failState(r);
  refresh();
  return { ok: true, message: "แก้ไขแล้ว — คำนวณ ledger ใหม่ทั้งหมด", nonce: Date.now() };
}
export async function deleteTransactionAction(f: FormData) {
  const { store, portfolioId } = await getCtx();
  const r = await deleteTransaction(store, portfolioId, str(f, "id"));
  if (!r.ok) redirect(`/transactions?error=${encodeURIComponent(r.message)}`);
  refresh();
  redirect("/transactions");
}
export async function restoreTransactionAction(f: FormData) {
  const { store, portfolioId } = await getCtx();
  const r = await restoreTransaction(store, portfolioId, str(f, "id"));
  if (!r.ok) redirect(`/transactions?error=${encodeURIComponent(r.message)}`);
  refresh();
  redirect("/transactions");
}
export async function addCorpActionAction(_: FormState, f: FormData): Promise<FormState> {
  const { store, portfolioId } = await getCtx();
  const dt = str(f, "effectiveAt");
  const r = await addCorporateAction(store, portfolioId, {
    actionType: str(f, "actionType"), symbol: str(f, "symbol"), newSymbol: str(f, "newSymbol"), ratioNew: str(f, "ratioNew"),
    ratioOld: str(f, "ratioOld"), effectiveAt: dt ? new Date(bangkok(dt)).toISOString() : "", note: str(f, "note"),
  }, str(f, "idempotencyKey"));
  if (!r.ok) return failState(r);
  refresh();
  return { ok: true, message: "บันทึก Corporate Action แล้ว", nonce: Date.now() };
}
export async function revertAuditAction(f: FormData) {
  const { store, portfolioId, supabase } = await getCtx();
  const { data } = await supabase.from("audit_log").select("record_id, old_data, table_name").eq("id", str(f, "auditId")).single();
  if (!data || data.table_name !== "transactions" || !data.old_data) redirect("/audit?error=" + encodeURIComponent("กู้คืนได้เฉพาะรายการธุรกรรมที่มีค่าเดิม"));
  const r = await revertToAuditValues(store, portfolioId, data.record_id, data.old_data);
  if (!r.ok) redirect(`/audit?error=${encodeURIComponent(r.message)}`);
  refresh();
  redirect("/audit");
}

// ---------- Import ----------
export interface ImportState extends FormState { preview?: ImportPreview; fileText?: string; fileName?: string; parserId?: string }
export async function previewImportAction(_: ImportState, f: FormData): Promise<ImportState> {
  const { store, portfolioId } = await getCtx();
  const parser = getParser(str(f, "parserId"));
  if (!parser || parser.status !== "ready") return { ok: false, message: "ช่องทางนี้ยังไม่พร้อมใช้งาน" };
  const file = f.get("file");
  let text = str(f, "fileText"), name = str(f, "fileName");
  if (file instanceof File && file.size > 0) {
    if (file.size > 2_000_000) return { ok: false, message: "ไฟล์ใหญ่เกิน 2 MB" };
    text = await file.text(); name = file.name;
  }
  if (!text) return { ok: false, message: "กรุณาเลือกไฟล์" };
  const preview = await previewImport(store, portfolioId, parser.parse(text));
  return { ok: true, preview, fileText: text, fileName: name, parserId: parser.id };
}
export async function commitImportAction(_: ImportState, f: FormData): Promise<ImportState> {
  const { store, portfolioId, supabase, user } = await getCtx();
  const parser = getParser(str(f, "parserId"));
  const text = str(f, "fileText"), name = str(f, "fileName") || "import.csv";
  if (!parser || parser.status !== "ready" || !text) return { ok: false, message: "ข้อมูลไม่ครบ" };
  const parsed = parser.parse(text);
  // เก็บไฟล์ต้นฉบับใน bucket private (path ขึ้นต้นด้วย user id ตาม storage policy)
  const path = `${user.id}/${Date.now()}-${name.replace(/[^\w.\-]+/g, "_")}`;
  const up = await supabase.storage.from("statements").upload(path, new Blob([text], { type: "text/csv" }), { upsert: false });
  if (up.error) return { ok: false, message: `เก็บไฟล์ต้นฉบับไม่สำเร็จ: ${up.error.message}` };
  const r = await commitImport(store, portfolioId, parsed, { source: parser.id, fileName: name, fileBytes: text, storagePath: path });
  if (!r.ok) { await supabase.storage.from("statements").remove([path]); return { ...failState(r), preview: await previewImport(store, portfolioId, parsed), fileText: text, fileName: name, parserId: parser.id }; }
  refresh();
  return { ok: true, message: `นำเข้า ${r.inserted} รายการ ข้ามที่ซ้ำ ${r.skipped} รายการ`, nonce: Date.now() };
}

// ---------- ต้นทุน WAC/FIFO ----------
export async function applyCostMethodAction(f: FormData) {
  const { store, portfolioId } = await getCtx();
  const to = str(f, "method") === "FIFO" ? "FIFO" : "WAC";
  const r = await applyCostMethod(store, portfolioId, to);
  if (!r.ok) redirect(`/settings?error=${encodeURIComponent(r.message)}`);
  refresh();
  redirect("/settings?changed=1");
}

// ---------- กระทบยอด ----------
export interface ReconState extends FormState { items?: { kind: string; key: string; app: string; system: string; diff: string; matched: boolean }[] }
function observedFromForm(f: FormData) {
  const shares: Record<string, string> = {};
  const bad: string[] = [];
  for (const raw of str(f, "shares").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z0-9.\-]+)\s*[:=,\s]\s*([\d.,]+)$/);
    if (m) shares[m[1].toUpperCase()] = m[2].replace(/,/g, "");
    else bad.push(line);
  }
  return { bad, shares, cash: { THB: str(f, "cashThb").replace(/,/g, ""), USD: str(f, "cashUsd").replace(/,/g, "") } };
}
const itemsOut = (items: Awaited<ReturnType<typeof previewReconciliation>>["items"]) =>
  items.map((i) => ({ kind: i.kind, key: i.key, app: toDb(i.app), system: toDb(i.system), diff: toDb(i.diff), matched: i.matched }));
export async function reconcileAction(_: ReconState, f: FormData): Promise<ReconState> {
  const { store, portfolioId } = await getCtx();
  const { bad, ...obs } = observedFromForm(f);
  if (bad.length) return { ok: false, message: `กรอกจำนวนหุ้นให้ครบ ("สัญลักษณ์ จำนวน"): ${bad.join(" | ")}` };
  try { [...Object.values(obs.shares), obs.cash.THB, obs.cash.USD].forEach((v) => v && dec(v)); } catch { return { ok: false, message: "ตัวเลขไม่ถูกต้อง" }; }
  if (str(f, "intent") === "adjust") {
    const r = await applyReconciliation(store, portfolioId, obs, { adjust: true, reason: str(f, "reason") });
    if (!r.ok) return failState(r);
    refresh();
    return { ok: true, message: `ปรับยอด ${r.adjusted} รายการแล้ว`, items: itemsOut((await previewReconciliation(store, portfolioId, obs)).items) };
  }
  const { items } = await previewReconciliation(store, portfolioId, obs);
  return { ok: true, items: itemsOut(items), message: items.every((i) => i.matched) ? "ตรงกับแอป Dime! ทุกรายการ" : "พบส่วนต่าง — ตรวจสอบก่อนปรับยอด" };
}

// ---------- ราคา/FX (กรอกเอง) ----------
export async function saveQuoteAction(_: FormState, f: FormData): Promise<FormState> {
  const { supabase, user } = await getCtx();
  const kind = str(f, "kind") === "fx" ? "fx" : "price";
  const symbol = kind === "fx" ? "USDTHB" : str(f, "symbol").trim().toUpperCase();
  const value = str(f, "value").replace(/,/g, "").trim();
  if (!symbol || !/^\d+(\.\d+)?$/.test(value) || dec(value).lte(0)) return { ok: false, message: "ตัวเลขต้องมากกว่า 0" };
  const { error } = await supabase.from("manual_quotes").upsert({ user_id: user.id, kind, symbol, value, as_of: new Date().toISOString() }, { onConflict: "user_id,kind,symbol" });
  if (error) return { ok: false, message: error.message };
  refresh(); revalidatePath("/prices");
  return { ok: true, message: "บันทึกแล้ว", nonce: Date.now() };
}
