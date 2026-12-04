import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel, Notice } from "@/components/ui";
import { QuoteForm } from "@/components/quote-form";
import { buildPortfolioView } from "@/lib/ledger/view";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function PricesPage() {
  const { store, portfolioId, user } = await getCtx();
  const state = await store.load(portfolioId);
  const v = buildPortfolioView(state);
  const q = (kind: string, symbol: string) => state.manual_quotes.find((x) => x.kind === kind && x.symbol === symbol);
  const symbols = [...v.ledger.positions.keys()].map((id) => v.symbolById.get(id)!).sort();
  const fx = q("fx", "USDTHB");
  return (
    <Shell title="ราคา & อัตราแลกเปลี่ยน" email={user.email}>
      <Notice>เฟส 1 ยังไม่เชื่อมผู้ให้บริการข้อมูลตลาด (มาในเฟส 2) — กรอกราคาเองจากแอป Dime! ทุกตัวเลขจึงติดป้าย <b>กรอกเอง</b> พร้อมเวลา และเตือนเมื่อเก่ากว่า 3 วัน ไม่มีราคา = “ไม่มีข้อมูล” (ไม่แต่งตัวเลข)</Notice>
      <Card>
        <div className="flex justify-between mb-2"><h2 className="font-medium">USD/THB</h2><Badge tone="neutral">กรอกเอง</Badge></div>
        <QuoteForm kind="fx" symbol="USDTHB" current={fx?.value} />
        <div className="mt-1"><DataLabel>{fx ? `อัปเดต ${fmtDateTime(fx.as_of)}${v.fxStale ? " • ข้อมูลเก่า" : ""}` : "ไม่มีข้อมูล"}</DataLabel></div>
      </Card>
      {symbols.length === 0 && <Card><p className="text-slate-400">ยังไม่มีหุ้นที่ถืออยู่</p></Card>}
      {symbols.map((s) => {
        const x = q("price", s);
        return (
          <Card key={s}>
            <div className="flex justify-between mb-2"><h2 className="font-medium">{s} (USD)</h2><Badge tone="neutral">กรอกเอง</Badge></div>
            <QuoteForm kind="price" symbol={s} current={x?.value} />
            <div className="mt-1"><DataLabel>{x ? `อัปเดต ${fmtDateTime(x.as_of)}${v.staleQuotes.includes(s) ? " • ข้อมูลเก่า" : ""}` : "ไม่มีข้อมูล"}</DataLabel></div>
          </Card>
        );
      })}
    </Shell>
  );
}
