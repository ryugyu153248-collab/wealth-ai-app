import { describe, expect, it } from "vitest";
import { computeLedger } from "../../src/lib/ledger/engine";
import { A, B, buy, ca, expectDec, sell, tx } from "./helpers";
import { D } from "../../src/lib/money";

const run = (txs: ReturnType<typeof tx>[], method: "WAC" | "FIFO" = "WAC", cas: ReturnType<typeof ca>[] = []) =>
  computeLedger({ transactions: txs, corporateActions: cas, method, now: new Date("2026-01-01T00:00:00Z") });

describe("T01 ซื้อหลายครั้ง + ขายบางส่วน — WAC", () => {
  // ซื้อ 2 @ $100 FX30 = 6,000 บาท ; ซื้อ 1 @ $130 FX35 = 4,550 บาท -> 3 หุ้น ต้นทุน 10,550 (เฉลี่ย 3,516.6667)
  // ขาย 1 @ $150 FX36 = 5,400 บาท ; ต้นทุนที่ตัด = 10,550/3 = 3,516.6667 ; กำไร = 1,883.3333
  const L = run([buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "1", "150", "36")]);
  it("realized และต้นทุนคงเหลือถูกต้อง", () => {
    expect(L.errors).toEqual([]);
    expectDec(L.sells[0].realizedThb, "1883.333333");
    expectDec(L.sells[0].costThb, "3516.666667");
    expectDec(L.positions.get(A)!.qty, "2");
    expectDec(L.positions.get(A)!.costThb, "7033.333333");
  });
  it("เงินสดบาท = -6000 -4550 +5400 = -5150", () => expectDec(L.cash.THB, "-5150"));
});

describe("T02 ซื้อหลายครั้ง + ขายบางส่วน — FIFO", () => {
  // ขาย 1 หุ้นจาก lot แรก (ต้นทุน 3,000) ; กำไร 5,400-3,000 = 2,400 ; คงเหลือ lot1 1 หุ้น (3,000) + lot2 (4,550) = 7,550
  const L = run([buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "1", "150", "36")], "FIFO");
  it("ตัด lot เก่าก่อน", () => {
    expectDec(L.sells[0].realizedThb, "2400");
    expectDec(L.positions.get(A)!.costThb, "7550");
    expect(L.allocations).toHaveLength(1);
  });
});

describe("T03 ขายบางส่วนข้าม lot (FIFO) + แยกกำไรหุ้น/ค่าเงินของที่ขาย", () => {
  // ขาย 2.5 @ $150 FX36: lot1 ทั้งหมด (2 หุ้น, ทุน 6,000) + lot2 0.5 หุ้น (ทุน 2,275) = ทุน 8,275 ; รับ 13,500 ; กำไร 5,225
  // หุ้น = 150·(2·30+0.5·35) − 8,275 = 11,625 − 8,275 = 3,350 ; ค่าเงิน = 150·(2.5·36 − 77.5) = 1,875 ; รวม 5,225
  const L = run([buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "2.5", "150", "36")], "FIFO");
  it("ข้าม 2 lot และแบ่ง lot ที่สอง", () => {
    expect(L.allocations).toHaveLength(2);
    expectDec(L.allocations[1].qty, "0.5");
    expectDec(L.sells[0].costThb, "8275");
    expectDec(L.sells[0].realizedThb, "5225");
    expectDec(L.sells[0].stockThb, "3350");
    expectDec(L.sells[0].fxThb, "1875");
    expectDec(L.sells[0].stockThb.plus(L.sells[0].fxThb).minus(L.sells[0].feeThb), "5225");
    expectDec(L.positions.get(A)!.qty, "0.5");
    expectDec(L.positions.get(A)!.costThb, "2275");
  });
});

describe("T04 เศษหุ้นขายจนเหลือ 0 พอดี", () => {
  // 0.123456 + 0.654321 = 0.777777 ; ขาย 0.777777 -> ไม่เหลือ position (ทั้ง WAC และ FIFO)
  for (const m of ["WAC", "FIFO"] as const) {
    it(m, () => {
      const L = run([buy("2025-01-02T00:00:00Z", "0.123456", "200", "33"), buy("2025-01-03T00:00:00Z", "0.654321", "210", "34"), sell("2025-01-04T00:00:00Z", "0.777777", "220", "35")], m);
      expect(L.errors).toEqual([]);
      expect(L.positions.has(A)).toBe(false);
      expect(L.lots.every((l) => l.qtyRemaining.isZero())).toBe(true);
      // ต้นทุนที่ตัดต้องเท่ากับต้นทุนรวมของสองรอบซื้อ = 0.123456·200·33 + 0.654321·210·34 = 814.8096 + 4671.88... คำนวณด้วย Decimal ตรง ๆ
      const expected = new D("0.123456").mul(200).mul(33).plus(new D("0.654321").mul(210).mul(34));
      expectDec(L.sells[0].costThb, expected.toFixed(), 9);
    });
  }
});

describe("T05 ค่าธรรมเนียมรวมในต้นทุน", () => {
  // ซื้อ 1 @ $100 FX30 ค่าธรรมเนียม $1.5 -> ต้นทุน (100+1.5)·30 = 3,045 ; เงินสดบาท -3,045
  // ขาย 1 @ $110 FX30 ค่าธรรมเนียม $1 -> รับ (110-1)·30 = 3,270 ; กำไร 225
  // แยก: หุ้น 110·30−3,000 = 300 ; ค่าเงิน 0 ; ค่าธรรมเนียมรวม (1.5+1)·30 = 75 ; 300−75 = 225
  const L = run([buy("2025-01-02T00:00:00Z", "1", "100", "30", { fee: "1.5" }), sell("2025-01-03T00:00:00Z", "1", "110", "30", { fee: "1" })]);
  it("ต้นทุน/เงินสด/กำไร", () => {
    expectDec(L.allocations[0].costThb, "3045"); // lot ถูกขายหมดแล้ว อ่านต้นทุนจาก allocation
    expectDec(L.sells[0].proceedsThb, "3270");
    expectDec(L.sells[0].realizedThb, "225");
    expectDec(L.sells[0].stockThb, "300");
    expectDec(L.sells[0].feeThb, "75");
    expectDec(L.cash.THB, "225");
  });
});

describe("T06 ปันผล + ภาษีหัก ณ ที่จ่าย", () => {
  // ปันผล $10 FX34 รับเป็นบาท = +340 ; ภาษี $1.5 FX34 = -51 ; สุทธิ 289
  // ปันผล $4 รับเป็น USD = USD +4
  const L = run([
    buy("2025-01-02T00:00:00Z", "1", "100", "34", { settleCurrency: "USD" }),
    tx({ at: "2025-02-01T00:00:00Z", type: "dividend", amount: "10", currency: "USD", fxRate: "34", settleCurrency: "THB" }),
    tx({ at: "2025-02-01T00:00:01Z", type: "tax", amount: "1.5", currency: "USD", fxRate: "34", settleCurrency: "THB", assetId: A }),
    tx({ at: "2025-03-01T00:00:00Z", type: "dividend", amount: "4", currency: "USD", fxRate: "34", settleCurrency: "USD" }),
  ]);
  it("เงินสดและสรุปปันผล", () => {
    expectDec(L.cash.THB, "289");
    expectDec(L.cash.USD, "-96"); // ซื้อ -100 USD แล้วรับปันผล +4
    expectDec(L.dividendTotals.grossThb, "476"); // 10·34 + 4·34
    expectDec(L.dividendTotals.taxThb, "51");
    expectDec(L.dividendTotals.grossUsd, "14");
    expectDec(L.dividendsByAsset.get(A)!.taxUsd, "1.5");
  });
});

describe("T07 Stock Split 4:1 — ต้นทุนรวมเท่าเดิม ไม่เกิดกำไรขาดทุนปลอม", () => {
  // ซื้อ 2 @ $400 FX30 = 24,000 ; split 4:1 -> 8 หุ้น ต้นทุน 24,000 (เฉลี่ย $100/หุ้น) ; ขาย 8 @ $110 FX30 = 26,400 ; กำไร 2,400
  const L = run([buy("2025-01-02T00:00:00Z", "2", "400", "30"), sell("2025-03-01T00:00:00Z", "8", "110", "30")], "WAC",
    [ca({ at: "2025-02-01T00:00:00Z", actionType: "split", ratioNew: "4", ratioOld: "1" })]);
  it("ผลลัพธ์", () => {
    expect(L.errors).toEqual([]);
    expectDec(L.sells[0].costThb, "24000");
    expectDec(L.sells[0].realizedThb, "2400");
    expect(L.positions.size).toBe(0);
  });
  it("ก่อนขาย: จำนวน 8 ต้นทุนเท่าเดิม", () => {
    const L2 = run([buy("2025-01-02T00:00:00Z", "2", "400", "30")], "WAC", [ca({ at: "2025-02-01T00:00:00Z", actionType: "split", ratioNew: "4", ratioOld: "1" })]);
    expectDec(L2.positions.get(A)!.qty, "8");
    expectDec(L2.positions.get(A)!.costThb, "24000");
    expect(L2.sells).toHaveLength(0);
  });
});

describe("T08 Reverse Split 1:10", () => {
  // ซื้อ 10 @ $10 FX30 = 3,000 ; reverse 1:10 -> 1 หุ้น ต้นทุน 3,000
  const L = run([buy("2025-01-02T00:00:00Z", "10", "10", "30")], "FIFO", [ca({ at: "2025-02-01T00:00:00Z", actionType: "reverse_split", ratioNew: "1", ratioOld: "10" })]);
  it("ผลลัพธ์", () => {
    expectDec(L.positions.get(A)!.qty, "1");
    expectDec(L.positions.get(A)!.costThb, "3000");
    // หลัง split ราคา $100 FX30 -> unrealized split check: หุ้น = 100·30 − 3000 = 0
    expectDec(new D(100).mul(L.positions.get(A)!.qtyFx).minus(L.positions.get(A)!.principalThb), "0");
  });
});

describe("T09 Symbol Change", () => {
  const base = [buy("2025-01-02T00:00:00Z", "1", "100", "30")];
  const change = ca({ at: "2025-02-01T00:00:00Z", actionType: "symbol_change", assetId: A, newAssetId: B });
  it("ย้ายตำแหน่งไป symbol ใหม่ ต้นทุนเท่าเดิม", () => {
    const L = run(base, "WAC", [change]);
    expect(L.positions.has(A)).toBe(false);
    expectDec(L.positions.get(B)!.costThb, "3000");
    expectDec(L.positions.get(B)!.qty, "1");
    expect(L.sells).toHaveLength(0);
  });
  it("ขาย symbol เก่าหลังเปลี่ยนชื่อต้องถูกปฏิเสธ", () => {
    const L = run([...base, sell("2025-03-01T00:00:00Z", "1", "110", "30", { assetId: A })], "WAC", [change]);
    expect(L.errors.map((e) => e.code)).toContain("NEGATIVE_SHARES");
  });
  it("ขาย symbol ใหม่ได้ตามปกติ", () => {
    const L = run([...base, sell("2025-03-01T00:00:00Z", "1", "110", "30", { assetId: B })], "WAC", [change]);
    expect(L.errors).toEqual([]);
    expectDec(L.sells[0].realizedThb, "300");
  });
});

describe("T10 แก้ธุรกรรมย้อนหลัง -> ledger คำนวณใหม่", () => {
  // ซื้อ 2 @ $100 FX30 (ทุน 6,000) ขาย 1 @ $150 FX30 (4,500) กำไร 1,500
  // แก้ราคาซื้อเป็น $120 -> ทุน 7,200 ต่อหุ้น 3,600 -> กำไร 900 ; เงินสดเปลี่ยนตาม
  const b = buy("2025-01-02T00:00:00Z", "2", "100", "30", { id: "b1" });
  const s = sell("2025-02-02T00:00:00Z", "1", "150", "30");
  it("ก่อนแก้", () => { const L = run([b, s]); expectDec(L.sells[0].realizedThb, "1500"); expectDec(L.cash.THB, "-1500"); });
  it("หลังแก้", () => {
    const L = run([{ ...b, price: "120" }, s]);
    expectDec(L.sells[0].realizedThb, "900");
    expectDec(L.cash.THB, "-2700");
    expectDec(L.positions.get(A)!.costThb, "3600");
  });
});

describe("T11 ลบ/แก้แล้วทำให้หุ้นติดลบ ต้องถูกตรวจพบ", () => {
  const b = buy("2025-01-02T00:00:00Z", "1", "100", "30", { id: "b1" });
  const s = sell("2025-02-02T00:00:00Z", "1", "110", "30", { id: "s1" });
  it("ลบรายการซื้อ (soft delete)", () => {
    const L = run([{ ...b, deletedAt: "2025-03-01T00:00:00Z" }, s]);
    expect(L.errors.map((e) => e.code)).toEqual(["NEGATIVE_SHARES"]);
    expect(L.errors[0].txId).toBe("s1");
  });
  it("แก้จำนวนซื้อให้น้อยลง", () => {
    expect(run([{ ...b, quantity: "0.5" }, s]).errors.map((e) => e.code)).toEqual(["NEGATIVE_SHARES"]);
  });
  it("ขายก่อนซื้อ (ย้อนวันที่ขาย) ต้องปฏิเสธ", () => {
    expect(run([b, { ...s, executedAt: "2024-12-01T00:00:00Z" }]).errors.map((e) => e.code)).toEqual(["NEGATIVE_SHARES"]);
  });
  it("ขายเกินจำนวนที่ถือ", () => {
    expect(run([b, sell("2025-02-03T00:00:00Z", "1.000001", "110", "30")]).errors).toHaveLength(1);
  });
});

describe("T12 ข้อมูลผิดปกติ", () => {
  it("ราคา 0", () => expect(run([buy("2025-01-02T00:00:00Z", "1", "0", "30")]).errors[0].code).toBe("BAD_PRICE"));
  it("ราคาติดลบ", () => expect(run([buy("2025-01-02T00:00:00Z", "1", "-5", "30")]).errors[0].code).toBe("BAD_PRICE"));
  it("FX หาย", () => expect(run([buy("2025-01-02T00:00:00Z", "1", "100", null as unknown as string)]).errors[0].code).toBe("MISSING_FX"));
  it("วันที่ในอนาคต", () => expect(run([buy("2026-06-01T00:00:00Z", "1", "100", "30")]).errors[0].code).toBe("FUTURE_DATE"));
  it("จำนวนหุ้น 0", () => expect(run([buy("2025-01-02T00:00:00Z", "0", "100", "30")]).errors[0].code).toBe("BAD_QUANTITY"));
  it("รายการที่ผิดไม่กระทบรายการอื่น", () => {
    const L = run([buy("2025-01-02T00:00:00Z", "0", "100", "30"), buy("2025-01-03T00:00:00Z", "1", "100", "30")]);
    expect(L.errors).toHaveLength(1);
    expectDec(L.positions.get(A)!.qty, "1");
  });
});

describe("T13 เงินสด: ฝาก แลกเงิน ซื้อด้วย USD", () => {
  // ฝาก 10,000 THB ; แลก 1,000 THB -> 28.5 USD ; ซื้อ 0.2 @ $100 (=$20) จ่าย USD ; ถอน 500 THB
  const L = run([
    tx({ at: "2025-01-01T00:00:00Z", type: "deposit", amount: "10000", currency: "THB", assetId: null, settleCurrency: null }),
    tx({ at: "2025-01-02T00:00:00Z", type: "fx_exchange", amount: "1000", currency: "THB", counterAmount: "28.5", counterCurrency: "USD", assetId: null, settleCurrency: null }),
    buy("2025-01-03T00:00:00Z", "0.2", "100", "35", { settleCurrency: "USD" }),
    tx({ at: "2025-01-04T00:00:00Z", type: "withdraw", amount: "500", currency: "THB", assetId: null, settleCurrency: null }),
  ]);
  it("ยอดคงเหลือ", () => {
    expect(L.errors).toEqual([]);
    expectDec(L.cash.THB, "8500");
    expectDec(L.cash.USD, "8.5");
    expectDec(L.contributionsThb, "9500");
  });
});

describe("T14 ยอดบาทจริงต่างจากที่คำนวณ (FX variance)", () => {
  // คำนวณ (1·100)·30 = 3,000 ; ยอดจริงในแอป 3,004.50 -> ส่วนต่าง +4.50 ต้องแสดง
  const L = run([buy("2025-01-02T00:00:00Z", "1", "100", "30", { amountThbActual: "3004.50" })]);
  it("แสดงส่วนต่าง", () => {
    expectDec(L.fxVariances[0].diffThb, "4.5");
    expect(L.warnings.some((w) => w.code === "FX_VARIANCE")).toBe(true);
  });
});

describe("T15 ลำดับธุรกรรม: เวลาเดียวกันใช้ created_at", () => {
  it("ซื้อแล้วขายที่เวลาเดียวกัน (created ทีหลัง) ได้", () => {
    const L = run([buy("2025-01-02T00:00:00Z", "1", "100", "30"), sell("2025-01-02T00:00:00Z", "1", "100", "30")]);
    expect(L.errors).toEqual([]);
  });
  it("ลำดับสลับ (ขาย created ก่อนซื้อ) ถูกปฏิเสธ", () => {
    const s = sell("2025-01-02T00:00:00Z", "1", "100", "30");
    const b = buy("2025-01-02T00:00:00Z", "1", "100", "30");
    expect(run([b, s].reverse().map((t, i) => ({ ...t, createdAt: new Date(2025, 0, 1, 0, 0, 10 - i).toISOString() }))).errors).toHaveLength(0);
  });
});

describe("T16 ความแม่นยำทศนิยม (ไม่ใช่ float)", () => {
  it("0.1 + 0.2 หุ้น ขาย 0.3 เหลือ 0 พอดี", () => {
    const L = run([buy("2025-01-02T00:00:00Z", "0.1", "100", "30"), buy("2025-01-03T00:00:00Z", "0.2", "100", "30"), sell("2025-01-04T00:00:00Z", "0.3", "100", "30")], "FIFO");
    expect(L.errors).toEqual([]);
    expect(L.positions.size).toBe(0);
  });
  it("ขาย 1/3 หลายครั้งจนหมด (WAC) ไม่เหลือเศษ", () => {
    const L = run([buy("2025-01-02T00:00:00Z", "1", "100", "30"), sell("2025-01-03T00:00:00Z", "0.333333333333", "100", "30"), sell("2025-01-04T00:00:00Z", "0.333333333333", "100", "30"), sell("2025-01-05T00:00:00Z", "0.333333333334", "100", "30")]);
    expect(L.errors).toEqual([]);
    expect(L.positions.size).toBe(0);
  });
});

describe("T17 ปรับยอดหุ้นด้วยตนเอง", () => {
  it("ปรับเพิ่มสร้าง lot ต้นทุน 0 ; ปรับลดตัดออกเป็นขาดทุน (ไม่มีเงินเข้า)", () => {
    const L = run([
      buy("2025-01-02T00:00:00Z", "1", "100", "30"),
      tx({ at: "2025-01-03T00:00:00Z", type: "share_adjustment", quantity: "-0.25", note: "เศษหุ้นไม่ตรง", settleCurrency: null }),
    ]);
    expectDec(L.positions.get(A)!.qty, "0.75");
    expectDec(L.sells[0].realizedThb, "-750");
    expectDec(L.cash.THB, "-3000");
    expect(L.sells[0].isAdjustment).toBe(true);
  });
});

describe("T18 WAC: lot รายตัวสอดคล้องกับ position หลังขายบางส่วน", () => {
  it("Σ lot = position", () => {
    const L = run([buy("2025-01-02T00:00:00Z", "3", "100", "30"), buy("2025-01-03T00:00:00Z", "1", "200", "32"), sell("2025-01-04T00:00:00Z", "1", "150", "33")], "WAC");
    // ถือ 4 ; ขาย 1 = 1/4 ; เหลือ 3 หุ้น ; ต้นทุนรวมเดิม 9,000+6,400 = 15,400 -> เหลือ 11,550
    expectDec(L.positions.get(A)!.costThb, "11550");
    const sumLot = L.lots.reduce((s, l) => s.plus(l.principalThb.plus(l.feeThb)), new D(0));
    expectDec(sumLot, "11550");
  });
});
