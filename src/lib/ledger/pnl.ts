/**
 * มูลค่าปัจจุบัน + P/L + การแยกกำไรจาก "ราคาหุ้น" และ "ค่าเงิน"
 *
 *   ผลจากราคาหุ้น = Σ qty·(Pnow − Pbuy)·FXbuy   = Pnow·qtyFx − principalThb
 *   ผลจากค่าเงิน  = Σ qty·Pnow·(FXnow − FXbuy)  = Pnow·(qty·FXnow − qtyFx)
 *   สุทธิ         = หุ้น + ค่าเงิน − ค่าธรรมเนียม  (ต้องเท่ากับ มูลค่าบาทปัจจุบัน − ต้นทุนบาท)
 */
import { Dec, ZERO, ratio } from "../money";
import type { LedgerResult, Position } from "./types";

export interface PriceQuote {
  price: Dec;            // USD
  asOf: string;          // ISO
  source: string;        // เช่น "manual" | "finnhub"
  dataClass: "manual" | "realtime" | "delayed" | "end_of_day";
}
export interface FxQuote { rate: Dec; asOf: string; source: string; dataClass: PriceQuote["dataClass"] }

export interface PositionValuation {
  assetId: string;
  qty: Dec;
  costThb: Dec;
  avgCostUsd: Dec;                 // (principal + fee) / qty
  avgCostThb: Dec;
  quote: PriceQuote | null;
  valueUsd: Dec | null;
  valueThb: Dec | null;
  unrealizedThb: Dec | null;
  unrealizedPct: Dec | null;
  stockEffectThb: Dec | null;
  fxEffectThb: Dec | null;
  feeEffectThb: Dec;               // ค่าธรรมเนียม (ลบ)
  /** unrealized − (หุ้น + ค่าเงิน − ค่าธรรมเนียม) ควรเป็น 0; ถ้าไม่ใช่ UI ต้องแสดงส่วนต่าง */
  splitCheckDiffThb: Dec | null;
  realizedThb: Dec;
  realizedPct: Dec | null;
  realizedStockThb: Dec;
  realizedFxThb: Dec;
  realizedFeeThb: Dec;
}

export function splitEffects(pos: Position, pNow: Dec, fxNow: Dec) {
  const stock = pNow.mul(pos.qtyFx).minus(pos.principalThb);
  const fx = pNow.mul(pos.qty.mul(fxNow).minus(pos.qtyFx));
  const fee = pos.feeThb.neg();
  return { stock, fx, fee, net: stock.plus(fx).plus(fee) };
}

export function valuePosition(
  ledger: LedgerResult, pos: Position, quote: PriceQuote | null, fxNow: FxQuote | null,
): PositionValuation {
  const sells = ledger.sells.filter((s) => s.assetId === pos.assetId || s.allocations.some((a) => pos.lots.some((l) => l.id === a.lotId)));
  return buildValuation(ledger, pos.assetId, pos, quote, fxNow, sells);
}

function buildValuation(
  ledger: LedgerResult, assetId: string, pos: Position | null, quote: PriceQuote | null, fxNow: FxQuote | null,
  sells: LedgerResult["sells"],
): PositionValuation {
  const qty = pos?.qty ?? ZERO;
  const costThb = pos?.costThb ?? ZERO;
  const realizedThb = sells.reduce((s, x) => s.plus(x.realizedThb), ZERO);
  const realizedCost = sells.reduce((s, x) => s.plus(x.costThb), ZERO);
  const v: PositionValuation = {
    assetId, qty, costThb,
    avgCostUsd: pos && !qty.isZero() ? pos.costUsd.div(qty) : ZERO,
    avgCostThb: pos && !qty.isZero() ? costThb.div(qty) : ZERO,
    quote, valueUsd: null, valueThb: null, unrealizedThb: null, unrealizedPct: null,
    stockEffectThb: null, fxEffectThb: null, feeEffectThb: pos ? pos.feeThb.neg() : ZERO, splitCheckDiffThb: null,
    realizedThb, realizedPct: ratio(realizedThb, realizedCost),
    realizedStockThb: sells.reduce((s, x) => s.plus(x.stockThb), ZERO),
    realizedFxThb: sells.reduce((s, x) => s.plus(x.fxThb), ZERO),
    realizedFeeThb: sells.reduce((s, x) => s.plus(x.feeThb), ZERO).neg(),
  };
  if (pos && quote && fxNow) {
    v.valueUsd = qty.mul(quote.price);
    v.valueThb = v.valueUsd.mul(fxNow.rate);
    v.unrealizedThb = v.valueThb.minus(costThb);
    v.unrealizedPct = ratio(v.unrealizedThb, costThb);
    const e = splitEffects(pos, quote.price, fxNow.rate);
    v.stockEffectThb = e.stock;
    v.fxEffectThb = e.fx;
    v.splitCheckDiffThb = v.unrealizedThb.minus(e.net);
  }
  return v;
}

/** มูลค่าทุกสินทรัพย์ (รวมที่ขายหมดแล้วแต่มี realized P/L) */
export function valueAll(
  ledger: LedgerResult, quotes: Map<string, PriceQuote>, fxNow: FxQuote | null,
): PositionValuation[] {
  const ids = new Set<string>([...ledger.positions.keys(), ...ledger.sells.map((s) => s.assetId)]);
  return [...ids].map((id) =>
    buildValuation(ledger, id, ledger.positions.get(id) ?? null, quotes.get(id) ?? null, fxNow,
      ledger.sells.filter((s) => s.assetId === id)));
}

export interface PortfolioSummary {
  costThb: Dec;
  valueThb: Dec | null;            // null ถ้ามีสินทรัพย์ที่ไม่มีราคา
  missingQuotes: string[];         // assetId ที่ไม่มีราคา
  unrealizedThb: Dec | null;
  unrealizedPct: Dec | null;
  realizedThb: Dec;
  stockEffectThb: Dec | null;
  fxEffectThb: Dec | null;
  feesThb: Dec;
  cashThb: Dec;
  cashUsd: Dec;
  cashUsdInThb: Dec | null;
  totalWithCashThb: Dec | null;
  dividendsNetThb: Dec;
}

export function summarize(ledger: LedgerResult, vals: PositionValuation[], fxNow: FxQuote | null): PortfolioSummary {
  const held = vals.filter((v) => v.qty.gt(0));
  const missing = held.filter((v) => v.valueThb === null).map((v) => v.assetId);
  const complete = missing.length === 0 && (held.length === 0 || fxNow !== null);
  const sumOf = (f: (v: PositionValuation) => Dec | null) => held.reduce((s, v) => s.plus(f(v) ?? ZERO), ZERO);
  const costThb = held.reduce((s, v) => s.plus(v.costThb), ZERO);
  const valueThb = complete ? sumOf((v) => v.valueThb) : null;
  const cashUsdInThb = fxNow ? ledger.cash.USD.mul(fxNow.rate) : (ledger.cash.USD.isZero() ? ZERO : null);
  return {
    costThb, valueThb, missingQuotes: missing,
    unrealizedThb: valueThb ? valueThb.minus(costThb) : null,
    unrealizedPct: valueThb ? ratio(valueThb.minus(costThb), costThb) : null,
    realizedThb: vals.reduce((s, v) => s.plus(v.realizedThb), ZERO),
    stockEffectThb: complete ? sumOf((v) => v.stockEffectThb) : null,
    fxEffectThb: complete ? sumOf((v) => v.fxEffectThb) : null,
    feesThb: held.reduce((s, v) => s.plus(v.feeEffectThb.neg()), ZERO),
    cashThb: ledger.cash.THB, cashUsd: ledger.cash.USD, cashUsdInThb,
    totalWithCashThb: valueThb && cashUsdInThb ? valueThb.plus(ledger.cash.THB).plus(cashUsdInThb) : null,
    dividendsNetThb: ledger.dividendTotals.grossThb.minus(ledger.dividendTotals.taxThb),
  };
}
