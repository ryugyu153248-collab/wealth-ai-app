# WEALTH AI — วางแผนการลงทุนหุ้น/ETF สหรัฐแบบ DCA

เว็บแอป Next.js + Supabase + Vercel สำหรับบันทึกการลงทุน คิดต้นทุน WAC/FIFO แยกกำไรจากหุ้นและค่าเงิน นำเข้าข้อมูลจาก Dime! (ผ่านไฟล์) และกระทบยอด
**สถานะ: เฟส 1 (MVP)** — ดู [docs/PHASE1_REPORT.md](docs/PHASE1_REPORT.md)

## ตั้งค่าครั้งแรก (ต้องทำเอง)

### 1) Supabase
1. สร้างโปรเจกต์ใหม่ที่ https://supabase.com/dashboard (แผน Free)
2. ตั้งรหัสผ่านฐานข้อมูล แล้วรัน migration (เลือกวิธีใดวิธีหนึ่ง)
   - **SQL Editor**: เปิดไฟล์ใน `supabase/migrations/` ตามลำดับ `0001` → `0004` วางแล้วกด Run ทีละไฟล์
   - **CLI**: `npx supabase login && npx supabase link --project-ref <ref> && npx supabase db push`
3. Authentication → Providers → Email: ตัดสินใจเรื่อง "Confirm email"
   (ใช้คนเดียว: ปิดได้เพื่อความง่าย; ถ้าเปิด ต้องกดลิงก์ยืนยันในอีเมลก่อนเข้าสู่ระบบ)
4. Project Settings → API: คัดลอก `Project URL`, `anon/publishable key`, `service_role key`
5. ตรวจว่ามี bucket **statements** (Private) ใน Storage — migration `0002` สร้างให้แล้ว

### 2) Environment variables
คัดลอก `.env.example` เป็น `.env.local` แล้วกรอกค่า (ห้าม commit ไฟล์นี้)
`CRON_SECRET` สร้างด้วย `openssl rand -hex 32`

### 3) รันในเครื่อง
```bash
npm install
npm run dev        # http://localhost:3000
```

### 4) GitHub + Vercel
1. สร้าง repo ว่างบน GitHub แล้ว `git remote add origin <url> && git push -u origin main`
2. Vercel → Add New Project → Import repo → ใส่ Environment Variables 4 ตัวจาก `.env.example`
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`)
3. หลัง deploy ครั้งแรก: Supabase → Authentication → URL Configuration → ใส่โดเมน Vercel เป็น Site URL

### 5) งานตามรอบ (กัน Supabase Free ถูก pause)
Supabase Free pause โปรเจกต์ที่แทบไม่มี activity ใน 7 วัน (ยืนยันจากเอกสาร Supabase) จึงมีงาน `keepalive` ทุกวันผ่าน **GitHub Actions** (ฟรี)
GitHub repo → Settings → Secrets and variables → Actions → เพิ่ม `APP_URL` (เช่น `https://wealth-ai.vercel.app`) และ `CRON_SECRET` (ค่าเดียวกับใน Vercel)
ทดสอบ: แท็บ Actions → keepalive → Run workflow

## คำสั่งทดสอบ
| คำสั่ง | ทำอะไร |
|---|---|
| `npm run lint` | ตรวจ TypeScript |
| `npm test` | unit test สูตรการเงิน/parser/zod/ความปลอดภัยฝั่งโค้ด (ไม่ต้องใช้ DB) |
| `npm run test:db` | integration + security test กับ PostgreSQL จริง (สร้าง cluster ชั่วคราวเอง ต้องมี PostgreSQL ติดตั้ง) หรือกำหนด `TEST_DATABASE_URL` |
| `npx playwright test` | smoke test (build + start แอปเอง) |
| `E2E_BASE_URL=… E2E_EMAIL=… E2E_PASSWORD=… npx playwright test` | E2E flow หลัก (ต้องมี Supabase จริง + บัญชีทดสอบ) |
| `npm run build && npm run scan:bundle` | build แล้วสแกน client bundle หา service_role key/secret |

ทดสอบกับ Supabase local stack เต็มรูปแบบ (ต้องมี Docker): `npx supabase start` แล้วใช้ URL/keys ที่ได้ใน `.env.local`
และรัน DB test ด้วย `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run test:db`
