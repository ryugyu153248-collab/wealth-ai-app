"use client";
import { useActionState, useEffect } from "react";
import { extractScreenshotAction, type ShotState } from "@/app/actions2";
import { Button, Card, Notice } from "./ui";

const FIELDS = ["datetime", "type", "symbol", "quantity", "price_usd", "fx_rate", "fee_usd", "amount"] as const;

export function ScreenshotExtractor({ enabled, onCsv }: { enabled: boolean; onCsv: (csv: string) => void }) {
  const [s, action, pending] = useActionState<ShotState, FormData>(extractScreenshotAction, {});
  useEffect(() => { if (s.csv) onCsv(s.csv); }, [s.csv, onCsv]);
  return (
    <Card>
      <h2 className="font-medium mb-2">อ่านจาก screenshot (AI)</h2>
      {!enabled ? <p className="text-sm text-slate-400">ปิดอยู่ — เปิดได้ที่หน้า <a className="underline text-gold" href="/settings">ตั้งค่า</a> (ภาพจะถูกส่งไปยังผู้ให้บริการ LLM)</p> : (
        <form action={action} className="space-y-2">
          <input type="file" name="image" accept="image/png,image/jpeg,image/webp" required />
          <Button disabled={pending}>{pending ? "กำลังอ่านภาพ…" : "อ่านรายการจากรูป"}</Button>
        </form>
      )}
      {s.message && <div className="mt-2"><Notice tone={s.ok ? "gain" : "loss"}>{s.message}</Notice></div>}
      {s.rows && (
        <div className="overflow-x-auto mt-3 -mx-2">
          <table className="text-xs w-full"><thead><tr className="text-slate-400">{FIELDS.map((f) => <th key={f} className="px-2 text-left">{f}</th>)}</tr></thead>
            <tbody>{s.rows.map((r, i) => (
              <tr key={i} className="border-t border-navy-700">{FIELDS.map((f) => {
                const missing = r.missingRequired.includes(f), low = r.lowConfidence.includes(f);
                return <td key={f} className={`px-2 py-1 num ${missing ? "bg-loss/20" : low ? "bg-amber-500/20" : ""}`}>{r.values[f] ?? (missing ? "ขาด" : "")}</td>;
              })}</tr>
            ))}</tbody></table>
          <p className="text-[11px] text-slate-500 mt-1 px-2"><span className="bg-amber-500/20 px-1">เหลือง</span> = AI ไม่มั่นใจ • <span className="bg-loss/20 px-1">แดง</span> = ช่องจำเป็นที่ขาด (อย่าเดา — เติมจากแอป Dime! เอง) • ตัวเลขทุกตัวถอดจากภาพ ไม่ได้คำนวณ</p>
        </div>
      )}
    </Card>
  );
}
