import Link from "next/link";
import { getCtx } from "@/server/context";
import { readCachedBars } from "@/server/market";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel } from "@/components/ui";
import { WatchForm } from "@/components/simple-forms";
import { removeWatchAction } from "@/app/actions2";
import { dec, fmtMoney, fmtPct, ratio } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function WatchlistPage() {
  const { supabase, user } = await getCtx();
  const { data } = await supabase.from("watchlist").select("id,symbol,target_price,target_direction").order("created_at");
  const rows = await Promise.all((data ?? []).map(async (w) => ({ w, d: await readCachedBars(supabase, w.symbol as string) })));
  return (
    <Shell title="Watchlist" email={user.email}>
      <WatchForm />
      {rows.length === 0 ? <Card><p className="text-slate-400">ยังไม่มีหุ้นใน Watchlist</p></Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-slate-400 text-right"><th className="text-left">หุ้น</th><th>ราคาปิด ($)</th><th>เปลี่ยน 1 วัน</th><th>เป้าหมาย</th><th>ห่างจากเป้า</th><th>ข้อมูล</th><th /></tr></thead>
            <tbody>{rows.map(({ w, d }) => {
              const last = d?.bars[d.bars.length - 1], prev = d && d.bars.length > 1 ? d.bars[d.bars.length - 2] : null;
              const chg = last && prev ? ratio(dec(last.close).minus(dec(prev.close)), dec(prev.close))?.times(100) ?? null : null;
              const tp = w.target_price ? dec(String(w.target_price)) : null;
              const gap = last && tp ? ratio(tp.minus(dec(last.close)), dec(last.close))?.times(100) ?? null : null;
              const hit = last && tp ? (w.target_direction === "above" ? dec(last.close).gte(tp) : dec(last.close).lte(tp)) : false;
              return (
                <tr key={w.id as string} className="text-right num border-t border-navy-700">
                  <td className="text-left"><Link href={`/stocks/${w.symbol}`} className="underline text-gold">{w.symbol as string}</Link></td>
                  <td>{last ? fmtMoney(dec(last.close)) : <span className="text-slate-500">ไม่มีข้อมูล</span>}</td>
                  <td className={chg === null ? "text-slate-500" : chg.gte(0) ? "text-gain" : "text-loss"}>{chg === null ? "ไม่มีข้อมูล" : fmtPct(chg)}</td>
                  <td>{tp ? `${w.target_direction === "above" ? "≥" : "≤"} ${fmtMoney(tp)}` : "—"} {hit && <Badge tone="gold">ถึงเป้า</Badge>}</td>
                  <td>{gap ? fmtPct(gap) : "—"}</td>
                  <td className="text-left text-xs">{d ? <>{d.source} • {d.dataClass === "end_of_day" ? "EOD" : d.dataClass === "delayed" ? "ล่าช้า" : "เรียลไทม์"} • {d.lastBarDate}{d.stale && <Badge tone="warn">เก่า</Badge>}</> : "—"}</td>
                  <td><form action={removeWatchAction}><input type="hidden" name="id" value={w.id as string} /><button className="text-xs underline text-slate-400">ลบ</button></form></td>
                </tr>
              );
            })}</tbody>
          </table>
          <DataLabel>ราคาจากแคชของงานตามรอบ (ไม่ใช่เรียลไทม์) • “ถึงเป้า” คำนวณจากราคาปิดล่าสุดเท่านั้น และถ้าข้อมูลเก่าจะติดป้ายเก่า</DataLabel>
        </Card>
      )}
    </Shell>
  );
}
