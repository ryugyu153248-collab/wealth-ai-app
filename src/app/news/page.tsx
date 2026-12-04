import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel, Notice } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
const SENT = { positive: ["gain", "โทนบวก"], neutral: ["neutral", "เป็นกลาง"], negative: ["loss", "โทนลบ"] } as const;

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const { s } = await searchParams;
  const { supabase, user } = await getCtx();
  let q = supabase.from("news_cache").select("id,symbol,url,headline,source,published_at,summary_th,sentiment,summarized_by").order("published_at", { ascending: false }).limit(60);
  if (s) q = q.eq("symbol", s.toUpperCase());
  const { data } = await q;
  const { data: syms } = await supabase.from("watchlist").select("symbol");
  const { data: last } = await supabase.from("job_runs").select("finished_at,status").eq("job_name", "news-sync").order("started_at", { ascending: false }).limit(1);
  return (
    <Shell title="ข่าว" email={user.email}>
      <div className="flex flex-wrap gap-2 text-xs">
        <a href="/news" className="underline">ทั้งหมด</a>
        {(syms ?? []).map((w) => <a key={w.symbol as string} className="underline" href={`/news?s=${w.symbol}`}>{w.symbol as string}</a>)}
      </div>
      <DataLabel>อัปเดตล่าสุดโดยงานตามรอบ: {last?.[0] ? `${fmtDateTime(last[0].finished_at as string)} (${last[0].status})` : "ยังไม่เคยทำงาน"} • ข่าวจาก Finnhub พร้อมลิงก์ต้นฉบับ</DataLabel>
      {(data ?? []).length === 0 && <Card><p className="text-slate-400">ไม่มีข้อมูลข่าว (ยังไม่ได้ตั้ง FINNHUB_API_KEY หรืองานตามรอบยังไม่ทำงาน)</p></Card>}
      {(data ?? []).map((n) => (
        <Card key={n.id as string}>
          <a href={n.url as string} target="_blank" rel="noopener noreferrer" className="font-medium underline">{n.headline as string}</a>
          <p className="text-xs text-slate-500 mt-1">{n.symbol as string} • {n.source as string} • {fmtDateTime(n.published_at as string)}</p>
          {n.summary_th && (
            <div className="mt-2 text-sm">
              <p>{n.summary_th as string}</p>
              <div className="mt-1 flex gap-2 items-center">{n.sentiment && <Badge tone={SENT[n.sentiment as keyof typeof SENT][0]}>{SENT[n.sentiment as keyof typeof SENT][1]}</Badge>}<DataLabel>สรุปโดย AI ({n.summarized_by as string}) — อาจคลาดเคลื่อน ตรวจกับต้นฉบับ ไม่ใช่คำแนะนำลงทุน</DataLabel></div>
            </div>
          )}
        </Card>
      ))}
      <Notice>การสรุปภาษาไทย/โทนข่าวด้วย AI ปิดเป็นค่าเริ่มต้น (เปิดด้วย NEWS_LLM_ENABLED=true ฝั่งเซิร์ฟเวอร์) ถ้าไม่เปิดจะแสดงเฉพาะพาดหัวต้นฉบับ</Notice>
    </Shell>
  );
}
