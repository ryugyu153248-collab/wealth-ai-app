"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCtx } from "@/server/context";
import { dec } from "@/lib/money";

const sym = z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,12}$/, "สัญลักษณ์หุ้นไม่ถูกต้อง");
const pos = z.string().trim().refine((v) => { try { return dec(v).gt(0); } catch { return false; } }, "ต้องเป็นตัวเลขมากกว่า 0");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "วันที่ไม่ถูกต้อง");
const g = (f: FormData, k: string) => String(f.get(k) ?? "");
export interface Res { ok: boolean; message?: string }
const bad = (e: z.ZodError): Res => ({ ok: false, message: e.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง" });

export async function createPlanAction(_: Res | null, f: FormData): Promise<Res> {
  const p = z.object({ symbol: sym, name: z.string().trim().min(1).max(80), amount: pos, frequency: z.enum(["weekly", "biweekly", "monthly"]), start: date, day: z.coerce.number().int().min(1).max(31).optional() }).safeParse({ symbol: g(f, "symbol"), name: g(f, "name"), amount: g(f, "amount"), frequency: g(f, "frequency"), start: g(f, "start"), day: g(f, "day") || undefined });
  if (!p.success) return bad(p.error);
  const { supabase, store, portfolioId } = await getCtx();
  const asset = await store.ensureAsset(p.data.symbol);
  const { error } = await supabase.from("dca_plans").insert({ portfolio_id: portfolioId, asset_id: asset.id, name: p.data.name, amount_thb: p.data.amount, frequency: p.data.frequency, day_of_cycle: p.data.frequency === "monthly" ? p.data.day ?? null : null, start_date: p.data.start });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/dca");
  return { ok: true };
}
export async function togglePlanAction(f: FormData) {
  const { supabase } = await getCtx();
  await supabase.from("dca_plans").update({ active: g(f, "active") === "true" }).eq("id", g(f, "id"));
  revalidatePath("/dca");
}

export async function createGoalAction(_: Res | null, f: FormData): Promise<Res> {
  const p = z.object({ name: z.string().trim().min(1).max(80), target: pos, current: z.string().trim().refine((v) => { try { return dec(v || "0").gte(0); } catch { return false; } }, "ยอดปัจจุบันต้องเป็นตัวเลข ≥ 0"), due: date.optional() }).safeParse({ name: g(f, "name"), target: g(f, "target"), current: g(f, "current") || "0", due: g(f, "due") || undefined });
  if (!p.success) return bad(p.error);
  const { supabase } = await getCtx();
  const { error } = await supabase.from("goals").insert({ name: p.data.name, is_emergency_fund: g(f, "emergency") === "on", target_amount_thb: p.data.target, current_amount_thb: p.data.current || "0", due_date: p.data.due ?? null });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/goals");
  return { ok: true };
}
export async function updateGoalAmountAction(f: FormData) {
  const v = g(f, "current");
  try { if (dec(v).lt(0)) return; } catch { return; }
  const { supabase } = await getCtx();
  await supabase.from("goals").update({ current_amount_thb: v }).eq("id", g(f, "id"));
  revalidatePath("/goals");
}
export async function deleteGoalAction(f: FormData) {
  const { supabase } = await getCtx();
  await supabase.from("goals").delete().eq("id", g(f, "id"));
  revalidatePath("/goals");
}

export async function addWatchAction(_: Res | null, f: FormData): Promise<Res> {
  const p = z.object({ symbol: sym, target: pos.optional(), dir: z.enum(["above", "below"]) }).safeParse({ symbol: g(f, "symbol"), target: g(f, "target") || undefined, dir: g(f, "dir") || "above" });
  if (!p.success) return bad(p.error);
  const { supabase } = await getCtx();
  const { error } = await supabase.from("watchlist").upsert({ symbol: p.data.symbol, target_price: p.data.target ?? null, target_direction: p.data.dir }, { onConflict: "user_id,symbol" });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/watchlist");
  return { ok: true };
}
export async function removeWatchAction(f: FormData) {
  const { supabase } = await getCtx();
  await supabase.from("watchlist").delete().eq("id", g(f, "id"));
  revalidatePath("/watchlist");
}

export async function saveTargetsAction(_: Res | null, f: FormData): Promise<Res> {
  const { supabase, portfolioId } = await getCtx();
  const rows: { asset_id: string; target_pct: string }[] = [];
  let sum = dec(0);
  for (const [k, v] of f.entries()) {
    if (!k.startsWith("t:")) continue;
    const s = String(v).trim();
    if (s === "") continue;
    let d; try { d = dec(s); } catch { return { ok: false, message: "สัดส่วนต้องเป็นตัวเลข" }; }
    if (d.lt(0) || d.gt(100)) return { ok: false, message: "สัดส่วนต้องอยู่ระหว่าง 0–100" };
    sum = sum.plus(d);
    rows.push({ asset_id: k.slice(2), target_pct: d.toFixed() });
  }
  if (rows.length && !sum.eq(100)) return { ok: false, message: `สัดส่วนรวมต้องเป็น 100% (ตอนนี้ ${sum.toFixed()}%)` };
  await supabase.from("allocation_targets").delete().eq("portfolio_id", portfolioId);
  if (rows.length) { const { error } = await supabase.from("allocation_targets").insert(rows.map((r) => ({ ...r, portfolio_id: portfolioId }))); if (error) return { ok: false, message: error.message }; }
  revalidatePath("/dca");
  return { ok: true, message: "บันทึกแล้ว" };
}

export async function markAlertsReadAction() {
  const { supabase } = await getCtx();
  await supabase.from("alerts").update({ read_at: new Date().toISOString() }).is("read_at", null);
  revalidatePath("/");
}

// ---------- Import จาก screenshot (LLM ปิดเป็นค่าเริ่มต้น; ผู้ใช้ต้องเปิดเองใน ตั้งค่า) ----------
import { anthropicClient } from "@/lib/llm/llm";
import { ALLOWED_IMAGE, extractFromScreenshot, MAX_IMAGE_BYTES, toCsvText, type ExtractedRow } from "@/lib/import/screenshot";

export interface ShotState { ok?: boolean; message?: string; rows?: ExtractedRow[]; csv?: string }

export async function extractScreenshotAction(_: ShotState, f: FormData): Promise<ShotState> {
  const { supabase, user } = await getCtx();
  const { data: prof } = await supabase.from("profiles").select("settings").eq("id", user.id).maybeSingle();
  if ((prof?.settings as { llm_import?: boolean } | null)?.llm_import !== true) return { ok: false, message: "ยังไม่ได้เปิดใช้การอ่านภาพด้วย AI — เปิดได้ที่ ตั้งค่า (ส่งภาพไปยังผู้ให้บริการ LLM และมีค่าใช้จ่ายตามการใช้งาน)" };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { ok: false, message: "เซิร์ฟเวอร์ยังไม่ได้ตั้ง ANTHROPIC_API_KEY" };
  const file = f.get("image");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "กรุณาเลือกรูป" };
  if (!ALLOWED_IMAGE.includes(file.type)) return { ok: false, message: "รองรับเฉพาะ PNG / JPEG / WebP" };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, message: "รูปใหญ่เกิน 4 MB" };
  const bytes = Buffer.from(await file.arrayBuffer());
  const path = `${user.id}/screenshots/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const up = await supabase.storage.from("statements").upload(path, bytes, { contentType: file.type, upsert: false });
  if (up.error) return { ok: false, message: `เก็บรูปต้นฉบับไม่สำเร็จ: ${up.error.message}` };
  try {
    const rows = await extractFromScreenshot({ mediaType: file.type, data: bytes.toString("base64") }, anthropicClient(key));
    if (rows.length === 0) return { ok: false, message: "ไม่พบรายการในรูป" };
    return { ok: true, rows, csv: toCsvText(rows), message: `อ่านได้ ${rows.length} แถว — ตรวจแก้ในช่องข้อความ แล้วกด “ดูตัวอย่างก่อนบันทึก”` };
  } catch (e) {
    return { ok: false, message: `อ่านภาพไม่สำเร็จ: ${(e as Error).message}` };
  }
}

export async function setLlmImportAction(f: FormData) {
  const { supabase, user } = await getCtx();
  const { data: prof } = await supabase.from("profiles").select("settings").eq("id", user.id).maybeSingle();
  await supabase.from("profiles").update({ settings: { ...((prof?.settings as object) ?? {}), llm_import: g(f, "on") === "true" } }).eq("id", user.id);
  revalidatePath("/settings");
  revalidatePath("/import");
}
