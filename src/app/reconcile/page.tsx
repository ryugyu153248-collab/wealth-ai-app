import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { ReconcileForm } from "@/components/reconcile-form";
import { buildPortfolioView } from "@/lib/ledger/view";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function ReconcilePage() {
  const { store, portfolioId, user, supabase } = await getCtx();
  const state = await store.load(portfolioId);
  const v = buildPortfolioView(state);
  const shares = [...v.ledger.positions.values()].map((p) => ({ symbol: v.symbolById.get(p.assetId) ?? p.assetId, qty: p.qty.toFixed() }));
  const { data: recs } = await supabase.from("reconciliations").select("id, as_of, adjusted, reason").eq("portfolio_id", portfolioId).order("created_at", { ascending: false }).limit(10);
  return (
    <Shell title="กระทบยอดกับ Dime!" email={user.email}>
      <p className="text-sm text-slate-400">ใส่ยอดที่เห็นในแอป Dime! แล้วเทียบกับยอดที่ระบบคำนวณจากรายการของคุณ ควรทำหลังนำเข้าข้อมูลทุกครั้ง</p>
      <ReconcileForm systemShares={shares} systemCash={{ THB: v.ledger.cash.THB.toFixed(), USD: v.ledger.cash.USD.toFixed() }} />
      {recs && recs.length > 0 && (
        <Card><h2 className="font-medium mb-2">ประวัติการกระทบยอด</h2>
          <ul className="text-sm space-y-1 text-slate-300">{recs.map((r) => <li key={r.id}>{fmtDateTime(r.as_of)} • {r.adjusted ? `ปรับยอด: ${r.reason}` : "ไม่ปรับยอด"}</li>)}</ul>
        </Card>
      )}
    </Shell>
  );
}
