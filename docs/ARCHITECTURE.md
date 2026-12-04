# สถาปัตยกรรม

```
Browser (มือถือ/เดสก์ท็อป)
   │  Next.js App Router (Server Components + Server Actions)         ← Vercel
   ▼
 src/app/*  ──►  src/lib/service/ledgerService.ts   (ตรวจ zod → คำนวณ ledger ใหม่ → ปฏิเสธถ้าผิดกติกา)
                    │   ใช้ src/lib/ledger/engine.ts (decimal.js, WAC/FIFO, split, FX)
                    ▼
            LedgerStore (interface)
              ├─ SupabaseStore  (production: JWT ผู้ใช้ → RLS)
              └─ PgStore        (เฉพาะ integration test)
                    ▼
        Supabase Postgres:  ledger_load / ledger_apply / set_cost_method (RPC)
                            • row lock พอร์ต + version check  • validate_no_negative_shares
                            • audit trigger  • RLS ทุกตาราง

GitHub Actions (ทุกวัน) ──POST + Bearer CRON_SECRET──► /api/cron/keepalive ──service role──► job_runs
```

## หลักการ
- **ธุรกรรมคือแหล่งข้อมูลหลัก** (`transactions`, `corporate_actions`). `lots` และ `lot_allocations` เป็นข้อมูลที่ "คำนวณจาก ledger" และถูกแทนที่ทั้งชุดในทุกการเปลี่ยนแปลง จึงไม่มีทางเพี้ยนสะสม
- **ทุกการเขียนผ่าน RPC เดียว** (`ledger_apply`) ใน transaction เดียว: lock พอร์ต → ตรวจ version → เขียนรายการ → ตรวจหุ้นไม่ติดลบ (SQL) → แทนที่ lots → เพิ่ม version ผู้ใช้ไม่มีสิทธิ์ DML ตรงบนตาราง ledger
- **ตรวจสองชั้น**: TypeScript (ข้อความ error ภาษาไทยก่อนส่ง) และ SQL (ด่านสุดท้าย แม้ใครเรียก RPC ตรง ๆ)
- **numeric เป็น string ตลอดทาง**: `ledger_load` cast เป็น text ใน SQL → `dec()` ทันที (PostgREST ปกติส่ง number ซึ่งเสียความแม่นยำ)
- **Idempotency**: unique `(portfolio_id, idempotency_key)`; ฟอร์ม = UUID ต่อการกด; import = sha256 ของรายการ + ลำดับซ้ำในไฟล์; DCA (เฟส 2) = `dca:<plan>:<วันที่รอบ>`

## งานตามรอบ: เหตุผลที่เลือก
| ตัวเลือก | ข้อดี | ข้อเสีย |
|---|---|---|
| Vercel Cron | ตั้งค่าง่าย | ความถี่แผนฟรีจำกัด (เอกสารที่ค้นได้ไม่ระบุตัวเลข จึงไม่ยืนยัน/ไม่พึ่ง) |
| Supabase pg_cron + Edge Functions | อยู่ใน DB เดียวกัน, ถี่ได้ | ต้องดูแล Edge Function แยก (เหมาะกับงานดึงราคา เฟส 2) |
| **GitHub Actions (เลือกใช้เฟส 1)** | ฟรี, ตั้งเวลาได้ ≥ 5 นาที, เห็นประวัติรัน, ไม่ผูกกับ Vercel | เวลารันอาจคลาดเคลื่อนได้หลายนาที |

เฟส 1 มีงานเดียวคือ keepalive (กัน pause + บันทึก `job_runs`) เฟส 2 จะเพิ่มงานดึงราคา/FX โดยใช้ GitHub Actions เรียก endpoint เดียวกันนี้ (ตรวจ secret) และ/หรือ `pg_cron`

## โครงสร้างโฟลเดอร์
```
supabase/migrations/   0001 schema • 0002 RLS+audit+storage • 0003 RPC • 0004 ledger_load + guards
src/lib/money.ts       Decimal กลาง (precision 40, ปัดเศษเฉพาะแสดงผล/บันทึก)
src/lib/ledger/        engine, pnl (แยกกำไรหุ้น/FX), reconcile, methodChange, view
src/lib/import/        parser แบบ adapter (csv_template พร้อมใช้; Dime รอไฟล์ตัวอย่าง), hash/idempotency
src/lib/service/       ledgerService (orchestration), store interface, supabaseStore
src/app/               หน้าจอ + server actions
tests/unit | db | e2e
```
