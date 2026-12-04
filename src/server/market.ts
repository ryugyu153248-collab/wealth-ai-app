import type { SupabaseClient } from "@supabase/supabase-js";
import { freshness } from "@/lib/market/anomaly";
import { SupabaseMarketCache } from "@/lib/market/supabaseCache";

/** อ่านราคาจากแคชด้วย client ของผู้ใช้ (RLS: อ่านได้อย่างเดียว) — ไม่เรียก API ภายนอกจากหน้าเว็บ */
export async function readCachedBars(sb: SupabaseClient, symbol: string, now = new Date()) {
  const c = await new SupabaseMarketCache(sb).readBars(symbol.toUpperCase());
  if (!c) return null;
  const last = c.bars[c.bars.length - 1].date;
  const fr = freshness(last, now);
  return { ...c, lastBarDate: last, stale: fr.stale, ageDays: fr.ageDays };
}

export async function readCachedFx(sb: SupabaseClient) {
  return new SupabaseMarketCache(sb).readFx("USDTHB");
}

export async function readFxHistory(sb: SupabaseClient): Promise<{ date: string; rate: string }[]> {
  const { data, error } = await sb.from("fx_rates").select("rate_date,rate").eq("pair", "USDTHB").eq("flagged", false).order("rate_date", { ascending: true }).limit(3000);
  if (error) throw new Error(error.message);
  const byDate = new Map<string, string>();
  for (const r of data ?? []) byDate.set(r.rate_date as string, String(r.rate));
  return [...byDate.entries()].map(([date, rate]) => ({ date, rate }));
}
