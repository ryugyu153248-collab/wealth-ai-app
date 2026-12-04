/**
 * รวม ledger + ราคา/FX ที่ผู้ใช้กรอกเอง เป็นข้อมูลสำหรับหน้าจอ
 * เฟส 1 ยังไม่มีผู้ให้บริการข้อมูลตลาด: ราคาทุกตัวติดป้าย "กรอกเอง" พร้อมเวลา และเตือนเมื่อเก่าเกินเกณฑ์
 */
import { D, dec, type Dec } from "../money";
import { computeLedger } from "./engine";
import { summarize, valueAll, type FxQuote, type PortfolioSummary, type PositionValuation, type PriceQuote } from "./pnl";
import type { LedgerResult } from "./types";
import type { LedgerState } from "../service/store";
import { toLedgerCa, toLedgerTx } from "../service/ledgerService";

/** ราคา/FX ที่เก่ากว่านี้ต้องมีคำเตือน (3 วัน ครอบคลุมวันหยุดสุดสัปดาห์) */
export const STALE_AFTER_MS = 3 * 24 * 3600 * 1000;

export interface PortfolioView {
  ledger: LedgerResult;
  symbolById: Map<string, string>;
  vals: PositionValuation[];
  summary: PortfolioSummary;
  fx: FxQuote | null;
  staleQuotes: string[];     // symbol ที่ราคาเก่า
  fxStale: boolean;
  issues: LedgerResult["errors"];
}

export function buildPortfolioView(state: LedgerState, now = new Date()): PortfolioView {
  const ledger = computeLedger({
    transactions: state.transactions.map(toLedgerTx), corporateActions: state.corporate_actions.map(toLedgerCa),
    method: state.portfolio.cost_method, now,
  });
  const symbolById = new Map(state.assets.map((a) => [a.id, a.symbol]));
  const idBySymbol = new Map(state.assets.map((a) => [a.symbol, a.id]));
  const quotes = new Map<string, PriceQuote>();
  const stale: string[] = [];
  let fx: FxQuote | null = null;
  let fxStale = false;
  for (const q of state.manual_quotes) {
    const value = dec(q.value);
    const old = now.getTime() - new Date(q.as_of).getTime() > STALE_AFTER_MS;
    if (q.kind === "price") {
      const id = idBySymbol.get(q.symbol);
      if (!id) continue;
      quotes.set(id, { price: value, asOf: q.as_of, source: "กรอกเอง", dataClass: "manual" });
      if (old) stale.push(q.symbol);
    } else if (q.kind === "fx" && q.symbol === "USDTHB") {
      fx = { rate: value, asOf: q.as_of, source: "กรอกเอง", dataClass: "manual" };
      fxStale = old;
    }
  }
  const vals = valueAll(ledger, quotes, fx);
  return { ledger, symbolById, vals, summary: summarize(ledger, vals, fx), fx, staleQuotes: stale, fxStale, issues: ledger.errors };
}

export type { Dec };
export { D };
