import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, asUser, createUser, userPool } from "./pgStore";
import { generateDcaReminders, type AlertSink } from "../../src/lib/jobs/dcaReminders";

let a: { id: string; portfolioId: string }, b: { id: string; portfolioId: string };
let assetA: string, assetB: string;

beforeAll(async () => {
  a = await createUser(`p2a-${Date.now()}@t.test`);
  b = await createUser(`p2b-${Date.now()}@t.test`);
  assetA = (await admin.query("insert into assets (user_id, symbol) values ($1,'NVDA') returning id", [a.id])).rows[0].id;
  assetB = (await admin.query("insert into assets (user_id, symbol) values ($1,'AAPL') returning id", [b.id])).rows[0].id;
});
afterAll(async () => { await userPool.end(); await admin.end(); });

const denied = async (fn: () => Promise<unknown>) => { await expect(fn()).rejects.toThrow(/permission denied|row-level security|forbidden|violates/i); };

describe("F01-F04 สิทธิ์ข้อมูลตลาด/โควตา/alert", () => {
  it("F01 insert_alert_once: เรียกซ้ำ 3 ครั้ง = 1 แถว (idempotent)", async () => {
    const r: boolean[] = [];
    for (let i = 0; i < 3; i++) r.push((await admin.query("select insert_alert_once($1,'k1','dca_due','t','b') as r", [a.id])).rows[0].r);
    expect(r).toEqual([true, false, false]);
    expect((await admin.query("select count(*)::int c from alerts where user_id=$1 and dedupe_key='k1'", [a.id])).rows[0].c).toBe(1);
  });
  it("F02 ผู้ใช้เรียก insert_alert_once / bump_provider_usage ไม่ได้", async () => {
    await denied(() => asUser(a.id, (q) => q("select insert_alert_once($1,'x','k','t','b')", [b.id])));
    await denied(() => asUser(a.id, (q) => q("select bump_provider_usage('twelvedata', current_date, 1)")));
  });
  it("F03 ผู้ใช้เขียน price_cache/fx_rates/calendar_events/provider_usage ไม่ได้ แต่อ่านข้อมูลตลาดได้", async () => {
    await denied(() => asUser(a.id, (q) => q("insert into price_cache (symbol, price_date, close, source, data_class) values ('X', current_date, 1, 's', 'end_of_day')")));
    await denied(() => asUser(a.id, (q) => q("insert into calendar_events (kind, event_date, source) values ('fomc', current_date, 's')")));
    await denied(() => asUser(a.id, (q) => q("select * from provider_usage")));
    await admin.query("insert into price_cache (symbol, price_date, close, source, data_class) values ('NVDA','2026-01-09',100,'t','end_of_day') on conflict do nothing");
    const r = await asUser(a.id, (q) => q("select count(*)::int c from price_cache where symbol='NVDA'"));
    expect(r.rows[0].c).toBeGreaterThan(0);
  });
  it("F04 bump_provider_usage สะสมถูกต้อง (service)", async () => {
    await admin.query("select bump_provider_usage('twelvedata','2026-01-09',3)");
    const r = await admin.query("select bump_provider_usage('twelvedata','2026-01-09',2) as n");
    expect(r.rows[0].n).toBe(5);
  });
  it("F05 anon อ่านข้อมูลตลาดไม่ได้", async () => {
    await denied(() => asUser(null, (q) => q("select * from price_cache"), "anon"));
  });
});

describe("F10-F14 allocation_targets / alerts แยกผู้ใช้", () => {
  it("F10 ผู้ใช้ A เพิ่มเป้าหมายของตัวเองได้; B มองไม่เห็น", async () => {
    await asUser(a.id, (q) => q("insert into allocation_targets (portfolio_id, asset_id, target_pct) values ($1,$2,60)", [a.portfolioId, assetA]));
    const r = await asUser(b.id, (q) => q("select * from allocation_targets"));
    expect(r.rows).toHaveLength(0);
  });
  it("F11 A อ้าง asset ของ B ไม่ได้", async () => {
    await denied(() => asUser(a.id, (q) => q("insert into allocation_targets (portfolio_id, asset_id, target_pct) values ($1,$2,40)", [a.portfolioId, assetB])));
  });
  it("F12 เปอร์เซ็นต์นอก 0-100 ถูกปฏิเสธ", async () => {
    await denied(() => asUser(a.id, (q) => q("insert into allocation_targets (portfolio_id, asset_id, target_pct) values ($1,$2,101)", [a.portfolioId, assetA])));
  });
  it("F13 B ไม่เห็น alert ของ A และอ่านได้เฉพาะของตัวเอง", async () => {
    const r = await asUser(b.id, (q) => q("select * from alerts"));
    expect(r.rows).toHaveLength(0);
  });
  it("F14 watchlist: ทิศทางผิดค่าถูกปฏิเสธ", async () => {
    await denied(() => asUser(a.id, (q) => q("insert into watchlist (symbol, target_price, target_direction) values ('NVDA', 1, 'sideways')")));
  });
});

describe("F20-F22 งาน DCA reminder รันซ้ำ (idempotency)", () => {
  const sink = (): AlertSink => ({
    async insertOnce(userId, key, kind, title, body) {
      return (await admin.query("select insert_alert_once($1,$2,$3,$4,$5) as r", [userId, key, kind, title, body])).rows[0].r;
    },
  });
  it("F20 รันงานเดียวกัน 3 ครั้ง ได้ alert ครบ 1 อัน/รอบ", async () => {
    const plan = { id: "plan-F20", userId: a.id, name: "NVDA รายสัปดาห์", symbol: "NVDA", amountThb: "500", frequency: "weekly" as const, startDate: "2026-02-02" };
    const r1 = await generateDcaReminders([plan], sink(), "2026-02-02", 2);
    const r2 = await generateDcaReminders([plan], sink(), "2026-02-02", 2);
    const r3 = await generateDcaReminders([plan], sink(), "2026-02-03", 2);
    expect(r1).toEqual({ created: 1, skipped: 0 });
    expect(r2).toEqual({ created: 0, skipped: 1 });
    expect(r3).toEqual({ created: 0, skipped: 0 }); // 02-03..02-05 ไม่มีรอบ
    expect((await admin.query("select count(*)::int c from alerts where dedupe_key='dca:plan-F20:2026-02-02'")).rows[0].c).toBe(1);
  });
  it("F21 รอบถัดไปสร้างใหม่ได้ตามปกติ", async () => {
    const plan = { id: "plan-F20", userId: a.id, name: "NVDA รายสัปดาห์", symbol: "NVDA", amountThb: "500", frequency: "weekly" as const, startDate: "2026-02-02" };
    expect(await generateDcaReminders([plan], sink(), "2026-02-09", 0)).toEqual({ created: 1, skipped: 0 });
  });
  it("F22 แผนของสองผู้ใช้ key แยกกัน ไม่ชนกัน", async () => {
    const mk = (u: string) => ({ id: "same-plan-id", userId: u, name: "x", symbol: "S", amountThb: "1", frequency: "weekly" as const, startDate: "2026-03-02" });
    expect(await generateDcaReminders([mk(a.id), mk(b.id)], sink(), "2026-03-02", 0)).toEqual({ created: 2, skipped: 0 });
  });
});
