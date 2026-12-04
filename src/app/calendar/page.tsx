import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Card, DataLabel, Notice } from "@/components/ui";

export const dynamic = "force-dynamic";
const KIND = { earnings: "ประกาศงบ", ex_dividend: "วัน XD (ขึ้นเครื่องหมายไม่รับปันผล)", dividend_pay: "วันจ่ายปันผล", fomc: "ประชุม FOMC" } as const;

export default async function CalendarPage() {
  const { supabase, user, store, portfolioId } = await getCtx();
  const state = await store.load(portfolioId);
  const mine = new Set(state.assets.map((a) => a.symbol));
  const { data: wl } = await supabase.from("watchlist").select("symbol");
  (wl ?? []).forEach((w) => mine.add(w.symbol as string));
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase.from("calendar_events").select("id,symbol,kind,event_date,source,fetched_at").gte("event_date", today).order("event_date").limit(200);
  const rows = (data ?? []).filter((e) => e.symbol === null || mine.has(e.symbol as string));
  return (
    <Shell title="ปฏิทินเหตุการณ์" email={user.email}>
      <Notice>แสดงเฉพาะเหตุการณ์ที่ดึงมาได้จริงจากแหล่งข้อมูล — ตอนนี้มีเฉพาะ “ประกาศงบ” จาก Finnhub (ยังไม่ยืนยันว่าแผนฟรีเปิดให้ใช้). วัน XD/จ่ายปันผล และ FOMC <b>ยังไม่มีแหล่งข้อมูลที่ยืนยันแล้ว</b> จึงแสดง “ไม่มีข้อมูล” แทนการเดาวันที่</Notice>
      {rows.length === 0 && <Card><p className="text-slate-400">ไม่มีข้อมูลเหตุการณ์ที่จะมาถึงสำหรับหุ้นของคุณ</p></Card>}
      {rows.map((e) => (
        <Card key={e.id as string}>
          <div className="flex justify-between"><span className="font-medium">{(e.symbol as string) ?? "ตลาดโดยรวม"} — {KIND[e.kind as keyof typeof KIND]}</span><span className="num">{e.event_date as string}</span></div>
          <DataLabel>แหล่งที่มา {e.source as string} • ดึงเมื่อ {String(e.fetched_at).slice(0, 10)} • วันที่อาจเปลี่ยน ตรวจกับประกาศของบริษัท</DataLabel>
        </Card>
      ))}
    </Shell>
  );
}
