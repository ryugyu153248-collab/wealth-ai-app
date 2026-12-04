"use client";
import { useActionState } from "react";
import { addWatchAction, createGoalAction, createPlanAction, type Res } from "@/app/actions2";
import { Button, Card } from "./ui";

function Msg({ s }: { s: Res | null }) {
  return s?.message ? <p className={`text-xs ${s.ok ? "text-gain" : "text-loss"}`}>{s.message}</p> : null;
}

export function PlanForm() {
  const [s, a, p] = useActionState<Res | null, FormData>(createPlanAction, null);
  return (
    <Card>
      <h2 className="font-medium mb-2">เพิ่มแผน DCA</h2>
      <form action={a} className="grid grid-cols-2 gap-2">
        <div><label>ชื่อแผน</label><input name="name" required placeholder="NVDA รายเดือน" /></div>
        <div><label>หุ้น (Symbol)</label><input name="symbol" required placeholder="NVDA" /></div>
        <div><label>จำนวนเงินต่อรอบ (฿)</label><input name="amount" inputMode="decimal" required defaultValue="500" /></div>
        <div><label>ความถี่</label><select name="frequency" defaultValue="monthly"><option value="weekly">รายสัปดาห์</option><option value="biweekly">ทุก 2 สัปดาห์</option><option value="monthly">รายเดือน</option></select></div>
        <div><label>เริ่มวันที่</label><input type="date" name="start" required /></div>
        <div><label>วันที่ในเดือน (รายเดือน)</label><input name="day" inputMode="numeric" placeholder="เช่น 5" /></div>
        <div className="col-span-2 flex items-center gap-3"><Button disabled={p}>บันทึกแผน</Button><Msg s={s} /></div>
      </form>
    </Card>
  );
}

export function GoalForm() {
  const [s, a, p] = useActionState<Res | null, FormData>(createGoalAction, null);
  return (
    <Card>
      <h2 className="font-medium mb-2">เพิ่มเป้าหมาย</h2>
      <form action={a} className="grid grid-cols-2 gap-2">
        <div className="col-span-2"><label>ชื่อเป้าหมาย</label><input name="name" required placeholder="เงินสำรองฉุกเฉิน 6 เดือน" /></div>
        <div><label>ยอดเป้าหมาย (฿)</label><input name="target" inputMode="decimal" required /></div>
        <div><label>ยอดตอนนี้ (฿)</label><input name="current" inputMode="decimal" defaultValue="0" /></div>
        <div><label>กำหนดภายใน (ไม่บังคับ)</label><input type="date" name="due" /></div>
        <label className="flex items-center gap-2 text-sm self-end pb-2"><input type="checkbox" name="emergency" className="w-auto" /> เป็นเงินสำรองฉุกเฉิน</label>
        <div className="col-span-2 flex items-center gap-3"><Button disabled={p}>บันทึก</Button><Msg s={s} /></div>
      </form>
    </Card>
  );
}

export function WatchForm() {
  const [s, a, p] = useActionState<Res | null, FormData>(addWatchAction, null);
  return (
    <Card>
      <form action={a} className="grid grid-cols-3 gap-2 items-end">
        <div><label>Symbol</label><input name="symbol" required placeholder="AAPL" /></div>
        <div><label>ราคาเป้าหมาย ($)</label><input name="target" inputMode="decimal" /></div>
        <div><label>แจ้งเมื่อราคา</label><select name="dir"><option value="above">≥ เป้า</option><option value="below">≤ เป้า</option></select></div>
        <div className="col-span-3 flex items-center gap-3"><Button disabled={p}>เพิ่มใน Watchlist</Button><Msg s={s} /></div>
      </form>
    </Card>
  );
}
