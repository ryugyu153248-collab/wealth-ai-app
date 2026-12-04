import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { TxForm } from "@/components/tx-form";
import { CorpActionForm } from "@/components/corp-form";
import { deleteTransactionAction, restoreTransactionAction } from "../actions";
import { buildPortfolioView } from "@/lib/ledger/view";
import { fmtDateTime, TYPE_LABEL } from "@/lib/format";
import { dec, fmtFx, fmtMoney, fmtShares } from "@/lib/money";
import type { DbTxRow } from "@/lib/service/store";

export const dynamic = "force-dynamic";

function summary(t: DbTxRow) {
  const parts: string[] = [];
  if (t.quantity) parts.push(`${fmtShares(dec(t.quantity))} หุ้น`);
  if (t.price) parts.push(`@ ${fmtMoney(dec(t.price))} $`);
  if (t.fx_rate) parts.push(`FX ${fmtFx(dec(t.fx_rate))}`);
  if (t.amount) parts.push(`${fmtMoney(dec(t.amount))} ${t.currency ?? ""}`);
  if (t.counter_amount) parts.push(`→ ${fmtMoney(dec(t.counter_amount))} ${t.counter_currency}`);
  if (t.fee && !dec(t.fee).isZero()) parts.push(`ค่าธรรมเนียม ${fmtMoney(dec(t.fee))} $`);
  return parts.join(" • ");
}

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ error?: string; show?: string }> }) {
  const sp = await searchParams;
  const { store, portfolioId, user } = await getCtx();
  const state = await store.load(portfolioId);
  const view = buildPortfolioView(state);
  const sym = new Map(state.assets.map((a) => [a.id, a.symbol]));
  const symbols = state.assets.map((a) => a.symbol);
  const fx = state.manual_quotes.find((q) => q.kind === "fx" && q.symbol === "USDTHB")?.value;
  const errByTx = new Map(view.issues.map((e) => [e.txId, e.message]));
  const variance = new Map(view.ledger.fxVariances.map((f) => [f.txId, f]));
  const showDeleted = sp.show === "all";
  const rows = [...state.transactions].filter((t) => showDeleted || !t.deleted_at).reverse();

  return (
    <Shell title="รายการธุรกรรม" email={user.email}>
      {sp.error && <Notice tone="loss">{sp.error}</Notice>}
      <Card>
        <h2 className="font-medium mb-3">เพิ่มรายการ</h2>
        <TxForm symbols={symbols} defaultFx={fx ? dec(fx).toFixed() : undefined} />
      </Card>

      <div className="flex items-center justify-between">
        <h2 className="font-medium">ทั้งหมด {rows.length} รายการ</h2>
        <a className="text-xs underline text-slate-400" href={showDeleted ? "/transactions" : "/transactions?show=all"}>{showDeleted ? "ซ่อนรายการที่ลบ" : "แสดงรายการที่ลบ"}</a>
      </div>
      <div className="space-y-2">
        {rows.length === 0 && <Card><p className="text-slate-400">ยังไม่มีรายการ</p></Card>}
        {rows.map((t) => {
          const vr = variance.get(t.id);
          return (
            <Card key={t.id} className={t.deleted_at ? "opacity-50" : ""}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge tone={t.type === "buy" ? "gain" : t.type === "sell" ? "loss" : t.type === "dividend" ? "gold" : "neutral"}>{TYPE_LABEL[t.type]}</Badge>
                  <span className="font-medium">{t.asset_id ? sym.get(t.asset_id) : ""}</span>
                  {t.deleted_at && <Badge tone="warn">ลบแล้ว</Badge>}
                </div>
                <span className="text-xs text-slate-500 shrink-0">{fmtDateTime(t.executed_at)}</span>
              </div>
              <p className="text-sm text-slate-300 mt-1 num !text-left">{summary(t)}</p>
              {t.note && <p className="text-xs text-slate-500 mt-1">{t.note}</p>}
              {errByTx.has(t.id) && <p className="text-xs text-loss mt-1">⚠ {errByTx.get(t.id)}</p>}
              {vr && vr.diffThb.abs().gte("0.01") && <p className="text-xs text-amber-300 mt-1">ยอดบาทจริงต่างจากที่คำนวณ {fmtMoney(vr.diffThb)} ฿ (คำนวณ {fmtMoney(vr.calculatedThb)} / จริง {fmtMoney(vr.actualThb)})</p>}
              <div className="flex gap-2 mt-3">
                {t.deleted_at ? (
                  <form action={restoreTransactionAction}><input type="hidden" name="id" value={t.id} /><Button variant="ghost" className="!min-h-8 !py-1">กู้คืน</Button></form>
                ) : (
                  <>
                    <details className="flex-1">
                      <summary className="cursor-pointer text-sm text-gold">แก้ไข</summary>
                      <div className="mt-3"><TxForm symbols={symbols} initial={t} symbolOf={t.asset_id ? sym.get(t.asset_id) : undefined} /></div>
                    </details>
                    <form action={deleteTransactionAction}><input type="hidden" name="id" value={t.id} /><Button variant="danger" className="!min-h-8 !py-1">ลบ</Button></form>
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card>
        <h2 className="font-medium mb-3">Corporate Action (Split / Reverse Split / เปลี่ยน Symbol)</h2>
        <CorpActionForm symbols={symbols} />
        {state.corporate_actions.length > 0 && (
          <ul className="mt-4 text-sm text-slate-300 space-y-1">
            {state.corporate_actions.filter((c) => !c.deleted_at).map((c) => (
              <li key={c.id}>{fmtDateTime(c.effective_at)} • {c.action_type} • {sym.get(c.asset_id)}{c.new_asset_id ? ` → ${sym.get(c.new_asset_id)}` : ` ${c.ratio_new}:${c.ratio_old}`}</li>
            ))}
          </ul>
        )}
      </Card>
    </Shell>
  );
}
