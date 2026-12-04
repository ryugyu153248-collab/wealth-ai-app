import { describe, expect, it } from "vitest";
import { D } from "../../src/lib/money";
import { allocateSurplus, cycleDates, futureValue, matchCycles, monthlyRate, monthsToTarget, rebalanceBuyOnly, whatIf } from "../../src/lib/planning/dca";
import { portfolioSeries } from "../../src/lib/planning/series";
import { A, buy } from "./helpers";

const m = (s: string | number) => new D(s);

describe("P01-P08 What-if / เป้าหมาย (คำนวณมือ)", () => {
  it("P01 FV: 100/เดือน, m=1%, 2 เดือน = 100·1.01 + 100 = 201", () => {
    expect(futureValue("100", m("0.01"), 2).toFixed()).toBe("201");
  });
  it("P02 FV อัตรา 0% = ลงเท่าไรได้เท่านั้น: 500×12 = 6000", () => {
    expect(futureValue("500", m(0), 12).toFixed()).toBe("6000");
  });
  it("P03 FV มีเงินก้อนแรก: 1000 + 100/เดือน, m=1%, 2 เดือน = 1000·1.0201 + 201 = 1221.1", () => {
    expect(futureValue("100", m("0.01"), 2, "1000").toFixed()).toBe("1221.1");
  });
  it("P04 อัตรารายปี 12.682503% ≈ 1%/เดือน (1.01^12 − 1)", () => {
    expect(monthlyRate("0.12682503013196977").toDecimalPlaces(8).toFixed()).toBe("0.01");
  });
  it("P05 whatIf: 0% -> ส่วนเกิน 0 ; contributed = 500·24 = 12000", () => {
    const [r] = whatIf({ monthly: "500", years: 2, scenarios: [{ name: "flat", annualReturn: 0 }] });
    expect(r.finalValue.toFixed()).toBe("12000");
    expect(r.gain.toFixed()).toBe("0");
    expect(r.contributed.toFixed()).toBe("12000");
  });
  it("P06 monthsToTarget: m=1%, C=100, เป้า 201 -> 2 เดือน", () => {
    expect(monthsToTarget({ target: "201", current: 0, monthly: "100", mRate: m("0.01") })).toBe(2);
  });
  it("P07 monthsToTarget อัตรา 0: เป้า 10000 เหลือ 7000 ลงเดือนละ 500 -> 14", () => {
    expect(monthsToTarget({ target: "10000", current: "3000", monthly: "500", mRate: m(0) })).toBe(14);
  });
  it("P08 ไม่ออมและไม่มีผลตอบแทน -> null; ถึงเป้าแล้ว -> 0", () => {
    expect(monthsToTarget({ target: "100", current: 0, monthly: 0, mRate: m(0) })).toBeNull();
    expect(monthsToTarget({ target: "100", current: "100", monthly: 0, mRate: m(0) })).toBe(0);
  });
});

describe("P10-P13 แบ่งเงิน/Rebalance", () => {
  it("P10 เงินสำรองยังขาด 2,000: ส่วนเกิน 5,000 -> สำรอง 2,000 ลงทุน 3,000", () => {
    const r = allocateSurplus({ income: "20000", expenses: "15000", emergencyTarget: "60000", emergencyCurrent: "58000" });
    expect(r.toEmergency.toFixed()).toBe("2000");
    expect(r.toInvest.toFixed()).toBe("3000");
  });
  it("P11 เงินสำรองครบแล้ว -> ลงทุนเต็มส่วนเกิน ; รายจ่ายเกินรายได้ -> ไม่ลงทุนและแจ้ง deficit", () => {
    expect(allocateSurplus({ income: "20000", expenses: "15000", emergencyTarget: "60000", emergencyCurrent: "70000" }).toInvest.toFixed()).toBe("5000");
    const d = allocateSurplus({ income: "10000", expenses: "12000", emergencyTarget: "1", emergencyCurrent: 0 });
    expect(d.toInvest.toFixed()).toBe("0");
    expect(d.deficit).toBe(true);
  });
  it("P12 rebalance เงินพอ: A600 B400 เป้า 50/50 เงินใหม่ 200 -> ซื้อ B 200", () => {
    const r = rebalanceBuyOnly({ buckets: [{ key: "A", valueThb: 600, targetPct: 50 }, { key: "B", valueThb: 400, targetPct: 50 }], cashThb: 200 });
    expect(r.buys.map((b) => b.buyThb.toFixed())).toEqual(["0", "200"]);
    expect(r.unallocatedCash.toFixed()).toBe("0");
  });
  it("P13 เงินไม่พอ: เงินใหม่ 100 -> ซื้อ B 100 (ไม่ขาย A) ; สัดส่วนไม่รวม 100 -> error", () => {
    const r = rebalanceBuyOnly({ buckets: [{ key: "A", valueThb: 600, targetPct: 50 }, { key: "B", valueThb: 400, targetPct: 50 }], cashThb: 100 });
    expect(r.buys.map((b) => b.buyThb.toFixed())).toEqual(["0", "100"]);
    expect(() => rebalanceBuyOnly({ buckets: [{ key: "A", valueThb: 1, targetPct: 60 }], cashThb: 0 })).toThrow();
  });
});

describe("P20-P27 รอบ DCA + idempotency + จับคู่", () => {
  const monthly = { id: "plan1", assetId: A, frequency: "monthly" as const, startDate: "2026-01-31", dayOfCycle: 31 };
  it("P20 monthly วันที่ 31: ม.ค. 31, ก.พ. 28 (ถอยเป็นวันสุดท้าย), มี.ค. 31", () => {
    expect(cycleDates(monthly, "2026-03-31")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });
  it("P21 weekly ทุก 7 วัน / biweekly ทุก 14 วัน", () => {
    expect(cycleDates({ frequency: "weekly", startDate: "2026-01-05" }, "2026-01-26")).toEqual(["2026-01-05", "2026-01-12", "2026-01-19", "2026-01-26"]);
    expect(cycleDates({ frequency: "biweekly", startDate: "2026-01-05" }, "2026-02-02")).toEqual(["2026-01-05", "2026-01-19", "2026-02-02"]);
  });
  it("P22 key ของรอบ = dca:<plan>:<date> และรันซ้ำได้ key เดิม (idempotent)", () => {
    const a = matchCycles(monthly, [], "2026-03-31");
    const b = matchCycles(monthly, [], "2026-03-31");
    expect(a.map((c) => c.key)).toEqual(b.map((c) => c.key));
    expect(a[0].key).toBe("dca:plan1:2026-01-31");
  });
  it("P23 ซื้อจริงภายใน 3 วันหลังรอบ = done ; ไม่ซื้อ = missed ; 1 ซื้อ = 1 รอบ", () => {
    const plan = { id: "p", assetId: A, frequency: "weekly" as const, startDate: "2026-01-05" };
    const buys = [{ txId: "t1", assetId: A, date: "2026-01-06", amountThb: 500 }];
    const r = matchCycles(plan, buys, "2026-01-20");
    expect(r.find((c) => c.cycleDate === "2026-01-05")).toMatchObject({ status: "done", txId: "t1" });
    expect(r.find((c) => c.cycleDate === "2026-01-12")?.status).toBe("missed");
    expect(r.filter((c) => c.txId === "t1")).toHaveLength(1);
  });
  it("P24 ซื้อสินทรัพย์อื่นไม่นับ", () => {
    const plan = { id: "p", assetId: A, frequency: "weekly" as const, startDate: "2026-01-05" };
    const r = matchCycles(plan, [{ txId: "t", assetId: "other", date: "2026-01-05", amountThb: 500 }], "2026-01-20");
    expect(r[0].status).toBe("missed");
  });
  it("P25 คืนเฉพาะรอบถัดไปรอบเดียวสำหรับ upcoming", () => {
    const plan = { id: "p", assetId: A, frequency: "weekly" as const, startDate: "2026-01-05" };
    const r = matchCycles(plan, [], "2026-01-06");
    expect(r.filter((c) => c.status === "upcoming")).toHaveLength(1);
  });
});

describe("P30-P33 มูลค่าพอร์ตเทียบเงินต้น", () => {
  // ซื้อ 10 @ $50 FX30 = 15,000 วันที่ 2026-01-02
  const txs = [buy("2026-01-02T05:00:00Z", "10", "50", "30")];
  const closes = new Map([[A, [{ date: "2026-01-02", close: "50" }, { date: "2026-01-05", close: "60" }]]]);
  const fx = [{ date: "2026-01-02", rate: "30" }, { date: "2026-01-05", rate: "35" }];
  it("P30 ก่อนซื้อ = ไม่มีจุดมูลค่า (value 0) ; วันที่ 5: 10·60·35 = 21,000 เทียบต้นทุน 15,000", () => {
    const r = portfolioSeries({ transactions: txs, corporateActions: [], method: "WAC", dates: ["2026-01-01", "2026-01-05"], closes, fx });
    expect(r.skipped.map((s) => s.date)).toEqual(["2026-01-01"]); // ยังไม่มีเรตวันนั้น => ข้าม ไม่แต่ง
    expect(r.points[0].valueThb.toFixed()).toBe("21000");
    expect(r.points[0].principalThb.toFixed()).toBe("15000");
  });
  it("P31 ไม่มีราคาวันนั้น ใช้ราคาปิดล่าสุดภายใน 5 วัน และติดธง fxCarried เมื่อเรตถูกยกมา", () => {
    const r = portfolioSeries({ transactions: txs, corporateActions: [], method: "WAC", dates: ["2026-01-07"], closes, fx });
    expect(r.points[0].valueThb.toFixed()).toBe("21000");
    expect(r.points[0].fxCarried).toBe(true);
  });
  it("P32 ราคาเก่าเกิน 5 วัน -> ข้ามวันนั้น ไม่แต่งตัวเลข", () => {
    const r = portfolioSeries({ transactions: txs, corporateActions: [], method: "WAC", dates: ["2026-01-20"], closes, fx });
    expect(r.points).toHaveLength(0);
    expect(r.skipped).toHaveLength(1);
  });
});
