import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Button, Card, Notice, Pnl } from "@/components/ui";
import { applyCostMethodAction } from "../actions";
import { setLlmImportAction } from "../actions2";
import { previewCostMethod } from "@/lib/service/ledgerService";
import { fmtDateTime } from "@/lib/format";
import { dec, fmtMoney } from "@/lib/money";
import type { CostMethod } from "@/lib/ledger/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ preview?: string; error?: string; changed?: string }> }) {
  const sp = await searchParams;
  const { store, portfolioId, user, supabase } = await getCtx();
  const state = await store.load(portfolioId);
  const current = state.portfolio.cost_method;
  const other: CostMethod = current === "WAC" ? "FIFO" : "WAC";
  const preview = sp.preview === other ? await previewCostMethod(store, portfolioId, other) : null;
  const { data: prof } = await supabase.from("profiles").select("settings").eq("id", user.id).maybeSingle();
  const llmOn = (prof?.settings as { llm_import?: boolean } | null)?.llm_import === true;
  const sym = new Map(state.assets.map((a) => [a.id, a.symbol]));
  const { data: hist } = await supabase.from("cost_method_changes").select("id, from_method, to_method, created_at, impact").eq("portfolio_id", portfolioId).order("created_at", { ascending: false }).limit(10);

  return (
    <Shell title="ตั้งค่า" email={user.email}>
      {sp.error && <Notice tone="loss">{sp.error}</Notice>}
      {sp.changed && <Notice tone="gain">เปลี่ยนวิธีคิดต้นทุนแล้ว และคำนวณ ledger ใหม่ทั้งหมด</Notice>}
      <Card>
        <h2 className="font-medium">AI อ่านภาพ screenshot (Dime!)</h2>
        <p className="text-xs text-slate-400 mt-1">ปิดเป็นค่าเริ่มต้น เมื่อเปิด ภาพที่คุณอัปโหลดจะถูกส่งไปยังผู้ให้บริการ LLM (Anthropic) เพื่อถอดข้อความ และมีค่าใช้จ่ายตามการใช้งานของ API key ที่ตั้งบนเซิร์ฟเวอร์ ทุกรายการต้องผ่านหน้าตรวจสอบก่อนบันทึกเสมอ รูปต้นฉบับเก็บใน storage ส่วนตัวของคุณ</p>
        <form action={setLlmImportAction} className="mt-2">
          <input type="hidden" name="on" value={String(!llmOn)} />
          <button className="inline-flex items-center rounded-lg px-4 min-h-10 text-sm bg-navy-700 hover:bg-navy-600">{llmOn ? "ปิดการใช้งาน (ตอนนี้: เปิด)" : "เปิดการใช้งาน (ตอนนี้: ปิด)"}</button>
        </form>
      </Card>
      <Card>
        <h2 className="font-medium">วิธีคิดต้นทุน</h2>
        <p className="mt-1">ปัจจุบัน: <Badge tone="gold">{current === "WAC" ? "WAC — ต้นทุนถัวเฉลี่ยถ่วงน้ำหนัก" : "FIFO — เข้าก่อนออกก่อน"}</Badge></p>
        <ul className="text-xs text-slate-400 mt-2 space-y-1 list-disc pl-5">
          <li><b>WAC</b>: ขายแล้วตัดต้นทุนตามราคาเฉลี่ยของทุกรอบซื้อ</li>
          <li><b>FIFO</b>: ขายแล้วตัด lot ที่ซื้อเก่าสุดก่อน (แบ่ง lot ได้เมื่อขายเศษหุ้น)</li>
          <li>ค่าธรรมเนียมซื้อรวมอยู่ในต้นทุนทั้งสองวิธี</li>
          <li>การเปลี่ยนวิธีไม่กระทบจำนวนหุ้นและเงินสด แต่กระทบต้นทุนคงเหลือและ realized P/L</li>
        </ul>
        {!preview && <a href={`/settings?preview=${other}`} className="inline-flex mt-3 items-center rounded-lg px-4 min-h-10 text-sm bg-navy-700 hover:bg-navy-600">ดูผลกระทบหากเปลี่ยนเป็น {other}</a>}
      </Card>

      {preview && (
        <Card>
          <h2 className="font-medium mb-2">ผลกระทบ {current} → {other} (ยังไม่บันทึก)</h2>
          {!preview.impact.invariantsOk && <Notice tone="loss">จำนวนหุ้น/เงินสดไม่เท่าเดิม — ระบบไม่อนุญาตให้เปลี่ยน: {preview.impact.invariantViolations.join(", ")}</Notice>}
          {preview.impact.after.errors.length > 0 && <Notice tone="loss">ledger ผิดกติกาหลังเปลี่ยน: {preview.impact.after.errors[0].message}</Notice>}
          <table className="w-full text-sm mt-2">
            <thead><tr className="text-slate-400"><th className="text-left p-1">หุ้น</th><th className="p-1 text-right">ต้นทุนคงเหลือ ก่อน → หลัง</th><th className="p-1 text-right">Realized ก่อน → หลัง</th></tr></thead>
            <tbody>
              {preview.impact.rows.map((r) => (
                <tr key={r.assetId} className="border-t border-navy-700">
                  <td className="p-1">{sym.get(r.assetId)}</td>
                  <td className="p-1 num">{fmtMoney(r.costBefore)} → {fmtMoney(r.costAfter)}</td>
                  <td className="p-1 num">{fmtMoney(r.realizedBefore)} → {fmtMoney(r.realizedAfter)}</td>
                </tr>
              ))}
              <tr className="border-t border-navy-600 font-medium"><td className="p-1">รวม</td>
                <td className="p-1 num">{fmtMoney(preview.impact.totalCostBefore)} → {fmtMoney(preview.impact.totalCostAfter)}</td>
                <td className="p-1 num">{fmtMoney(preview.impact.totalRealizedBefore)} → {fmtMoney(preview.impact.totalRealizedAfter)}</td></tr>
            </tbody>
          </table>
          <p className="text-sm mt-2">ส่วนต่าง realized: <Pnl v={preview.impact.totalRealizedAfter.minus(preview.impact.totalRealizedBefore)} /></p>
          <p className="text-xs text-slate-500 mt-1">จำนวนหุ้นรายตัวและเงินสด THB/USD เท่าเดิม ✓ (ตรวจโดยระบบแล้ว)</p>
          <div className="flex gap-2 mt-3">
            <form action={applyCostMethodAction}><input type="hidden" name="method" value={other} />
              <Button disabled={!preview.impact.invariantsOk || preview.impact.after.errors.length > 0}>ยืนยันเปลี่ยนเป็น {other}</Button></form>
            <a href="/settings" className="inline-flex items-center rounded-lg px-4 min-h-10 text-sm bg-navy-700 hover:bg-navy-600">ยกเลิก</a>
          </div>
        </Card>
      )}

      {hist && hist.length > 0 && (
        <Card>
          <h2 className="font-medium mb-2">ประวัติการเปลี่ยนวิธี</h2>
          <ul className="text-sm space-y-1 text-slate-300">
            {hist.map((h) => <li key={h.id}>{fmtDateTime(h.created_at)} • {h.from_method} → {h.to_method}{h.impact?.total_realized_before !== undefined ? ` • realized ${fmtMoney(dec(h.impact.total_realized_before))} → ${fmtMoney(dec(h.impact.total_realized_after))}` : ""}</li>)}
          </ul>
        </Card>
      )}
    </Shell>
  );
}
