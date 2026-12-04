/**
 * Ledger engine — คำนวณ lot ต้นทุน realized P/L และเงินสด "ใหม่ทั้งหมด" จากธุรกรรมทุกครั้ง
 * ธุรกรรมคือแหล่งข้อมูลหลัก ไม่มีสถานะสะสมที่ไม่ได้มาจาก ledger
 *
 * แต่ละ lot เก็บผลรวม 5 ค่าเพื่อให้แยกกำไรหุ้น/ค่าเงินได้ "ตรงตัว" แม้ขายบางส่วนหรือเฉลี่ย WAC:
 *   principalUsd = Σ qty·P        principalThb = Σ qty·P·FX      qtyFx = Σ qty·FX
 *   feeUsd, feeThb (ค่าธรรมเนียมซื้อ รวมในต้นทุน)
 * WAC  = ขายแล้วตัดทุก lot ตามสัดส่วนเท่ากัน (ต้นทุนที่ตัด = ต้นทุนเฉลี่ย × จำนวนที่ขาย)
 * FIFO = ตัด lot เก่าก่อน แบ่ง lot ได้เมื่อขายเศษหุ้น
 */
import { D, Dec, ONE, ZERO, SHARE_EPS, dec, decOrNull } from "../money";
import type {
  Allocation, CostMethod, DividendSummary, ErrorCode, LedgerCorpAction, LedgerInput,
  LedgerIssue, LedgerResult, LedgerTx, Lot, Position, SellResult,
} from "./types";

type Event =
  | { k: "tx"; time: number; created: number; id: string; tx: LedgerTx }
  | { k: "ca"; time: number; created: number; id: string; ca: LedgerCorpAction };

const ms = (iso: string) => new Date(iso).getTime();

function emptyDiv(): DividendSummary {
  return { grossUsd: ZERO, taxUsd: ZERO, grossThb: ZERO, taxThb: ZERO };
}

/** ลำดับเดียวกับฟังก์ชัน validate_no_negative_shares ใน Postgres: (เวลา, created_at, id) */
export function sortEvents(txs: LedgerTx[], cas: LedgerCorpAction[]): Event[] {
  const ev: Event[] = [];
  for (const tx of txs) if (!tx.deletedAt) ev.push({ k: "tx", time: ms(tx.executedAt), created: ms(tx.createdAt), id: tx.id, tx });
  for (const ca of cas) if (!ca.deletedAt) ev.push({ k: "ca", time: ms(ca.effectiveAt), created: ms(ca.createdAt), id: ca.id, ca });
  ev.sort((a, b) => a.time - b.time || a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ev;
}

interface Consumed {
  lot: Lot; qty: Dec; principalUsd: Dec; principalThb: Dec; qtyFx: Dec; feeUsd: Dec; feeThb: Dec;
}

function consume(lot: Lot, fraction: Dec): Consumed {
  const full = fraction.gte(ONE);
  const part = (v: Dec) => (full ? v : v.mul(fraction));
  const c: Consumed = {
    lot,
    qty: part(lot.qtyRemaining), principalUsd: part(lot.principalUsd), principalThb: part(lot.principalThb),
    qtyFx: part(lot.qtyFx), feeUsd: part(lot.feeUsd), feeThb: part(lot.feeThb),
  };
  lot.qtyRemaining = full ? ZERO : lot.qtyRemaining.minus(c.qty);
  lot.principalUsd = full ? ZERO : lot.principalUsd.minus(c.principalUsd);
  lot.principalThb = full ? ZERO : lot.principalThb.minus(c.principalThb);
  lot.qtyFx = full ? ZERO : lot.qtyFx.minus(c.qtyFx);
  lot.feeUsd = full ? ZERO : lot.feeUsd.minus(c.feeUsd);
  lot.feeThb = full ? ZERO : lot.feeThb.minus(c.feeThb);
  return c;
}

/** ตัดหุ้นออกจาก lot ตามวิธีที่เลือก; คืน null ถ้าหุ้นไม่พอ */
function removeShares(lots: Lot[], qty: Dec, method: CostMethod): Consumed[] | null {
  const open = lots.filter((l) => l.qtyRemaining.gt(0));
  const holdings = open.reduce((s, l) => s.plus(l.qtyRemaining), ZERO);
  if (qty.gt(holdings.plus(SHARE_EPS))) return null;
  const out: Consumed[] = [];
  if (method === "WAC") {
    const f = qty.gte(holdings.minus(SHARE_EPS)) ? ONE : qty.div(holdings);
    for (const l of open) out.push(consume(l, f));
  } else {
    let remaining = qty;
    for (const l of open) {
      if (remaining.lte(SHARE_EPS)) break;
      if (l.qtyRemaining.lte(remaining.plus(SHARE_EPS))) {
        remaining = remaining.minus(l.qtyRemaining);
        out.push(consume(l, ONE));
      } else {
        out.push(consume(l, remaining.div(l.qtyRemaining)));
        remaining = ZERO;
      }
    }
  }
  return out;
}

export function computeLedger(input: LedgerInput): LedgerResult {
  const { method } = input;
  const now = input.now ?? new Date();
  const errors: LedgerIssue[] = [];
  const warnings: LedgerIssue[] = [];
  const allLots: Lot[] = [];
  const lotsByAsset = new Map<string, Lot[]>();
  const allocations: Allocation[] = [];
  const sells: SellResult[] = [];
  const cash = { THB: ZERO, USD: ZERO };
  const negativeCashWarned = new Set<string>();
  const dividendsByAsset = new Map<string, DividendSummary>();
  const dividendTotals = emptyDiv();
  let standaloneFeesUsd = ZERO;
  let contributionsThb = ZERO;
  const fxVariances: LedgerResult["fxVariances"] = [];

  const err = (code: ErrorCode, txId: string, message: string) => errors.push({ code, txId, message });
  const addCash = (cur: "THB" | "USD", delta: Dec, txId: string) => {
    cash[cur] = cash[cur].plus(delta);
    if (cash[cur].lt(0) && !negativeCashWarned.has(cur)) {
      negativeCashWarned.add(cur);
      warnings.push({ code: "NEGATIVE_CASH", txId, message: `เงินสด ${cur} ติดลบ — อาจยังไม่ได้บันทึกการฝาก/แลกเงิน` });
    }
  };
  const lotsOf = (assetId: string) => {
    let l = lotsByAsset.get(assetId);
    if (!l) { l = []; lotsByAsset.set(assetId, l); }
    return l;
  };

  for (const ev of sortEvents(input.transactions, input.corporateActions)) {
    if (ev.k === "ca") {
      applyCorpAction(ev.ca);
      continue;
    }
    const tx = ev.tx;
    if (ms(tx.executedAt) > now.getTime() + 24 * 3600 * 1000) {
      err("FUTURE_DATE", tx.id, "วันที่ของรายการอยู่ในอนาคต");
      continue;
    }
    applyTx(tx);
  }

  // ---------- corporate actions ----------
  function applyCorpAction(ca: LedgerCorpAction) {
    if (ca.actionType === "symbol_change") {
      if (!ca.newAssetId || ca.newAssetId === ca.assetId) return err("BAD_ACTION", ca.id, "Symbol Change ต้องระบุสัญลักษณ์ใหม่ที่ต่างจากเดิม");
      const from = lotsOf(ca.assetId);
      for (const l of from) l.assetId = ca.newAssetId;
      const merged = [...lotsOf(ca.newAssetId), ...from].sort((a, b) => ms(a.acquiredAt) - ms(b.acquiredAt));
      lotsByAsset.set(ca.newAssetId, merged);
      lotsByAsset.set(ca.assetId, []);
      return;
    }
    const rn = decOrNull(ca.ratioNew), ro = decOrNull(ca.ratioOld);
    if (!rn || !ro || rn.lte(0) || ro.lte(0)) return err("BAD_ACTION", ca.id, "อัตราส่วน Split ต้องมากกว่า 0");
    const r = rn.div(ro);
    // จำนวนหุ้นคูณ r, ต้นทุนรวมไม่เปลี่ยน -> ไม่เกิดกำไร/ขาดทุนปลอม
    for (const l of lotsOf(ca.assetId)) {
      l.qtyOriginal = l.qtyOriginal.mul(r);
      l.qtyRemaining = l.qtyRemaining.mul(r);
      l.qtyFx = l.qtyFx.mul(r);
    }
  }

  // ---------- ธุรกรรม ----------
  function applyTx(tx: LedgerTx) {
    const qty = decOrNull(tx.quantity), price = decOrNull(tx.price), fx = decOrNull(tx.fxRate);
    const fee = dec(tx.fee), amount = decOrNull(tx.amount), settle = tx.settleCurrency;

    switch (tx.type) {
      case "buy": {
        if (!tx.assetId) return err("MISSING_ASSET", tx.id, "ต้องระบุสินทรัพย์");
        if (!qty || qty.lte(0)) return err("BAD_QUANTITY", tx.id, "จำนวนหุ้นต้องมากกว่า 0");
        if (!price || price.lte(0)) return err("BAD_PRICE", tx.id, "ราคาต้องมากกว่า 0");
        if (!fx || fx.lte(0)) return err("MISSING_FX", tx.id, "ไม่มีอัตราแลกเปลี่ยน (FX) ของรายการนี้");
        if (!settle) return err("BAD_AMOUNT", tx.id, "ต้องระบุสกุลเงินที่ชำระ");
        if (fee.lt(0)) return err("BAD_AMOUNT", tx.id, "ค่าธรรมเนียมติดลบไม่ได้");
        const gross = qty.mul(price);
        const lot: Lot = {
          id: tx.id, assetId: tx.assetId, acquiredAt: tx.executedAt,
          qtyOriginal: qty, qtyRemaining: qty,
          principalUsd: gross, principalThb: gross.mul(fx), qtyFx: qty.mul(fx),
          feeUsd: fee, feeThb: fee.mul(fx),
        };
        allLots.push(lot);
        lotsOf(tx.assetId).push(lot);
        const totalUsd = gross.plus(fee);
        addCash(settle, settle === "THB" ? totalUsd.mul(fx).neg() : totalUsd.neg(), tx.id);
        trackVariance(tx, totalUsd.mul(fx));
        return;
      }
      case "sell": {
        if (!tx.assetId) return err("MISSING_ASSET", tx.id, "ต้องระบุสินทรัพย์");
        if (!qty || qty.lte(0)) return err("BAD_QUANTITY", tx.id, "จำนวนหุ้นต้องมากกว่า 0");
        if (!price || price.lte(0)) return err("BAD_PRICE", tx.id, "ราคาต้องมากกว่า 0");
        if (!fx || fx.lte(0)) return err("MISSING_FX", tx.id, "ไม่มีอัตราแลกเปลี่ยน (FX) ของรายการนี้");
        if (!settle) return err("BAD_AMOUNT", tx.id, "ต้องระบุสกุลเงินที่รับ");
        const consumed = removeShares(lotsOf(tx.assetId), qty, method);
        if (!consumed) return err("NEGATIVE_SHARES", tx.id, "ขายมากกว่าจำนวนหุ้นที่ถืออยู่ (จำนวนหุ้นจะติดลบ)");
        const sellFeeThb = fee.mul(fx);
        const netUsd = qty.mul(price).minus(fee);
        const proceedsThb = netUsd.mul(fx);
        const allocs: Allocation[] = consumed.map((c) => ({
          sellTxId: tx.id, lotId: c.lot.id, qty: c.qty,
          costThb: c.principalThb.plus(c.feeThb), costUsd: c.principalUsd.plus(c.feeUsd),
          realizedStockThb: price.mul(c.qtyFx).minus(c.principalThb),
          realizedFxThb: price.mul(c.qty.mul(fx).minus(c.qtyFx)),
          realizedFeeThb: c.feeThb.neg(),
        }));
        allocations.push(...allocs);
        const costThb = allocs.reduce((s, a) => s.plus(a.costThb), ZERO);
        const stockThb = allocs.reduce((s, a) => s.plus(a.realizedStockThb), ZERO);
        const fxThb = allocs.reduce((s, a) => s.plus(a.realizedFxThb), ZERO);
        const buyFeeThb = allocs.reduce((s, a) => s.plus(a.realizedFeeThb.neg()), ZERO);
        sells.push({
          txId: tx.id, assetId: tx.assetId, executedAt: tx.executedAt, qty,
          proceedsThb, costThb, realizedThb: proceedsThb.minus(costThb),
          stockThb, fxThb, feeThb: buyFeeThb.plus(sellFeeThb), isAdjustment: false, allocations: allocs,
        });
        addCash(settle, settle === "THB" ? proceedsThb : netUsd, tx.id);
        trackVariance(tx, proceedsThb);
        return;
      }
      case "dividend":
      case "tax": {
        if (!amount || amount.lte(0)) return err("BAD_AMOUNT", tx.id, "จำนวนเงินต้องมากกว่า 0");
        if (!fx || fx.lte(0)) return err("MISSING_FX", tx.id, "ต้องระบุอัตราแลกเปลี่ยนของรายการนี้");
        if (!settle) return err("BAD_AMOUNT", tx.id, "ต้องระบุสกุลเงินที่รับ/จ่าย");
        if (tx.type === "dividend" && !tx.assetId) return err("MISSING_ASSET", tx.id, "ปันผลต้องระบุสินทรัพย์");
        const sign = tx.type === "dividend" ? ONE : ONE.neg();
        addCash(settle, settle === "THB" ? amount.mul(fx).mul(sign) : amount.mul(sign), tx.id);
        const bump = (s: DividendSummary) => {
          if (tx.type === "dividend") { s.grossUsd = s.grossUsd.plus(amount); s.grossThb = s.grossThb.plus(amount.mul(fx)); }
          else { s.taxUsd = s.taxUsd.plus(amount); s.taxThb = s.taxThb.plus(amount.mul(fx)); }
        };
        bump(dividendTotals);
        if (tx.assetId) {
          let s = dividendsByAsset.get(tx.assetId);
          if (!s) { s = emptyDiv(); dividendsByAsset.set(tx.assetId, s); }
          bump(s);
        }
        return;
      }
      case "fee": {
        if (!amount || amount.lte(0)) return err("BAD_AMOUNT", tx.id, "จำนวนเงินต้องมากกว่า 0");
        if (!settle) return err("BAD_AMOUNT", tx.id, "ต้องระบุสกุลเงินที่จ่าย");
        if (settle === "THB" && (!fx || fx.lte(0))) return err("MISSING_FX", tx.id, "ค่าธรรมเนียม USD ที่จ่ายเป็นบาทต้องมี FX");
        standaloneFeesUsd = standaloneFeesUsd.plus(amount);
        addCash(settle, settle === "THB" ? amount.mul(fx!).neg() : amount.neg(), tx.id);
        return;
      }
      case "deposit":
      case "withdraw": {
        if (!amount || amount.lte(0) || !tx.currency) return err("BAD_AMOUNT", tx.id, "ต้องระบุจำนวนเงินและสกุลเงิน");
        const delta = tx.type === "deposit" ? amount : amount.neg();
        addCash(tx.currency, delta, tx.id);
        if (tx.currency === "THB") contributionsThb = contributionsThb.plus(delta);
        return;
      }
      case "fx_exchange": {
        const counter = decOrNull(tx.counterAmount);
        if (!amount || amount.lte(0) || !counter || counter.lte(0) || !tx.currency || !tx.counterCurrency || tx.currency === tx.counterCurrency)
          return err("BAD_AMOUNT", tx.id, "แลกเงินต้องระบุยอดต้นทาง ยอดปลายทาง และสกุลที่ต่างกัน");
        addCash(tx.currency, amount.neg(), tx.id);
        addCash(tx.counterCurrency, counter, tx.id);
        return;
      }
      case "cash_adjustment": {
        if (!amount || amount.isZero() || !tx.currency) return err("BAD_AMOUNT", tx.id, "ต้องระบุยอดปรับ (บวก/ลบ) และสกุลเงิน");
        addCash(tx.currency, amount, tx.id);
        return;
      }
      case "share_adjustment": {
        if (!tx.assetId) return err("MISSING_ASSET", tx.id, "ต้องระบุสินทรัพย์");
        if (!qty || qty.isZero()) return err("BAD_QUANTITY", tx.id, "ต้องระบุจำนวนที่ปรับ (บวก/ลบ)");
        if (qty.gt(0)) {
          const p = price ?? ZERO;
          if (p.gt(0) && (!fx || fx.lte(0))) return err("MISSING_FX", tx.id, "ระบุราคาแล้วต้องระบุ FX ด้วย");
          const f = fx ?? ZERO;
          const lot: Lot = {
            id: tx.id, assetId: tx.assetId, acquiredAt: tx.executedAt, qtyOriginal: qty, qtyRemaining: qty,
            principalUsd: qty.mul(p), principalThb: qty.mul(p).mul(f), qtyFx: qty.mul(f), feeUsd: ZERO, feeThb: ZERO,
          };
          allLots.push(lot);
          lotsOf(tx.assetId).push(lot);
        } else {
          const take = qty.neg();
          const consumed = removeShares(lotsOf(tx.assetId), take, method);
          if (!consumed) return err("NEGATIVE_SHARES", tx.id, "ปรับลดมากกว่าจำนวนหุ้นที่ถืออยู่");
          const allocs: Allocation[] = consumed.map((c) => ({
            sellTxId: tx.id, lotId: c.lot.id, qty: c.qty,
            costThb: c.principalThb.plus(c.feeThb), costUsd: c.principalUsd.plus(c.feeUsd),
            realizedStockThb: c.principalThb.neg(), realizedFxThb: ZERO, realizedFeeThb: c.feeThb.neg(),
          }));
          allocations.push(...allocs);
          const costThb = allocs.reduce((s, a) => s.plus(a.costThb), ZERO);
          sells.push({
            txId: tx.id, assetId: tx.assetId, executedAt: tx.executedAt, qty: take,
            proceedsThb: ZERO, costThb, realizedThb: costThb.neg(),
            stockThb: allocs.reduce((s, a) => s.plus(a.realizedStockThb), ZERO), fxThb: ZERO,
            feeThb: allocs.reduce((s, a) => s.plus(a.realizedFeeThb.neg()), ZERO), isAdjustment: true, allocations: allocs,
          });
        }
        return;
      }
    }
  }

  function trackVariance(tx: LedgerTx, calculatedThb: Dec) {
    const actual = decOrNull(tx.amountThbActual);
    if (!actual || tx.settleCurrency !== "THB") return;
    const diff = actual.minus(calculatedThb);
    fxVariances.push({ txId: tx.id, calculatedThb, actualThb: actual, diffThb: diff });
    if (diff.abs().gte(1)) {
      warnings.push({ code: "FX_VARIANCE", txId: tx.id, message: `ยอดบาทจริงต่างจากที่คำนวณ ${diff.toFixed(2)} บาท` });
    }
  }

  // ---------- สรุป position ----------
  const positions = new Map<string, Position>();
  for (const [assetId, lots] of lotsByAsset) {
    const open = lots.filter((l) => l.qtyRemaining.gt(0));
    if (open.length === 0) continue;
    const sum = (f: (l: Lot) => Dec) => open.reduce((s, l) => s.plus(f(l)), ZERO);
    const p: Position = {
      assetId, lots: open,
      qty: sum((l) => l.qtyRemaining), principalUsd: sum((l) => l.principalUsd), principalThb: sum((l) => l.principalThb),
      qtyFx: sum((l) => l.qtyFx), feeUsd: sum((l) => l.feeUsd), feeThb: sum((l) => l.feeThb),
      costThb: ZERO, costUsd: ZERO,
    };
    p.costThb = p.principalThb.plus(p.feeThb);
    p.costUsd = p.principalUsd.plus(p.feeUsd);
    positions.set(assetId, p);
  }

  return {
    method, positions, lots: allLots, allocations, sells, cash, dividendsByAsset, dividendTotals,
    standaloneFeesUsd, contributionsThb, fxVariances, errors, warnings,
  };
}

export { D };
