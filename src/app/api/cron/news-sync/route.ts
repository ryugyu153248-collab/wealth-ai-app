import { createClient } from "@supabase/supabase-js";
import { authorizeCron } from "@/lib/cron";
import { QuotaTracker } from "@/lib/market/quota";
import { dedupeNews, fetchCompanyNews, fetchEarnings, titleHash } from "@/lib/news/news";
import { anthropicClient, LLM_MODEL, summarizeNewsTh } from "@/lib/llm/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** ข่าว + ปฏิทินงบ จาก Finnhub -> แคช; สรุปไทย/sentiment ด้วย LLM เฉพาะเมื่อ NEWS_LLM_ENABLED=true และมี ANTHROPIC_API_KEY */
export async function POST(req: Request) {
  if (!authorizeCron(req.headers.get("authorization"), process.env.CRON_SECRET)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY, fh = process.env.FINNHUB_API_KEY;
  if (!url || !key) return Response.json({ error: "server not configured" }, { status: 500 });
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const started = new Date();
  if (!fh) {
    await sb.from("job_runs").insert({ job_name: "news-sync", status: "failed", started_at: started.toISOString(), finished_at: new Date().toISOString(), detail: { message: "ไม่ได้ตั้ง FINNHUB_API_KEY" } });
    return Response.json({ ok: false, error: "FINNHUB_API_KEY not set" }, { status: 503 });
  }
  const f = (u: string) => fetch(u, { cache: "no-store" });
  const quota = new QuotaTracker();
  const errors: string[] = [];
  try {
    const { data: assets } = await sb.from("assets").select("symbol,asset_class");
    const { data: wl } = await sb.from("watchlist").select("symbol");
    const symbols = [...new Set([...(assets ?? []).filter((a) => a.asset_class !== "cash").map((a) => a.symbol as string), ...(wl ?? []).map((w) => w.symbol as string)])].slice(0, 25);
    const from = day(new Date(started.getTime() - 7 * 86_400_000)), to = day(started);
    let inserted = 0, summarized = 0;
    const llm = process.env.NEWS_LLM_ENABLED === "true" && process.env.ANTHROPIC_API_KEY ? anthropicClient(process.env.ANTHROPIC_API_KEY) : null;
    for (const s of symbols) {
      if (quota.waitSeconds("finnhub", started) > 0) { errors.push("เกินโควตา Finnhub ต่อนาที"); break; }
      quota.consume("finnhub", started);
      try {
        const items = dedupeNews(await fetchCompanyNews(s, from, to, fh, f)).slice(-15);
        for (const it of items) {
          let sum: { summary_th: string; sentiment: string } | null = null;
          if (llm && summarized < 10) { try { sum = await summarizeNewsTh(it.headline, null, llm); summarized++; } catch { sum = null; } }
          const { error } = await sb.from("news_cache").insert({ symbol: it.symbol, url: it.url, headline: it.headline, source: it.source, published_at: it.publishedAt, title_hash: titleHash(it.headline), ...(sum ? { summary_th: sum.summary_th, sentiment: sum.sentiment, summarized_by: LLM_MODEL, summarized_at: new Date().toISOString() } : {}) });
          if (!error) inserted++; else if (error.code !== "23505") errors.push(error.message);
        }
      } catch (e) { errors.push(`${s}: ${(e as Error).message}`); }
    }
    let events = 0;
    try {
      const ev = await fetchEarnings(to, day(new Date(started.getTime() + 45 * 86_400_000)), fh, f);
      for (const e of ev.filter((x) => symbols.includes(x.symbol))) {
        const { error } = await sb.from("calendar_events").insert({ symbol: e.symbol, kind: "earnings", event_date: e.date, detail: e.detail, source: "finnhub" });
        if (!error) events++; else if (error.code !== "23505") errors.push(error.message);
      }
    } catch (e) { errors.push(`earnings: ${(e as Error).message}`); }
    await sb.from("job_runs").insert({ job_name: "news-sync", status: errors.length ? "failed" : "success", started_at: started.toISOString(), finished_at: new Date().toISOString(), detail: { inserted, summarized, events, errors } });
    return Response.json({ ok: errors.length === 0, inserted, summarized, events, errors });
  } catch (e) {
    await sb.from("job_runs").insert({ job_name: "news-sync", status: "failed", started_at: started.toISOString(), finished_at: new Date().toISOString(), detail: { message: (e as Error).message } });
    return Response.json({ ok: false }, { status: 500 });
  }
}
