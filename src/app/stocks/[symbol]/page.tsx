import { getCtx } from "@/server/context";
import { readCachedBars } from "@/server/market";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel, Notice } from "@/components/ui";
import { PriceChart } from "@/components/price-chart";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
const CLASS_TH = { realtime: "เรียลไทม์", delayed: "ล่าช้า", end_of_day: "สิ้นวัน (EOD)" } as const;

export default async function StockPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const sym = decodeURIComponent(symbol).toUpperCase().replace(/[^A-Z0-9.\-]/g, "");
  const { supabase, user } = await getCtx();
  const d = await readCachedBars(supabase, sym);
  return (
    <Shell title={`${sym} — กราฟราคา`} email={user.email}>
      {!d && <Card><p className="text-slate-400">ไม่มีข้อมูลราคาของ {sym} ในแคช (ระบบไม่แต่งตัวเลข) — ข้อมูลจะถูกดึงโดยงานตามรอบเมื่อ {sym} อยู่ในพอร์ตหรือ Watchlist และตั้งค่า API key แล้ว</p></Card>}
      {d && (
        <>
          {d.stale && <Notice>ข้อมูลเก่า: แท่งล่าสุดคือ {d.lastBarDate} (เก่า {d.ageDays} วัน) — อย่าใช้เป็นราคาปัจจุบัน</Notice>}
          {d.flaggedDates.length > 0 && <Notice>มี {d.flaggedDates.length} วันที่ถูกติดธงผิดปกติ (เช่น ราคากระโดดแรง) — ตรวจกับแหล่งอื่นก่อนใช้: {d.flaggedDates.slice(-5).join(", ")}</Notice>}
          <Card>
            <PriceChart bars={d.bars.filter((b) => b.open && b.high && b.low).map((b) => ({ time: b.date, open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close) }))} />
            <div className="mt-2 flex flex-wrap gap-2 items-center">
              <Badge tone="neutral">{CLASS_TH[d.dataClass]}</Badge>
              <DataLabel>แหล่งที่มา {d.source} • ดึงเมื่อ {fmtDateTime(d.fetchedAt)} • ราคาปิดล่าสุด {d.bars[d.bars.length - 1].close} $ ({d.lastBarDate}) • ย้อนหลังตามที่แผนฟรีของผู้ให้บริการให้</DataLabel>
            </div>
          </Card>
        </>
      )}
    </Shell>
  );
}
