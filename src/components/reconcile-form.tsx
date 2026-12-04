"use client";
import { useActionState } from "react";
import { reconcileAction, type ReconState } from "@/app/actions";
import { Badge, Button, Card, Field, Notice } from "./ui";
import { dec, fmtMoney, fmtShares, fmtSigned } from "@/lib/money";

export function ReconcileForm({ systemShares, systemCash }: { systemShares: { symbol: string; qty: string }[]; systemCash: { THB: string; USD: string } }) {
  const [state, action, pending] = useActionState<ReconState, FormData>(reconcileAction, {});
  const mismatched = state.items?.some((i) => !i.matched);
  return (
    <div className="space-y-4">
      <Card>
        <form action={action} className="space-y-3">
          <Field label="จำนวนหุ้นที่เห็นในแอป Dime! (บรรทัดละตัว เช่น NVDA 0.123456)">
            <textarea name="shares" rows={4} defaultValue={systemShares.map((s) => `${s.symbol} `).join("\n")} className="font-mono" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="เงินสด THB ในแอป (เว้นว่าง = ไม่เทียบ)"><input name="cashThb" inputMode="decimal" /></Field>
            <Field label="เงินสด USD ในแอป"><input name="cashUsd" inputMode="decimal" /></Field>
          </div>
          <Button name="intent" value="check" disabled={pending}>เทียบกับในระบบ</Button>
          {mismatched && (
            <div className="space-y-2 pt-2 border-t border-navy-700">
              <Field label="เหตุผลในการปรับยอด (จำเป็น)"><input name="reason" placeholder="เช่น Dime! ปัดเศษ / ลืมบันทึกปันผล" /></Field>
              <Button name="intent" value="adjust" variant="danger" disabled={pending}>ปรับยอดในระบบให้ตรงกับแอป</Button>
              <p className="text-xs text-slate-500">การปรับยอดสร้างรายการ “ปรับยอด” พร้อมเหตุผล ไม่ลบหรือแก้ประวัติเดิม และกู้คืนได้จากหน้าประวัติ</p>
            </div>
          )}
        </form>
      </Card>
      {state.message && <Notice tone={state.ok ? (mismatched ? "warn" : "gain") : "loss"}>{state.message}{state.errors?.map((e, i) => <div key={i}>{e.message}</div>)}</Notice>}
      {state.items && (
        <Card>
          <table className="w-full text-sm">
            <thead><tr className="text-slate-400"><th className="text-left p-1">รายการ</th><th className="p-1 text-right">ในแอป</th><th className="p-1 text-right">ในระบบ</th><th className="p-1 text-right">ส่วนต่าง</th></tr></thead>
            <tbody>
              {state.items.map((i) => {
                const f = i.kind === "shares" ? fmtShares : fmtMoney;
                return (
                  <tr key={i.kind + i.key} className="border-t border-navy-700">
                    <td className="p-1">{i.kind === "shares" ? i.key : `เงินสด ${i.key}`}</td>
                    <td className="p-1 num">{f(dec(i.app))}</td><td className="p-1 num">{f(dec(i.system))}</td>
                    <td className="p-1 num">{i.matched ? <Badge tone="gain">ตรง</Badge> : <span className="text-amber-300">{fmtSigned(dec(i.diff), i.kind === "shares" ? 6 : 2)}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-slate-500">ในระบบตอนนี้: {systemShares.map((s) => `${s.symbol} ${fmtShares(dec(s.qty))}`).join(" • ") || "ไม่มีหุ้น"} • THB {fmtMoney(dec(systemCash.THB))} • USD {fmtMoney(dec(systemCash.USD))}</p>
    </div>
  );
}
