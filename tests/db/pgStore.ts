import pg from "pg";
import { mapDbError, type ApplyArgs, type AssetRow, type LedgerState, type LedgerStore } from "../../src/lib/service/store";
import type { CostMethod } from "../../src/lib/ledger/types";

export const url = () => {
  const u = process.env.TEST_DATABASE_URL;
  if (!u) throw new Error("ไม่พบ TEST_DATABASE_URL — รันด้วย: npm run test:db");
  return u;
};

export const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
export const userPool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 12 });

/** สวมบทผู้ใช้เหมือน PostgREST: SET ROLE authenticated + request.jwt.claims (เฉพาะ transaction นี้) */
export async function asUser<T>(userId: string | null, fn: (q: (sql: string, params?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>, role = "authenticated"): Promise<T> {
  const c = await userPool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [userId ? JSON.stringify({ sub: userId, role }) : ""]);
    const out = await fn((sql, params) => c.query(sql, params));
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function createUser(email: string) {
  const { rows } = await admin.query("insert into auth.users (email) values ($1) returning id", [email]);
  const id: string = rows[0].id;
  const p = await admin.query("select id from portfolios where user_id = $1", [id]);
  return { id, portfolioId: p.rows[0].id as string };
}

/** LedgerStore ที่คุยกับ Postgres ตรง ๆ ในฐานะผู้ใช้หนึ่งคน (ใช้ ledger_load / ledger_apply / set_cost_method ตัวจริง) */
export class PgStore implements LedgerStore {
  constructor(private userId: string) {}
  private async run<T>(fn: Parameters<typeof asUser<T>>[1]): Promise<T> {
    try { return await asUser(this.userId, fn); }
    catch (e) { if (e instanceof Error && !(e as { name: string }).name.startsWith("Store")) throw mapDbError(e.message); throw e; }
  }
  load(portfolioId: string): Promise<LedgerState> {
    return this.run(async (q) => (await q("select ledger_load($1) as s", [portfolioId])).rows[0].s as LedgerState);
  }
  ensureAsset(symbol: string): Promise<AssetRow> {
    return this.run(async (q) => {
      const r = await q(
        `insert into assets (symbol) values ($1) on conflict (user_id, symbol) do update set symbol = excluded.symbol
         returning id, symbol, name, asset_class, currency, sector`, [symbol]);
      return r.rows[0] as AssetRow;
    });
  }
  apply(a: ApplyArgs) {
    return this.run(async (q) => {
      const r = await q("select ledger_apply($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb) as r",
        [a.portfolioId, a.expectedVersion, JSON.stringify(a.ops), JSON.stringify(a.lots), JSON.stringify(a.allocs),
          a.batch ? JSON.stringify(a.batch) : null, a.recon ? JSON.stringify(a.recon) : null]);
      const v = r.rows[0].r as { version: number; inserted: number; updated: number };
      return { version: String(v.version), inserted: v.inserted, updated: v.updated };
    });
  }
  setMethod(a: { portfolioId: string; expectedVersion: string; method: CostMethod; impact: unknown; lots: Record<string, unknown>[]; allocs: Record<string, unknown>[] }) {
    return this.run(async (q) => {
      const r = await q("select set_cost_method($1,$2,$3::cost_method,$4::jsonb,$5::jsonb,$6::jsonb) as r",
        [a.portfolioId, a.expectedVersion, a.method, JSON.stringify(a.impact), JSON.stringify(a.lots), JSON.stringify(a.allocs)]);
      return { version: String(r.rows[0].r.version) };
    });
  }
}

export async function resetData() {
  await admin.query("truncate auth.users cascade");
  await admin.query("truncate audit_log, job_runs, price_cache, fx_rates restart identity cascade");
  await admin.query("delete from storage.objects");
}
