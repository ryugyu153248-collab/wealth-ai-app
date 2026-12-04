import type { SupabaseClient } from "@supabase/supabase-js";
import type { CachedBars, CachedFx, MarketCache } from "./cache";
import type { Bar, DataClass, FxResult } from "./types";

/** แคชใน Supabase — ใช้ service role ฝั่งเซิร์ฟเวอร์เท่านั้น (ผู้ใช้เขียนตารางเหล่านี้ไม่ได้) */
export class SupabaseMarketCache implements MarketCache {
  constructor(private sb: SupabaseClient) {}

  async readBars(symbol: string): Promise<CachedBars | null> {
    const { data, error } = await this.sb.from("price_cache").select("price_date,open,high,low,close,volume,source,data_class,fetched_at,flagged")
      .eq("symbol", symbol).order("price_date", { ascending: true }).order("fetched_at", { ascending: true }).limit(2000);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return null;
    const byDate = new Map<string, (typeof data)[number]>();
    for (const r of data) byDate.set(r.price_date as string, r); // แถวที่ fetch ล่าสุดของวันนั้นชนะ
    const rows = [...byDate.values()];
    const latest = rows.reduce((a, b) => ((a.fetched_at as string) >= (b.fetched_at as string) ? a : b));
    const s = (v: unknown) => (v === null || v === undefined ? null : String(v)); // numeric -> string (PostgREST อาจให้ number; ราคาหุ้นพอไหว แต่เก็บเป็น string ทันที)
    const bars: Bar[] = rows.map((r) => ({ date: r.price_date as string, open: s(r.open), high: s(r.high), low: s(r.low), close: String(r.close), volume: s(r.volume) }));
    return { bars, source: latest.source as string, dataClass: latest.data_class as DataClass, fetchedAt: latest.fetched_at as string, flaggedDates: rows.filter((r) => r.flagged).map((r) => r.price_date as string) };
  }

  async writeBars(symbol: string, rows: { bar: Bar; flagged: boolean; reason: string | null }[], meta: { source: string; dataClass: DataClass; fetchedAt: string }) {
    const payload = rows.map(({ bar, flagged, reason }) => ({
      symbol, price_date: bar.date, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume,
      source: meta.source, data_class: meta.dataClass, fetched_at: meta.fetchedAt, flagged, flag_reason: reason,
    }));
    for (let i = 0; i < payload.length; i += 500) {
      const { error } = await this.sb.from("price_cache").upsert(payload.slice(i, i + 500), { onConflict: "symbol,price_date,source" });
      if (error) throw new Error(error.message);
    }
  }

  async readFx(pair: string): Promise<CachedFx | null> {
    const { data, error } = await this.sb.from("fx_rates").select("rate,rate_date,source,data_class,fetched_at")
      .eq("pair", pair).eq("flagged", false).order("rate_date", { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    const r = data?.[0];
    return r ? { rate: String(r.rate), rateDate: r.rate_date as string, source: r.source as string, dataClass: r.data_class as DataClass, fetchedAt: r.fetched_at as string } : null;
  }

  async writeFx(fx: FxResult, flagged: boolean) {
    const { error } = await this.sb.from("fx_rates").upsert(
      { pair: fx.pair, rate_date: fx.rateDate, rate: fx.rate, source: fx.source, data_class: fx.dataClass, fetched_at: fx.fetchedAt, flagged },
      { onConflict: "pair,rate_date,source" });
    if (error) throw new Error(error.message);
  }
}
