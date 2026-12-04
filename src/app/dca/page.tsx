import Link from "next/link";
import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel } from "@/components/ui";
import { PlanForm } from "@/components/simple-forms";
import { RebalanceHelper, WhatIfCalc } from "@/components/planner";
import { loadPlans } from "@/server/dca";
import { togglePlanAction } from "@/app/actions2";
import { buildPortfolioView } from "@/lib/ledger/view";
import { dec, fmtMoney } from "@/lib/money";

export const dynamic = "force-dynamic";
const FREQ = { weekly: "รายสัปดาห์", biweekly: "ทุก 2 สัปดาห์", monthly: "รายเดือน" } as const;

export default async function DcaPage() {
  const { supabase, store, portfolioId, user } = await getCtx();
  const state = await store.load(portfolioId);
  const plans = await loadPlans(supabase, state);
  const v = buildPortfolioView(state);
  const { data: tg } = await supabase.from("allocation_targets").select("asset_id,target_pct").eq("portfolio_id", portfolioId);
  const buckets = v.vals.filter((x) => x.qty.gt(0) && x.valueThb).map((x) => ({
    assetId: x.assetId, symbol: v.symbolById.get(x.assetId) ?? x.assetId, valueThb: x.valueThb!.toFixed(),
    targetPct: String((tg ?? []).find((t) => t.asset_id === x.assetId)?.target_pct ?? ""),
  }));
  return (
    <Shell title="DCA & วางแผน" email={user.email}>
      {plans.map(({ plan, cycles, done, missed, next, investedThb }) => (
        <Card key={plan.id}>
          <div className="flex justify-between items-start">
            <div><h2 className="font-medium">{plan.name}</h2><p className="text-sm text-slate-400">{plan.symbol} • {fmtMoney(dec(plan.amount_thb))} ฿ • {FREQ[plan.frequency]}</p></div>
            <form action={togglePlanAction}><input type="hidden" name="id" value={plan.id} /><input type="hidden" name="active" value={String(!plan.active)} /><button className="text-xs underline text-slate-400">{plan.active ? "หยุดแผน" : "เปิดแผน"}</button></form>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            <Badge tone="gain">ซื้อแล้ว {done} รอบ</Badge>
            <Badge tone={missed ? "loss" : "neutral"}>พลาด {missed} รอบ</Badge>
            <Badge tone="gold">รอบถัดไป {next ?? "—"}</Badge>
          </div>
          <p className="text-sm mt-2 num">เงินที่ลงไปตามรอบที่จับคู่ได้: {fmtMoney(dec(investedThb))} ฿</p>
          <details className="mt-2 text-xs text-slate-400"><summary className="cursor-pointer">รอบทั้งหมด</summary>
            <ul className="mt-1 space-y-0.5">{cycles.slice(-24).map((c) => <li key={c.key} className="num">{c.cycleDate} — {c.status === "done" ? "ซื้อแล้ว" : c.status === "missed" ? "พลาด" : "ถึงรอบ/ยังไม่ถึง"}</li>)}</ul>
          </details>
          <DataLabel>จับคู่รอบกับรายการซื้อ (จาก Dime ที่นำเข้า) ของหุ้นตัวเดียวกันภายใน 3 วันหลังวันครบรอบ • แจ้งเตือนรอบใน “ตั้งค่า/แจ้งเตือน” สร้างโดยงานตามรอบ 1 ครั้งต่อรอบ</DataLabel>
        </Card>
      ))}
      {plans.length === 0 && <Card><p className="text-slate-400">ยังไม่มีแผน DCA — เพิ่มด้านล่าง (Dime! ไม่มี DCA อัตโนมัติ ระบบนี้เตือนรอบแล้วคุณไปซื้อเองใน Dime)</p></Card>}
      <PlanForm />
      <WhatIfCalc />
      <RebalanceHelper buckets={buckets} />
      <p className="text-xs text-slate-500">เป้าหมายออม/เงินสำรองฉุกเฉิน ดูที่ <Link href="/goals" className="underline">เป้าหมาย</Link></p>
    </Shell>
  );
}
