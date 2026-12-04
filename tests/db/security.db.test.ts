import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, asUser, createUser, PgStore, resetData } from "./pgStore";
import type { TxDraftInput } from "../../src/lib/schemas";
import { submitTransaction } from "../../src/lib/service/ledgerService";

let A: { id: string; portfolioId: string };
let B: { id: string; portfolioId: string };
let assetA: string, txA: string;

// ตารางที่มี user_id (เป็นของผู้ใช้) — ต้องมีข้อมูลของ A อย่างน้อย 1 แถว และ B มองไม่เห็น
const USER_TABLES = [
  "portfolios", "cost_method_changes", "assets", "import_batches", "transactions", "corporate_actions", "lots",
  "lot_allocations", "manual_quotes", "reconciliations", "dca_plans", "goals", "watchlist", "journal_entries",
  "screener_presets", "alert_rules", "alerts", "signals", "backtests",
];

beforeAll(async () => {
  await resetData();
  A = await createUser("a@sec.dev");
  B = await createUser("b@sec.dev");
  const r = await submitTransaction(new PgStore(A.id), A.portfolioId,
    { type: "buy", executedAt: "2025-01-02T00:00:00Z", symbol: "NVDA", quantity: "1", price: "100", fxRate: "30", settleCurrency: "THB" } as TxDraftInput, crypto.randomUUID());
  if (!r.ok) throw new Error("seed failed");
  txA = r.txId;
  const s = await submitTransaction(new PgStore(A.id), A.portfolioId,
    { type: "sell", executedAt: "2025-01-03T00:00:00Z", symbol: "NVDA", quantity: "0.5", price: "110", fxRate: "30", settleCurrency: "THB" } as TxDraftInput, crypto.randomUUID());
  if (!s.ok) throw new Error("seed sell failed");
  assetA = (await admin.query("select id from assets where user_id=$1", [A.id])).rows[0].id;
  // เติมข้อมูลของ A ในทุกตารางผ่านสิทธิ์ superuser
  const x = (sql: string, p: unknown[] = []) => admin.query(sql, p);
  await x("insert into cost_method_changes (user_id, portfolio_id, from_method, to_method) values ($1,$2,'WAC','FIFO')", [A.id, A.portfolioId]);
  await x("insert into import_batches (user_id, portfolio_id, source) values ($1,$2,'csv_template')", [A.id, A.portfolioId]);
  await x("insert into corporate_actions (user_id, portfolio_id, action_type, asset_id, ratio_new, ratio_old, effective_at, idempotency_key) values ($1,$2,'split',$3,2,1,'2025-02-01','ca-a')", [A.id, A.portfolioId, assetA]);
  await x("insert into manual_quotes (user_id, kind, symbol, value) values ($1,'price','NVDA',120)", [A.id]);
  await x("insert into reconciliations (user_id, portfolio_id, items) values ($1,$2,'[]')", [A.id, A.portfolioId]);
  await x("insert into dca_plans (user_id, portfolio_id, asset_id, name, amount_thb, frequency, start_date) values ($1,$2,$3,'p',500,'monthly','2025-01-01')", [A.id, A.portfolioId, assetA]);
  await x("insert into goals (user_id, name, target_amount_thb) values ($1,'g',1000)", [A.id]);
  await x("insert into watchlist (user_id, symbol) values ($1,'AAPL')", [A.id]);
  await x("insert into journal_entries (user_id, asset_id, reason) values ($1,$2,'r')", [A.id, assetA]);
  await x("insert into screener_presets (user_id, name, universe, weights) values ($1,'s','SP500','{}')", [A.id]);
  await x("insert into alert_rules (user_id, kind) values ($1,'price')", [A.id]);
  await x("insert into alerts (user_id, title) values ($1,'t')", [A.id]);
  await x("insert into signals (user_id, asset_id, rule, payload, data_as_of) values ($1,$2,'r','{}',now())", [A.id, assetA]);
  await x("insert into backtests (user_id, params) values ($1,'{}')", [A.id]);
  await x("insert into price_cache (symbol, price_date, close, source, data_class) values ('NVDA','2025-01-02',100,'test','end_of_day')");
});
afterAll(async () => { await admin.end(); });

const count = (uid: string, table: string) => asUser(uid, async (q) => Number((await q(`select count(*)::int c from public.${table}`)).rows[0].c));

describe("S01 SELECT: ผู้ใช้ B มองไม่เห็นข้อมูลของ A ในทุกตาราง", () => {
  for (const t of USER_TABLES) {
    it(t, async () => {
      expect(await count(A.id, t), `A ต้องเห็นข้อมูลของตัวเองใน ${t}`).toBeGreaterThan(0);
      expect(await count(B.id, t)).toBe(t === "portfolios" || t === "assets" ? (t === "portfolios" ? 1 : 0) : 0);
    });
  }
  it("profiles", async () => {
    expect(await asUser(B.id, async (q) => (await q("select id from profiles")).rows.map((r) => r.id))).toEqual([B.id]);
  });
  it("audit_log: B เห็นเฉพาะของตัวเอง", async () => {
    const rows = await asUser(B.id, async (q) => (await q("select owner_id from audit_log")).rows);
    expect(rows.every((r) => r.owner_id === B.id)).toBe(true);
    expect(await count(A.id, "audit_log")).toBeGreaterThan(0);
  });
});

describe("S02 INSERT: ใส่ข้อมูลในนามผู้อื่นไม่ได้", () => {
  const cases: [string, string, unknown[]][] = [
    ["assets", "insert into assets (user_id, symbol) values ($1, 'EVIL')", [undefined]],
    ["goals", "insert into goals (user_id, name, target_amount_thb) values ($1,'x',1)", [undefined]],
    ["watchlist", "insert into watchlist (user_id, symbol) values ($1,'EVIL')", [undefined]],
    ["manual_quotes", "insert into manual_quotes (user_id, kind, symbol, value) values ($1,'price','X',1)", [undefined]],
    ["alert_rules", "insert into alert_rules (user_id, kind) values ($1,'x')", [undefined]],
    ["backtests", "insert into backtests (user_id, params) values ($1,'{}')", [undefined]],
  ];
  for (const [t, sql] of cases)
    it(t, async () => { await expect(asUser(B.id, (q) => q(sql, [A.id]))).rejects.toThrow(/row-level security/); });
  it("dca_plans: B ผูกกับพอร์ต/หุ้นของ A ไม่ได้ (trigger ตรวจ reference)", async () => {
    await expect(asUser(B.id, (q) => q("insert into dca_plans (user_id, portfolio_id, asset_id, name, amount_thb, frequency, start_date) values ($1,$2,$3,'x',1,'monthly','2025-01-01')", [B.id, A.portfolioId, assetA]))).rejects.toThrow(/forbidden/);
  });
  it("journal_entries: B อ้างอิง asset ของ A ไม่ได้", async () => {
    await expect(asUser(B.id, (q) => q("insert into journal_entries (user_id, asset_id, reason) values ($1,$2,'x')", [B.id, assetA]))).rejects.toThrow(/forbidden_asset/);
  });
});

describe("S03 UPDATE / DELETE ข้ามผู้ใช้ไม่ได้", () => {
  for (const [t, set] of [["assets", "name='hacked'"], ["goals", "name='hacked'"], ["watchlist", "symbol='HACK'"], ["manual_quotes", "value=1"], ["alert_rules", "kind='hack'"], ["alerts", "title='hack'"], ["backtests", "params='{}'"]] as const) {
    it(`${t}: update/delete กระทบ 0 แถว`, async () => {
      expect(await asUser(B.id, async (q) => (await q(`update public.${t} set ${set}`)).rowCount)).toBe(0);
      expect(await asUser(B.id, async (q) => (await q(`delete from public.${t}`)).rowCount)).toBe(0);
    });
  }
  it("ข้อมูลของ A ยังอยู่ครบ", async () => {
    expect((await admin.query("select name from goals where user_id=$1", [A.id])).rows[0].name).toBe("g");
  });
  it("โอนความเป็นเจ้าของ (เปลี่ยน user_id เป็นของผู้อื่น) ไม่ได้", async () => {
    await expect(asUser(A.id, (q) => q("update goals set user_id=$1", [B.id]))).rejects.toThrow(/row-level security/);
  });
});

describe("S04 ตาราง ledger: ห้ามเขียนตรง แม้เป็นข้อมูลของตัวเอง", () => {
  it("transactions insert/update/delete ถูกปฏิเสธ", async () => {
    await expect(asUser(A.id, (q) => q("insert into transactions (portfolio_id, type, executed_at, amount, currency, idempotency_key) values ($1,'deposit',now(),1,'THB','x')", [A.portfolioId]))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("update transactions set price=1 where id=$1", [txA]))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("delete from transactions where id=$1", [txA]))).rejects.toThrow(/permission denied/);
  });
  for (const t of ["lots", "lot_allocations", "corporate_actions", "reconciliations", "import_batches", "cost_method_changes"])
    it(`${t}: เขียนตรงไม่ได้`, async () => { await expect(asUser(A.id, (q) => q(`delete from ${t}`))).rejects.toThrow(/permission denied/); });
  it("แก้ cost_method / ledger_version ของพอร์ตตรง ๆ ไม่ได้ (แก้ได้เฉพาะชื่อ)", async () => {
    await expect(asUser(A.id, (q) => q("update portfolios set cost_method='FIFO'"))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("update portfolios set ledger_version=999"))).rejects.toThrow(/permission denied/);
    expect(await asUser(A.id, async (q) => (await q("update portfolios set name='ใหม่' where id=$1", [A.portfolioId])).rowCount)).toBe(1);
  });
  it("audit_log เขียน/แก้/ลบไม่ได้", async () => {
    await expect(asUser(A.id, (q) => q("insert into audit_log (table_name, record_id, action) values ('x','y','INSERT')"))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("delete from audit_log"))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("update audit_log set old_data='{}'"))).rejects.toThrow(/permission denied/);
  });
  it("ข้อมูลตลาดร่วม: อ่านได้ เขียนไม่ได้", async () => {
    expect(await count(B.id, "price_cache")).toBe(1);
    await expect(asUser(B.id, (q) => q("insert into price_cache (symbol, price_date, close, source, data_class) values ('X','2025-01-01',1,'x','delayed')"))).rejects.toThrow(/permission denied/);
    await expect(asUser(B.id, (q) => q("delete from price_cache"))).rejects.toThrow(/permission denied/);
  });
});

describe("S05 RPC: เรียกข้ามผู้ใช้ไม่ได้", () => {
  const apply = (uid: string | null, portfolio: string, ops: unknown[] = []) =>
    asUser(uid, (q) => q("select ledger_apply($1,0,$2::jsonb,'[]','[]')", [portfolio, JSON.stringify(ops)]));
  it("ledger_apply บนพอร์ตของ A โดย B", async () => { await expect(apply(B.id, A.portfolioId)).rejects.toThrow(/forbidden_portfolio/); });
  it("ledger_apply แก้ transaction ของ A โดย B ผ่านพอร์ตของ B", async () => {
    await expect(apply(B.id, B.portfolioId, [{ table: "transactions", op: "soft_delete", id: txA }])).rejects.toThrow(/not_found/);
    expect((await admin.query("select deleted_at from transactions where id=$1", [txA])).rows[0].deleted_at).toBeNull();
  });
  it("set_cost_method / validate_no_negative_shares / ledger_load บนพอร์ตของ A โดย B", async () => {
    await expect(asUser(B.id, (q) => q("select set_cost_method($1,0,'FIFO','{}','[]','[]')", [A.portfolioId]))).rejects.toThrow(/forbidden_portfolio/);
    await expect(asUser(B.id, (q) => q("select validate_no_negative_shares($1)", [A.portfolioId]))).rejects.toThrow(/forbidden_portfolio/);
    await expect(asUser(B.id, (q) => q("select ledger_load($1)", [A.portfolioId]))).rejects.toThrow(/forbidden_portfolio/);
  });
  it("B ใช้ asset ของ A ในพอร์ตตัวเองไม่ได้ (forbidden_asset)", async () => {
    const op = { table: "transactions", op: "insert", data: { type: "buy", executed_at: "2025-01-02T00:00:00Z", asset_id: assetA, quantity: "1", price: "1", fx_rate: "1", settle_currency: "THB", idempotency_key: "x" } };
    await expect(apply(B.id, B.portfolioId, [op])).rejects.toThrow(/forbidden_asset/);
    expect((await admin.query("select 1 from transactions where portfolio_id=$1", [B.portfolioId])).rowCount).toBe(0);
  });
  it("ไม่ล็อกอิน (auth.uid() เป็น null) -> ปฏิเสธ", async () => {
    await expect(apply(null, A.portfolioId)).rejects.toThrow(/not_authenticated/);
    await expect(asUser(null, (q) => q("select ledger_load($1)", [A.portfolioId]))).rejects.toThrow(/not_authenticated/);
  });
  it("role anon เรียก RPC / อ่านตารางไม่ได้เลย", async () => {
    await expect(asUser(null, (q) => q("select ledger_load($1)", [A.portfolioId]), "anon")).rejects.toThrow(/permission denied/);
    await expect(asUser(null, (q) => q("select ledger_apply($1,0,'[]','[]','[]')", [A.portfolioId]), "anon")).rejects.toThrow(/permission denied/);
    for (const t of [...USER_TABLES, "profiles", "audit_log", "price_cache"])
      await expect(asUser(null, (q) => q(`select 1 from public.${t}`), "anon")).rejects.toThrow(/permission denied/);
  });
  it("ฟังก์ชันภายใน (_replace_derived, assert_assets_owned, trigger functions) ผู้ใช้เรียกตรงไม่ได้", async () => {
    await expect(asUser(A.id, (q) => q("select _replace_derived($1,'[]','[]')", [A.portfolioId]))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("select assert_assets_owned(array[]::uuid[])"))).rejects.toThrow(/permission denied/);
    await expect(asUser(A.id, (q) => q("select audit_row()"))).rejects.toThrow(/permission denied/);
  });
});

describe("S06 SECURITY DEFINER ทุกตัวต้องตรวจ auth.uid()", () => {
  it("ฟังก์ชันที่ผู้ใช้เรียกได้ + เป็น SECURITY DEFINER ต้องอ้าง auth.uid() ในโค้ด; ที่เหลือต้องไม่เปิดให้ authenticated/anon", async () => {
    const { rows } = await admin.query(`
      select p.proname, p.prosrc, p.prorettype::regtype::text as ret,
             has_function_privilege('authenticated', p.oid, 'execute') as auth_exec,
             has_function_privilege('anon', p.oid, 'execute') as anon_exec
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef`);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const f of rows) {
      expect(f.anon_exec, `${f.proname} ต้องไม่ให้ anon เรียก`).toBe(false);
      if (f.auth_exec) expect(f.prosrc, `${f.proname} เปิดให้ผู้ใช้เรียกแต่ไม่ตรวจ auth.uid()`).toMatch(/auth\.uid\(\)/);
    }
  });
  it("ทุกฟังก์ชันใน public ตั้ง search_path (กัน search_path hijack) เมื่อเป็น SECURITY DEFINER", async () => {
    const { rows } = await admin.query(`select p.proname, p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef`);
    for (const f of rows) expect(JSON.stringify(f.proconfig), f.proname).toMatch(/search_path/);
  });
  it("ทุกตารางใน public เปิด RLS", async () => {
    const { rows } = await admin.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`);
    expect(rows).toEqual([]);
  });
});

describe("S07 Storage: bucket statements เป็น private และแยกโฟลเดอร์ตาม user (ทดสอบกับ shim ของ Storage)", () => {
  it("bucket ไม่ public", async () => {
    expect((await admin.query("select public from storage.buckets where id='statements'")).rows).toEqual([{ public: false }]);
  });
  it("อัปโหลดได้เฉพาะ path ที่ขึ้นต้นด้วย user_id ของตัวเอง และอ่านของคนอื่นไม่ได้", async () => {
    await asUser(A.id, (q) => q("insert into storage.objects (bucket_id, name) values ('statements', $1)", [`${A.id}/jan.csv`]));
    await expect(asUser(A.id, (q) => q("insert into storage.objects (bucket_id, name) values ('statements', $1)", [`${B.id}/evil.csv`]))).rejects.toThrow(/row-level security/);
    expect(await asUser(B.id, async (q) => (await q("select 1 from storage.objects")).rowCount)).toBe(0);
    expect(await asUser(A.id, async (q) => (await q("select 1 from storage.objects")).rowCount)).toBe(1);
    expect(await asUser(B.id, async (q) => (await q("delete from storage.objects")).rowCount)).toBe(0);
  });
});

describe("S08 สิทธิ์ระดับตาราง/ฟังก์ชัน (จำลอง default privileges แบบ Supabase)", () => {
  it("TRUNCATE ข้าม RLS ได้ จึงต้องไม่มีสิทธิ์ (authenticated และ anon)", async () => {
    for (const role of ["authenticated", "anon"])
      for (const t of ["transactions", "lots", "audit_log", "portfolios", "assets", "goals"])
        await expect(asUser(A.id, (q) => q(`truncate public.${t}`), role), `${role} truncate ${t}`).rejects.toThrow(/permission denied/);
    expect(Number((await admin.query("select count(*)::int c from transactions")).rows[0].c)).toBeGreaterThan(0);
  });
  it("ไม่มีสิทธิ์ TRIGGER/REFERENCES บนตารางสำหรับ authenticated", async () => {
    const { rows } = await admin.query(`
      select table_name, privilege_type from information_schema.role_table_grants
      where grantee in ('authenticated','anon') and table_schema='public' and privilege_type in ('TRUNCATE','TRIGGER','REFERENCES')`);
    expect(rows).toEqual([]);
  });
  it("anon ไม่มีสิทธิ์ใด ๆ บนตารางและฟังก์ชันใน public", async () => {
    expect((await admin.query(`select 1 from information_schema.role_table_grants where grantee='anon' and table_schema='public'`)).rowCount).toBe(0);
    const fns = await admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon', p.oid, 'execute')`);
    expect(fns.rows).toEqual([]);
  });
  it("ฟังก์ชันที่ authenticated เรียกได้มีเฉพาะ API ที่ตั้งใจเปิด", async () => {
    const fns = await admin.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(fns.rows.map((r) => r.proname)).toEqual(["ledger_apply", "ledger_load", "set_cost_method", "validate_no_negative_shares"]);
  });
  it("_replace_derived: แม้ถูกเรียกด้วยสิทธิ์ที่เหนือกว่า ก็ต้องปฏิเสธพอร์ตของผู้อื่น", async () => {
    await expect(asUser(B.id, (q) => q("select _replace_derived($1,'[]','[]')", [A.portfolioId]), "postgres")).rejects.toThrow(/forbidden_portfolio/);
    expect(Number((await admin.query("select count(*)::int c from lots where portfolio_id=$1", [A.portfolioId])).rows[0].c)).toBeGreaterThan(0);
  });
});
