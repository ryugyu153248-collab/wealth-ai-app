import { createClient } from "@supabase/supabase-js";
import { authorizeCron } from "@/lib/cron";
import { generateDcaReminders, type ActivePlan } from "@/lib/jobs/dcaReminders";
import { QuotaTracker } from "@/lib/market/quota";
import { SupabaseMarketCache } from "@/lib/market/supabaseCache";
import { syncMarket } from "@/lib/market/sync";
import { twelveData } from "@/lib/market/providers/twelvedata";
import { frankfurter } from "@/lib/market/providers/frankfurter";
import type { MarketProvider } from "@/lib/market/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** ดึงราคา/FX เข้าแคช + สร้างแจ้งเตือนรอบ DCA (idempotent). เรียกโดย GitHub Actions ด้วย Bearer CRON_SECRET */
export async function POST(req: Request) {
  if (!authorizeCron(req.headers.get("authorization"), process.env.CRON_SECRET)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return Response.json({ error: "server not configured" }, { status: 500 });
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const started = new Date();
  const today = started.toISOString().slice(0, 10);
  try {
    const providers: MarketProvider[] = [];
    if (process.env.TWELVEDATA_API_KEY) providers.push(twelveData(process.env.TWELVEDATA_API_KEY));
    providers.push(frankfurter()); // ไม่ต้องใช้ key (เฉพาะ FX)

    const { data: usage } = await sb.from("provider_usage").select("provider,calls").eq("day", today);
    const quota = new QuotaTracker(undefined, Object.fromEntries((usage ?? []).map((u) => [u.provider as string, u.calls as number])));
    const before = new Map((usage ?? []).map((u) => [u.provider as string, u.calls as number]));

    const { data: assets } = await sb.from("assets").select("symbol,asset_class");
    const { data: wl } = await sb.from("watchlist").select("symbol");
    const symbols = [...(assets ?? []).filter((a) => a.asset_class !== "cash").map((a) => a.symbol as string), ...(wl ?? []).map((w) => w.symbol as string)];

    const cache = new SupabaseMarketCache(sb);
    const report = await syncMarket(symbols, { providers, cache, quota, fetcher: (u) => fetch(u, { cache: "no-store" }), now: () => new Date() }, cache);

    for (const p of ["twelvedata", "frankfurter"]) { // บันทึกโควตาที่ใช้ไป (ส่วนต่างจากก่อนรัน)
      const used = quota.usedToday(p) - (before.get(p) ?? 0);
      if (used > 0) await sb.rpc("bump_provider_usage", { p_provider: p, p_day: today, p_n: used });
    }

    const { data: plans } = await sb.from("dca_plans").select("id,user_id,name,amount_thb,frequency,day_of_cycle,start_date,assets(symbol)").eq("active", true);
    const active: ActivePlan[] = (plans ?? []).map((p: any) => ({ id: p.id, userId: p.user_id, name: p.name, symbol: p.assets?.symbol ?? "?", amountThb: String(p.amount_thb), frequency: p.frequency, startDate: p.start_date, dayOfCycle: p.day_of_cycle }));
    const dca = await generateDcaReminders(active, { async insertOnce(u, k, kind, t, b) { const { data, error } = await sb.rpc("insert_alert_once", { p_user: u, p_key: k, p_kind: kind, p_title: t, p_body: b }); if (error) throw new Error(error.message); return data === true; } }, today);

    await sb.from("job_runs").insert({ job_name: "market-sync", status: "success", started_at: started.toISOString(), finished_at: new Date().toISOString(), detail: { report, dca } });
    return Response.json({ ok: true, report, dca });
  } catch (e) {
    await sb.from("job_runs").insert({ job_name: "market-sync", status: "failed", started_at: started.toISOString(), finished_at: new Date().toISOString(), detail: { message: (e as Error).message } });
    return Response.json({ ok: false }, { status: 500 });
  }
}
