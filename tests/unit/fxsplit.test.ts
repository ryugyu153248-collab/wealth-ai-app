import { describe, expect, it } from "vitest";
import { computeLedger } from "../../src/lib/ledger/engine";
import { valueAll, summarize, type PriceQuote, type FxQuote } from "../../src/lib/ledger/pnl";
import { A, B, buy, expectDec, sell } from "./helpers";
import { D } from "../../src/lib/money";

const now = new Date("2026-01-01T00:00:00Z");
const q = (p: string): PriceQuote => ({ price: new D(p), asOf: "2025-12-31T00:00:00Z", source: "manual", dataClass: "manual" });
const fx = (r: string): FxQuote => ({ rate: new D(r), asOf: "2025-12-31T00:00:00Z", source: "manual", dataClass: "manual" });

describe("T20 แยกกำไรหุ้น/ค่าเงิน — ผลรวมตรงกับผลต่างมูลค่าบาท", () => {
  // ซื้อ 10 @ $50 FX30 = 15,000 ; ตอนนี้ $60 FX35 -> มูลค่า 21,000 ; กำไร 6,000
  // หุ้น = 60·300 − 15,000 = 3,000 ; ค่าเงิน = 60·(350 − 300) = 3,000
  it("ไม่มีค่าธรรมเนียม", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "10", "50", "30")], corporateActions: [], method: "WAC", now });
    const [v] = valueAll(L, new Map([[A, q("60")]]), fx("35"));
    expectDec(v.unrealizedThb, "6000");
    expectDec(v.stockEffectThb, "3000");
    expectDec(v.fxEffectThb, "3000");
    expectDec(v.splitCheckDiffThb, "0");
  });
  // ค่าธรรมเนียม $2 -> ต้นทุน 15,060 ; กำไรสุทธิ 5,940 = 3,000 + 3,000 − 60
  it("มีค่าธรรมเนียม", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "10", "50", "30", { fee: "2" })], corporateActions: [], method: "WAC", now });
    const [v] = valueAll(L, new Map([[A, q("60")]]), fx("35"));
    expectDec(v.unrealizedThb, "5940");
    expectDec(v.feeEffectThb, "-60");
    expectDec(v.splitCheckDiffThb, "0");
  });
  // หลาย lot FX ต่างกัน: 2@100 FX30 + 1@130 FX35 ; ตอนนี้ $150 FX36
  // มูลค่า 450·36=16,200 ; ต้นทุน 10,550 ; กำไร 5,650
  // หุ้น = 150·(2·30+35) − 10,550 = 14,250 − 10,550 = 3,700 ; ค่าเงิน = 150·(3·36 − 95) = 1,950 ; รวม 5,650
  for (const m of ["WAC", "FIFO"] as const)
    it(`หลาย lot FX ต่างกัน (${m})`, () => {
      const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35")], corporateActions: [], method: m, now });
      const [v] = valueAll(L, new Map([[A, q("150")]]), fx("36"));
      expectDec(v.stockEffectThb, "3700");
      expectDec(v.fxEffectThb, "1950");
      expectDec(v.unrealizedThb, "5650");
      expectDec(v.splitCheckDiffThb, "0");
    });
  // หลังขายบางส่วนแบบ WAC: ถือ 3 ขาย 1 -> เหลือ 2 (2/3 ของแต่ละ lot) ; ยังต้องแยกได้ตรง
  it("หลังขายบางส่วน (WAC) ยังตรง", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "1", "140", "34")], corporateActions: [], method: "WAC", now });
    const [v] = valueAll(L, new Map([[A, q("150")]]), fx("36"));
    expectDec(v.splitCheckDiffThb, "0", 9);
    expectDec(v.costThb, "7033.333333");
    expectDec(v.unrealizedThb, "3766.666667"); // 2·150·36 = 10,800 − 7,033.3333
  });
  it("realized: หุ้น + ค่าเงิน − ค่าธรรมเนียม = กำไรรวม", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "2", "100", "30", { fee: "1" }), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "2.5", "150", "36", { fee: "0.5" })], corporateActions: [], method: "FIFO", now });
    const s = L.sells[0];
    expectDec(s.stockThb.plus(s.fxThb).minus(s.feeThb), s.realizedThb.toFixed(), 9);
  });
});

describe("T21 ไม่มีราคา -> ไม่แต่งตัวเลข", () => {
  it("มูลค่า/กำไรเป็น null และสรุปพอร์ตไม่รวมแบบเดา", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "1", "100", "30"), buy("2025-01-02T00:00:00Z", "1", "50", "30", { assetId: B })], corporateActions: [], method: "WAC", now });
    const vals = valueAll(L, new Map([[A, q("120")]]), fx("35"));
    expect(vals.find((v) => v.assetId === B)!.valueThb).toBeNull();
    const s = summarize(L, vals, fx("35"));
    expect(s.valueThb).toBeNull();
    expect(s.missingQuotes).toEqual([B]);
    expect(s.unrealizedThb).toBeNull();
  });
  it("ไม่มี FX -> ไม่มีมูลค่าบาท", () => {
    const L = computeLedger({ transactions: [buy("2025-01-02T00:00:00Z", "1", "100", "30")], corporateActions: [], method: "WAC", now });
    expect(valueAll(L, new Map([[A, q("120")]]), null)[0].valueThb).toBeNull();
  });
});
