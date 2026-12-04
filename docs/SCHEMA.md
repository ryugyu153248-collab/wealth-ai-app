# Schema

ไฟล์: `supabase/migrations/0001..0004`. ตัวเลขทั้งหมดเป็น `numeric(38,12)`.

| ตาราง | หมายเหตุ |
|---|---|
| profiles, portfolios, cost_method_changes | portfolios.ledger_version ใช้ lock + optimistic concurrency; สร้างพอร์ตหลักอัตโนมัติเมื่อสมัคร (trigger) |
| assets | unique(user_id, symbol); `asset_class` เป็น enum เพิ่มค่าได้ (`alter type asset_class add value 'thai_stock'`) |
| transactions | ledger หลัก, soft delete, unique(portfolio_id, idempotency_key), CHECK รูปทรงแต่ละประเภท |
| corporate_actions | split / reverse_split / symbol_change |
| lots, lot_allocations | **derived** จาก ledger (แทนที่ทั้งชุดทุกครั้ง) |
| import_batches, reconciliations | ประวัตินำเข้า/กระทบยอด |
| fx_rates, price_cache, fundamentals_cache, news_cache, job_runs | ข้อมูลตลาด/ระบบ: ผู้ใช้อ่านได้ เขียนไม่ได้ (service role) |
| manual_quotes | ราคา/FX ที่ผู้ใช้กรอกเอง (เฟส 1) |
| dca_plans, goals, watchlist, journal_entries, screener_presets, alert_rules, alerts, signals, backtests | โครงสำหรับเฟส 2–4 (มี RLS แล้ว ยังไม่มี UI) |
| audit_log | trigger SECURITY DEFINER; ผู้ใช้อ่านของตัวเองได้อย่างเดียว |

เพิ่มสินทรัพย์ชนิดใหม่: เพิ่มค่า enum + ใช้ตาราง `assets`/`transactions` เดิม (สกุลเงิน/ตลาดอยู่ที่ `assets.currency/exchange`)

**สิทธิ์**: `anon` ไม่มีสิทธิ์ใด ๆ; `authenticated` ไม่มี TRUNCATE/TRIGGER/REFERENCES; ไม่มี DML ตรงบนตาราง ledger; เรียกได้เฉพาะ RPC 4 ตัว (`ledger_apply`, `ledger_load`, `set_cost_method`, `validate_no_negative_shares`) — มีเทสต์ตรวจ
