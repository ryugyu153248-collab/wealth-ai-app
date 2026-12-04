/** การวางแผน DCA/เป้าหมาย/แบ่งเงิน/Rebalance — ฟังก์ชันบริสุทธิ์ คำนวณด้วย decimal.js ทั้งหมด (ผลลัพธ์เป็น "การจำลอง" ไม่ใช่การรับประกันผลตอบแทน) */
import { D, ONE, ZERO, dec, type Dec, type DecInput } from "../money";

export const SIMULATION_DISCLAIMER =
  "ผลลัพธ์เป็นการจำลองจากสมมติฐานที่คุณกำหนด ไม่ใช่ข้อมูลจริงในอดีตและไม่ใช่การรับประกันผลตอบแทนในอนาคต";

/** อัตราต่อเดือนที่เทียบเท่าผลตอบแทนต่อปี: (1+r)^(1/12) − 1 */
export function monthlyRate(annualReturn: DecInput): Dec {
  const r = dec(annualReturn);
  if (r.lte(-1)) throw new Error("ผลตอบแทนต่อปีต้องมากกว่า -100%");
  return ONE.plus(r).pow(ONE.div(12)).minus(1);
}

/** มูลค่าอนาคตของเงินลงทุนรายเดือน (ลงท้ายเดือน) + เงินก้อนเริ่มต้น */
export function futureValue(monthly: DecInput, mRate: Dec, months: number, initial: DecInput = 0): Dec {
  const c = dec(monthly);
  const grow = ONE.plus(mRate).pow(months);
  const annuity = mRate.isZero() ? c.times(months) : c.times(grow.minus(1)).div(mRate);
  return dec(initial).times(grow).plus(annuity);
}

export interface ScenarioInput {
  name: string;
  annualReturn: DecInput; // เช่น 0.10 = 10%/ปี
}
export interface ScenarioResult {
  name: string;
  annualReturn: Dec;
  contributed: Dec; // เงินที่ลงจริงรวมเงินก้อนแรก
  finalValue: Dec;
  gain: Dec;
}

/** What-if 3 กรณี (ผู้ใช้แก้สมมติฐานได้) */
export function whatIf(p: { monthly: DecInput; years: number; initial?: DecInput; scenarios: ScenarioInput[] }): ScenarioResult[] {
  const months = Math.round(p.years * 12);
  return p.scenarios.map((s) => {
    const m = monthlyRate(s.annualReturn);
    const fv = futureValue(p.monthly, m, months, p.initial ?? 0);
    const contributed = dec(p.monthly).times(months).plus(dec(p.initial ?? 0));
    return { name: s.name, annualReturn: dec(s.annualReturn), contributed, finalValue: fv, gain: fv.minus(contributed) };
  });
}

/** จำนวนเดือนที่ต้อง DCA จนถึงเป้า (null = ไม่มีทางถึง เช่น ไม่ออมและไม่มีผลตอบแทนเพียงพอ) */
export function monthsToTarget(p: { target: DecInput; current: DecInput; monthly: DecInput; mRate: Dec; maxMonths?: number }): number | null {
  const G = dec(p.target), PV = dec(p.current), C = dec(p.monthly), m = p.mRate;
  if (PV.gte(G)) return 0;
  const cap = p.maxMonths ?? 1200;
  if (m.isZero()) {
    if (C.lte(0)) return null;
    const n = G.minus(PV).div(C).ceil().toNumber();
    return n > cap ? null : n;
  }
  const num = G.times(m).plus(C);
  const den = PV.times(m).plus(C);
  if (den.lte(0) || num.lte(0)) return null;
  const ratio = num.div(den);
  if (ratio.lte(1)) return null;
  const n = ratio.ln().div(ONE.plus(m).ln()).ceil().toNumber();
  return n > cap ? null : n;
}

/** แบ่งเงินส่วนเกินรายเดือน: เติมเงินสำรองฉุกเฉินให้ครบก่อน แล้วส่วนที่เหลือจึงเป็นเงินลงทุน (ไม่เอาเงินสำรองไปลงทุน) */
export function allocateSurplus(p: { income: DecInput; expenses: DecInput; emergencyTarget: DecInput; emergencyCurrent: DecInput }) {
  const surplus = dec(p.income).minus(dec(p.expenses));
  if (surplus.lte(0)) return { surplus, toEmergency: ZERO, toInvest: ZERO, emergencyGap: Dec0(dec(p.emergencyTarget).minus(dec(p.emergencyCurrent))), deficit: surplus.lt(0) };
  const gap = Dec0(dec(p.emergencyTarget).minus(dec(p.emergencyCurrent)));
  const toEmergency = Dec.min(surplus, gap);
  return { surplus, toEmergency, toInvest: surplus.minus(toEmergency), emergencyGap: gap, deficit: false };
}
const Dec = D;
function Dec0(v: Dec): Dec {
  return v.lt(0) ? ZERO : v;
}

/** Rebalance แบบซื้อเพิ่มอย่างเดียว (ไม่ขาย): แจกเงินใหม่ให้กลุ่มที่ต่ำกว่าเป้าหมาย */
export function rebalanceBuyOnly(p: { buckets: { key: string; valueThb: DecInput; targetPct: DecInput }[]; cashThb: DecInput }) {
  const cash = dec(p.cashThb);
  const total = p.buckets.reduce((s, b) => s.plus(dec(b.valueThb)), ZERO).plus(cash);
  const sumPct = p.buckets.reduce((s, b) => s.plus(dec(b.targetPct)), ZERO);
  if (!sumPct.eq(100)) throw new Error("สัดส่วนเป้าหมายต้องรวมเป็น 100%");
  const needs = p.buckets.map((b) => {
    const target = total.times(dec(b.targetPct)).div(100);
    const need = Dec0(target.minus(dec(b.valueThb)));
    return { key: b.key, targetValue: target, need };
  });
  const sumNeed = needs.reduce((s, n) => s.plus(n.need), ZERO);
  const scale = sumNeed.gt(cash) && sumNeed.gt(0) ? cash.div(sumNeed) : ONE;
  const buys = needs.map((n) => ({ key: n.key, targetValue: n.targetValue, buyThb: n.need.times(scale) }));
  const used = buys.reduce((s, b) => s.plus(b.buyThb), ZERO);
  return { total, buys, unallocatedCash: cash.minus(used) };
}

// ---------- รอบ DCA ----------
export interface PlanLike {
  frequency: "weekly" | "biweekly" | "monthly";
  startDate: string; // YYYY-MM-DD
  dayOfCycle?: number | null; // monthly: วันที่ในเดือน (1-31)
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(s + "T00:00:00Z");

/** วันครบรอบของแผนทั้งหมดตั้งแต่ start ถึง upTo (รวม) — monthly วันที่เกินเดือนจะถอยเป็นวันสุดท้ายของเดือน */
export function cycleDates(plan: PlanLike, upTo: string): string[] {
  const out: string[] = [];
  const end = utc(upTo);
  const start = utc(plan.startDate);
  if (plan.frequency === "monthly") {
    const day = plan.dayOfCycle ?? start.getUTCDate();
    let y = start.getUTCFullYear(), m = start.getUTCMonth();
    for (let guard = 0; guard < 1200; guard++) {
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const d = new Date(Date.UTC(y, m, Math.min(day, last)));
      if (d > end) break;
      if (d >= start) out.push(iso(d));
      m++;
      if (m > 11) { m = 0; y++; }
    }
  } else {
    const step = plan.frequency === "weekly" ? 7 : 14;
    for (let d = new Date(start); d <= end; d = new Date(d.getTime() + step * 86_400_000)) out.push(iso(d));
  }
  return out;
}

export interface BuyLike {
  txId: string;
  assetId: string;
  date: string; // YYYY-MM-DD (วันที่ซื้อ)
  amountThb: DecInput;
}

export interface CycleMatch {
  cycleDate: string;
  key: string;
  status: "done" | "missed" | "upcoming";
  txId: string | null;
}

/** จับคู่การซื้อจริง (เช่น จาก Dime) กับรอบ: ซื้อสินทรัพย์เดียวกันภายใน [รอบ, รอบ+graceDays] ; 1 ซื้อ = 1 รอบ */
export function matchCycles(plan: PlanLike & { id: string; assetId: string }, buys: BuyLike[], today: string, graceDays = 3): CycleMatch[] {
  const dates = cycleDates(plan, addDays(today, 400)); // ใช้หาทั้งรอบที่ผ่านแล้วและรอบถัดไป
  const used = new Set<string>();
  const mine = buys.filter((b) => b.assetId === plan.assetId).sort((a, b) => a.date.localeCompare(b.date));
  return dates.map((cycleDate) => {
    const key = `dca:${plan.id}:${cycleDate}`;
    const hit = mine.find((b) => !used.has(b.txId) && b.date >= cycleDate && b.date <= addDays(cycleDate, graceDays));
    if (hit) {
      used.add(hit.txId);
      return { cycleDate, key, status: "done" as const, txId: hit.txId };
    }
    if (addDays(cycleDate, graceDays) < today) return { cycleDate, key, status: "missed" as const, txId: null };
    return { cycleDate, key, status: "upcoming" as const, txId: null };
  }).filter((c, i, arr) => c.status !== "upcoming" || arr.findIndex((x) => x.status === "upcoming") === i);
}
function addDays(s: string, n: number) {
  return iso(new Date(utc(s).getTime() + n * 86_400_000));
}
