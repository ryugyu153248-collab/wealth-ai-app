import Link from "next/link";
import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Card, DataLabel, Money, Notice, Pnl } from "@/components/ui";
import { StockVsFxChart } from "@/components/fx-chart";
import { buildPortfolioView } from "@/lib/ledger/view";
import { fmtFx, fmtMoney, fmtShares, ratio, ZERO } from "@/lib/money";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { store, portfolioId, user } = await getCtx();
  const state = await store.load(portfolioId);
  const v = buildPortfolioView(state);
  const s = v.summary;
  const held = v.vals.filter((x) => x.qty.gt(0));
  const sym = (id: string) => v.symbolById.get(id) ?? id;
  const chart = held.filter((x) => x.stockEffectThb && x.fxEffectThb).map((x) => ({
    name: sym(x.assetId), stock: x.stockEffectThb!.toNumber(), fx: x.fxEffectThb!.toNumber(), fee: x.feeEffectThb.toNumber(),
  }));
  const totalHeld = held.reduce((a, x) => a.plus(x.valueThb ?? ZERO), ZERO);

  return (
    <Shell title="พอร์ตของฉัน" email={user.email}>
      {v.issues.length > 0 && <Notice tone="loss">พบรายการที่ผิดกติกา {v.issues.length} รายการ (เช่น จำนวนหุ้นติดลบ) — ตัวเลขอาจไม่ครบ ตรวจที่หน้า <Link className="underline" href="/transactions">รายการ</Link></Notice>}
      {(v.staleQuotes.length > 0 || v.fxStale) && <Notice>ข้อมูลเก่ากว่า 3 วัน: {[...v.staleQuotes, ...(v.fxStale ? ["USDTHB"] : [])].join(", ")} — ตัวเลขมูลค่าอาจไม่ตรงปัจจุบัน อัปเดตที่ <Link className="underline" href="/prices">ราคา</Link></Notice>}

      <Card>
        <div className="flex items-start justify-between">
          <div>
            <p className="text-sm text-slate-400">มูลค่าพอร์ตรวม (รวมเงินสด)</p>
            <p className="text-3xl font-semibold mt-1"><Money v={s.totalWithCashThb} /></p>
            {s.totalWithCashThb === null && (
              <p className="text-xs text-slate-500 mt-1">
                ไม่มีข้อมูลราคา{s.missingQuotes.length ? ` ของ ${s.missingQuotes.map(sym).join(", ")}` : ""}{!v.fx ? " / อัตราแลกเปลี่ยน" : ""} — <Link className="underline" href="/prices">กรอกราคา</Link> (ระบบไม่แต่งตัวเลขแทน)
              </p>
            )}
          </div>
          <Badge tone="gold">{state.portfolio.cost_method}</Badge>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4 text-sm">
          <div><p className="text-slate-400">กำไร/ขาดทุนที่ยังไม่รับรู้</p><Pnl v={s.unrealizedThb} pct={s.unrealizedPct} /></div>
          <div><p className="text-slate-400">กำไร/ขาดทุนที่รับรู้แล้ว</p><Pnl v={s.realizedThb} /></div>
          <div><p className="text-slate-400">ต้นทุนรวม (หุ้นที่ถือ)</p><Money v={s.costThb} /></div>
          <div><p className="text-slate-400">ปันผลสะสม (หลังภาษี)</p><Pnl v={s.dividendsNetThb} /></div>
        </div>
        <div className="mt-3 pt-3 border-t border-navy-700 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>เงินสด THB: <Money v={s.cashThb} /></span>
          <span>เงินสด USD: <span className="num">{fmtMoney(s.cashUsd)} $</span></span>
        </div>
        <div className="mt-2"><DataLabel>
          ราคา: กรอกเอง ({state.manual_quotes.filter((q) => q.kind === "price").length} ตัว) • FX: {v.fx ? `${fmtFx(v.fx.rate)} ฿/$ ${v.fx.source} ${fmtDateTime(v.fx.asOf)}` : "ไม่มีข้อมูล"} • ผลย้อนหลังจากรายการที่บันทึก ไม่ใช่การคาดการณ์
        </DataLabel></div>
      </Card>

      <Card>
        <p className="text-sm text-slate-400">รอบ DCA ถัดไป</p>
        <p className="mt-1 text-slate-300">ยังไม่มีแผน DCA — ฟีเจอร์แผน DCA/แจ้งเตือนรอบซื้ออยู่ในเฟส 2</p>
      </Card>

      {chart.length > 0 && (
        <Card>
          <p className="text-sm text-slate-400 mb-1">กำไร/ขาดทุนที่ยังไม่รับรู้: ผลจากราคาหุ้น vs ผลจากค่าเงิน</p>
          <StockVsFxChart data={chart} />
          {s.stockEffectThb && s.fxEffectThb && (
            <p className="text-xs text-slate-400 mt-2">รวมทั้งพอร์ต: หุ้น <Pnl v={s.stockEffectThb} /> • ค่าเงิน <Pnl v={s.fxEffectThb} /> • ค่าธรรมเนียม <Pnl v={s.feesThb.neg()} /></p>
          )}
        </Card>
      )}

      <section className="space-y-3">
        {held.length === 0 && <Card><p className="text-slate-400">ยังไม่มีหุ้นที่ถืออยู่ — เริ่มที่ <Link className="underline text-gold" href="/transactions">บันทึกรายการ</Link> หรือ <Link className="underline text-gold" href="/import">นำเข้าไฟล์</Link></p></Card>}
        {held.map((x) => (
          <Card key={x.assetId}>
            <div className="flex justify-between items-baseline">
              <h2 className="text-lg font-semibold">{sym(x.assetId)}</h2>
              <span className="num text-sm text-slate-400">{fmtShares(x.qty)} หุ้น{x.valueThb && totalHeld.gt(0) ? ` • ${fmtMoney(ratio(x.valueThb, totalHeld)!.mul(100))}%` : ""}</span>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 text-sm">
              <dt className="text-slate-400">ต้นทุนเฉลี่ย</dt><dd className="num">{fmtMoney(x.avgCostThb)} ฿ / {fmtMoney(x.avgCostUsd)} $</dd>
              <dt className="text-slate-400">ต้นทุนรวม</dt><dd><Money v={x.costThb} /></dd>
              <dt className="text-slate-400">มูลค่าปัจจุบัน</dt><dd>{x.valueThb ? <span className="num">{fmtMoney(x.valueThb)} ฿ / {fmtMoney(x.valueUsd!)} $</span> : <span className="text-slate-500">ไม่มีข้อมูล</span>}</dd>
              <dt className="text-slate-400">Unrealized</dt><dd><Pnl v={x.unrealizedThb} pct={x.unrealizedPct} /></dd>
              <dt className="text-slate-400 pl-3">· จากราคาหุ้น</dt><dd><Pnl v={x.stockEffectThb} /></dd>
              <dt className="text-slate-400 pl-3">· จากค่าเงิน</dt><dd><Pnl v={x.fxEffectThb} /></dd>
              <dt className="text-slate-400 pl-3">· ค่าธรรมเนียม</dt><dd><Pnl v={x.feeEffectThb} /></dd>
              <dt className="text-slate-400">Realized</dt><dd><Pnl v={x.realizedThb} pct={x.realizedPct} /></dd>
            </dl>
            {x.splitCheckDiffThb && x.splitCheckDiffThb.abs().gt("0.005") && <p className="text-xs text-amber-300 mt-2">ส่วนต่างการแยกกำไรหุ้น/ค่าเงิน: {fmtMoney(x.splitCheckDiffThb)} ฿</p>}
            <div className="mt-2"><DataLabel>{x.quote ? `ราคา ${fmtMoney(x.quote.price)} $ • ${x.quote.source} • ${fmtDateTime(x.quote.asOf)}` : "ไม่มีราคา"}</DataLabel></div>
          </Card>
        ))}
      </section>

      {v.ledger.fxVariances.some((f) => f.diffThb.abs().gte(1)) && <Notice>มีรายการที่ยอดบาทจริงต่างจากที่คำนวณ ≥ 1 บาท ดูที่หน้ารายการ</Notice>}
    </Shell>
  );
}
