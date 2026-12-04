import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Card } from "@/components/ui";
import { GoalForm } from "@/components/simple-forms";
import { GoalMonths, SurplusHelper } from "@/components/planner";
import { deleteGoalAction, updateGoalAmountAction } from "@/app/actions2";
import { dec, fmtMoney, ratio } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function GoalsPage() {
  const { supabase, user } = await getCtx();
  const { data } = await supabase.from("goals").select("id,name,is_emergency_fund,target_amount_thb,current_amount_thb,due_date").order("created_at");
  const goals = data ?? [];
  const ef = goals.filter((g) => g.is_emergency_fund);
  const efTarget = ef.reduce((s, g) => s.plus(dec(String(g.target_amount_thb))), dec(0));
  const efCur = ef.reduce((s, g) => s.plus(dec(String(g.current_amount_thb))), dec(0));
  return (
    <Shell title="เป้าหมายการออม" email={user.email}>
      {goals.map((g) => {
        const t = dec(String(g.target_amount_thb)), c = dec(String(g.current_amount_thb));
        const pct = ratio(c, t)?.times(100) ?? dec(0);
        return (
          <Card key={g.id}>
            <div className="flex justify-between"><h2 className="font-medium">{g.name}</h2>{g.is_emergency_fund && <Badge tone="gold">สำรองฉุกเฉิน</Badge>}</div>
            <div className="h-2 bg-navy-700 rounded mt-2"><div className="h-2 bg-gain rounded" style={{ width: `${Math.min(100, pct.toNumber())}%` }} /></div>
            <p className="num text-sm mt-1">{fmtMoney(c)} / {fmtMoney(t)} ฿ ({fmtMoney(pct)}%){g.due_date ? ` • ภายใน ${g.due_date}` : ""}</p>
            <GoalMonths target={t.toFixed()} current={c.toFixed()} />
            <div className="flex gap-3 items-end mt-2">
              <form action={updateGoalAmountAction} className="flex gap-2 items-end"><input type="hidden" name="id" value={g.id} /><div><label>อัปเดตยอดตอนนี้</label><input name="current" inputMode="decimal" className="w-32" defaultValue={c.toFixed()} /></div><button className="text-xs underline pb-2">บันทึก</button></form>
              <form action={deleteGoalAction}><input type="hidden" name="id" value={g.id} /><button className="text-xs underline text-loss pb-2">ลบ</button></form>
            </div>
          </Card>
        );
      })}
      {goals.length === 0 && <Card><p className="text-slate-400">ยังไม่มีเป้าหมาย</p></Card>}
      <GoalForm />
      <SurplusHelper emergencyTarget={efTarget.toFixed()} emergencyCurrent={efCur.toFixed()} />
    </Shell>
  );
}
