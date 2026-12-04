"use client";
import { useActionState, useMemo, useState } from "react";
import { allocateSurplus, monthsToTarget, monthlyRate, rebalanceBuyOnly, SIMULATION_DISCLAIMER, whatIf } from "@/lib/planning/dca";
import { dec, fmtMoney } from "@/lib/money";
import { saveTargetsAction, type Res } from "@/app/actions2";
import { Button, Card, Notice } from "./ui";

const safe = <T,>(fn: () => T): T | null => { try { return fn(); } catch { return null; } };

export function WhatIfCalc() {
  const [monthly, setMonthly] = useState("500");
  const [years, setYears] = useState("10");
  const [initial, setInitial] = useState("0");
  const [rets, setRets] = useState({ pess: "3", base: "8", opt: "12" });
  const res = useMemo(() => safe(() => whatIf({ monthly, years: Number(years), initial: initial || "0", scenarios: [
    { name: "ระมัดระวัง", annualReturn: dec(rets.pess).div(100) }, { name: "กลาง", annualReturn: dec(rets.base).div(100) }, { name: "ดี", annualReturn: dec(rets.opt).div(100) }] })), [monthly, years, initial, rets]);
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">เครื่องคิดเลข DCA / What-if</h2>
      <div className="grid grid-cols-3 gap-2">
        <div><label>ลงเดือนละ (฿)</label><input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
        <div><label>กี่ปี</label><input inputMode="decimal" value={years} onChange={(e) => setYears(e.target.value)} /></div>
        <div><label>เงินก้อนแรก (฿)</label><input inputMode="decimal" value={initial} onChange={(e) => setInitial(e.target.value)} /></div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div><label>ผลตอบแทน/ปี ระมัดระวัง (%)</label><input inputMode="decimal" value={rets.pess} onChange={(e) => setRets({ ...rets, pess: e.target.value })} /></div>
        <div><label>กลาง (%)</label><input inputMode="decimal" value={rets.base} onChange={(e) => setRets({ ...rets, base: e.target.value })} /></div>
        <div><label>ดี (%)</label><input inputMode="decimal" value={rets.opt} onChange={(e) => setRets({ ...rets, opt: e.target.value })} /></div>
      </div>
      {!res ? <p className="text-sm text-loss">กรอกตัวเลขให้ถูกต้อง</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-slate-400 text-right"><th className="text-left">กรณี</th><th>เงินที่ลง</th><th>มูลค่าสุดท้าย</th><th>ส่วนเพิ่ม</th></tr></thead>
          <tbody>{res.map((r) => (
            <tr key={r.name} className="text-right num"><td className="text-left">{r.name} ({r.annualReturn.times(100).toFixed(1)}%)</td><td>{fmtMoney(r.contributed)}</td><td>{fmtMoney(r.finalValue)}</td><td className={r.gain.gte(0) ? "text-gain" : "text-loss"}>{fmtMoney(r.gain)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <Notice>จำลองสถานการณ์ — ตัวเลขผลตอบแทนข้างบนเป็น “สมมติฐานตัวอย่าง” ที่คุณแก้ได้ ไม่ใช่ข้อมูลจริงหรือค่าที่คาดว่าจะได้ ไม่รวมค่าธรรมเนียม ภาษี และความผันผวนของค่าเงิน. {SIMULATION_DISCLAIMER}</Notice>
    </Card>
  );
}

export function SurplusHelper({ emergencyTarget, emergencyCurrent }: { emergencyTarget: string; emergencyCurrent: string }) {
  const [income, setIncome] = useState("");
  const [exp, setExp] = useState("");
  const r = useMemo(() => (income && exp ? safe(() => allocateSurplus({ income, expenses: exp, emergencyTarget, emergencyCurrent })) : null), [income, exp, emergencyTarget, emergencyCurrent]);
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">แบ่งเงินรายเดือน: สำรองฉุกเฉินก่อน แล้วค่อยลงทุน</h2>
      <div className="grid grid-cols-2 gap-2">
        <div><label>รายรับต่อเดือน (฿)</label><input inputMode="decimal" value={income} onChange={(e) => setIncome(e.target.value)} /></div>
        <div><label>รายจ่ายต่อเดือน (฿)</label><input inputMode="decimal" value={exp} onChange={(e) => setExp(e.target.value)} /></div>
      </div>
      {r && (r.deficit ? <Notice tone="loss">รายจ่ายมากกว่ารายรับ {fmtMoney(r.surplus.abs())} ฿ — ยังไม่ควรลงทุนเพิ่ม</Notice> : (
        <ul className="text-sm space-y-1 num">
          <li>เงินเหลือ: {fmtMoney(r.surplus)} ฿</li>
          <li>เข้าเงินสำรองฉุกเฉิน: <b className="text-gold">{fmtMoney(r.toEmergency)} ฿</b> (ขาดอีก {fmtMoney(r.emergencyGap)} ฿)</li>
          <li>ใช้ลงทุนได้: <b className="text-gain">{fmtMoney(r.toInvest)} ฿</b></li>
        </ul>
      ))}
      <p className="text-xs text-slate-500">เงินสำรองฉุกเฉินไม่ถูกนำไปลงทุน เป้าหมายสำรองดึงจากเป้าหมายที่ติ๊ก “เงินสำรองฉุกเฉิน” (ถ้ามี)</p>
    </Card>
  );
}

export function GoalMonths({ target, current }: { target: string; current: string }) {
  const [monthly, setMonthly] = useState("");
  const [ret, setRet] = useState("0");
  const n = useMemo(() => (monthly ? safe(() => monthsToTarget({ target, current, monthly, mRate: monthlyRate(dec(ret || "0").div(100)) })) : undefined), [monthly, ret, target, current]);
  return (
    <div className="flex items-end gap-2 mt-2 text-sm">
      <div><label>ออมเดือนละ</label><input className="w-28" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></div>
      <div><label>ผลตอบแทน/ปี (%) สมมติ</label><input className="w-20" inputMode="decimal" value={ret} onChange={(e) => setRet(e.target.value)} /></div>
      <div className="num pb-2">{n === undefined ? "" : n === null ? "ไม่ถึงเป้าด้วยเงื่อนไขนี้" : n === 0 ? "ถึงเป้าแล้ว" : `≈ ${n} เดือน (${(n / 12).toFixed(1)} ปี)`}</div>
    </div>
  );
}

export interface Bucket { assetId: string; symbol: string; valueThb: string; targetPct: string }
export function RebalanceHelper({ buckets }: { buckets: Bucket[] }) {
  const [state, action, pending] = useActionState<Res | null, FormData>(saveTargetsAction, null);
  const [cash, setCash] = useState("");
  const [targets, setTargets] = useState<Record<string, string>>(Object.fromEntries(buckets.map((b) => [b.assetId, b.targetPct])));
  const plan = useMemo(() => {
    if (!cash || buckets.some((b) => !targets[b.assetId])) return null;
    return safe(() => rebalanceBuyOnly({ buckets: buckets.map((b) => ({ key: b.symbol, valueThb: b.valueThb, targetPct: targets[b.assetId] })), cashThb: cash }));
  }, [cash, targets, buckets]);
  if (buckets.length === 0) return null;
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">Rebalance (ซื้อเพิ่มอย่างเดียว ไม่ขาย)</h2>
      <form action={action} className="space-y-2">
        {buckets.map((b) => (
          <div key={b.assetId} className="flex items-center gap-3 text-sm">
            <span className="w-20">{b.symbol}</span><span className="num flex-1 text-slate-400">{fmtMoney(dec(b.valueThb))} ฿</span>
            <input name={`t:${b.assetId}`} className="w-20" inputMode="decimal" placeholder="เป้า %" value={targets[b.assetId] ?? ""} onChange={(e) => setTargets({ ...targets, [b.assetId]: e.target.value })} />
          </div>
        ))}
        <Button disabled={pending} variant="ghost">บันทึกสัดส่วนเป้าหมาย</Button>
        {state?.message && <p className={`text-xs ${state.ok ? "text-gain" : "text-loss"}`}>{state.message}</p>}
      </form>
      <div><label>เงินใหม่ที่จะลงทุน (฿)</label><input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} /></div>
      {plan && (
        <ul className="text-sm num space-y-1">
          {plan.buys.map((b) => <li key={b.key}>{b.key}: ซื้อ <b className="text-gold">{fmtMoney(b.buyThb)} ฿</b> (เป้ามูลค่า {fmtMoney(b.targetValue)} ฿)</li>)}
          {plan.unallocatedCash.gt("0.005") && <li className="text-slate-400">เหลือไม่ได้จัดสรร {fmtMoney(plan.unallocatedCash)} ฿ (ทุกกลุ่มถึงเป้าแล้ว)</li>}
        </ul>
      )}
      <p className="text-xs text-slate-500">มูลค่าปัจจุบันมาจากราคาที่มีในระบบ (กรอกเอง/แคช); ตัวช่วยนี้เป็นตัวเลขประกอบการตัดสินใจ ไม่ใช่คำแนะนำ</p>
    </Card>
  );
}
