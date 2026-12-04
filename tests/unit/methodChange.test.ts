import { describe, expect, it } from "vitest";
import { previewMethodChange } from "../../src/lib/ledger/methodChange";
import { computeLedger } from "../../src/lib/ledger/engine";
import { A, buy, expectDec, sell } from "./helpers";

const now = new Date("2026-01-01T00:00:00Z");
const base = {
  transactions: [buy("2025-01-02T00:00:00Z", "2", "100", "30"), buy("2025-02-02T00:00:00Z", "1", "130", "35"), sell("2025-03-02T00:00:00Z", "2.5", "150", "36")],
  corporateActions: [], now,
};

describe("T22 เปลี่ยน WAC ↔ FIFO", () => {
  // ถือ 3 หุ้น ต้นทุนรวม 10,550 ขาย 2.5 @ $150 FX36 = 13,500
  // WAC: ต้นทุนที่ตัด 10,550·2.5/3 = 8,791.6667 -> กำไร 4,708.3333 ; คงเหลือ 0.5 หุ้น ต้นทุน 1,758.3333
  // FIFO: ต้นทุนที่ตัด 8,275 -> กำไร 5,225 ; คงเหลือ 0.5 หุ้น ต้นทุน 2,275
  const imp = previewMethodChange(base, "FIFO", "WAC");
  it("ผลกระทบตรงกับที่คำนวณมือ", () => {
    expectDec(imp.totalRealizedBefore, "4708.333333");
    expectDec(imp.totalRealizedAfter, "5225");
    expectDec(imp.totalCostBefore, "1758.333333");
    expectDec(imp.totalCostAfter, "2275");
  });
  it("จำนวนหุ้นและเงินสดเท่าเดิม", () => {
    expect(imp.invariantsOk).toBe(true);
    expectDec(imp.before.cash.THB, imp.after.cash.THB.toFixed(), 9);
    expectDec(imp.before.positions.get(A)!.qty, "0.5");
    expectDec(imp.after.positions.get(A)!.qty, "0.5");
  });
  it("สลับกลับได้ผลเดิม (ledger คำนวณใหม่ทั้งหมดจากธุรกรรม)", () => {
    const back = computeLedger({ ...base, method: "WAC" });
    expectDec(back.sells[0].realizedThb, imp.totalRealizedBefore.toFixed(), 9);
  });
});
