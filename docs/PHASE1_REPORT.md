# รายงานเฟส 1 (MVP)

## ฟีเจอร์ที่ทำแล้ว (ใช้งานได้ตั้งแต่ UI → Server → DB)
- Auth (อีเมล+รหัสผ่าน), RLS ทุกตาราง, พอร์ตหลักสร้างอัตโนมัติ
- ธุรกรรม: ซื้อ ขาย ปันผล ภาษี ค่าธรรมเนียม แลกเงิน ฝาก ถอน ปรับยอดหุ้น/เงินสด — เพิ่ม/แก้/ลบ (soft delete)/กู้คืน, เศษหุ้น 12 ตำแหน่ง
- Cost basis WAC/FIFO: ดูผลกระทบก่อนยืนยัน → คำนวณ ledger ใหม่ทั้งหมด → บันทึกประวัติ (หุ้น/เงินสดเท่าเดิม ตรวจโดยระบบ)
- แยกกำไรหุ้น/ค่าเงิน/ค่าธรรมเนียม (unrealized + realized) พร้อมกราฟแท่งซ้อน
- Corporate actions: Split, Reverse Split, Symbol Change
- Dime Import: **CSV template** (parser แบบ adapter) + หน้า preview (แถวใหม่/ซ้ำ/ผิดพลาด/ทำให้ ledger ผิด), idempotent, เก็บไฟล์ต้นฉบับใน Storage private
- กระทบยอดกับแอป Dime! (หุ้น+เงินสด) + ปรับยอดพร้อมเหตุผล
- Audit log (DB trigger) + หน้าประวัติ + ย้อนค่าเดิมของรายการ
- หน้าพอร์ตหลัก mobile-first, ราคา/FX **กรอกเอง** (ติดป้าย + เวลา + เตือนเมื่อเก่า > 3 วัน; ไม่มีราคา = "ไม่มีข้อมูล")
- งานตามรอบ keepalive (GitHub Actions → endpoint ตรวจ secret → job_runs)

## ผลเทสต์ที่ "รันจริง" (รันเมื่อจบเฟส)
| ชุด | คำสั่ง | ผล |
|---|---|---|
| TypeScript | `npm run lint` | ผ่าน |
| Unit (สูตร/parser/zod/ความปลอดภัยโค้ด) | `npm test` | **70 / 70 ผ่าน** |
| Integration + Security กับ PostgreSQL 16 จริง | `npm run test:db` | **86 / 86 ผ่าน** (ledger 21, security 65) รันซ้ำหลายรอบผลคงที่ |
| Smoke E2E (Playwright, build+start จริง, จอมือถือ) | `npx playwright test` | **4 ผ่าน**, 1 ข้าม (flow หลัก) |
| Build + สแกน client bundle | `npm run build && npm run scan:bundle` | ผ่าน; พิสูจน์แล้วว่าสแกนเนอร์จับ secret ที่ฝังหลอกได้ |

ตัวเลขคำนวณมือกำกับอยู่ในคอมเมนต์ของแต่ละเทสต์ (T01–T23 ใน `tests/unit`) ระหว่างพัฒนามีเทสต์ล้ม 5 ครั้ง แก้ที่โค้ด 3 จุด (zod crash กับค่าไม่ใช่ตัวเลข, RPC ไม่ใส่ default ให้ batch/recon/lot, retry ไม่พอเมื่อชนกัน) และแก้ที่เทสต์ 4 จุดที่ผมคำนวณมือ/คาดผิดเอง (ระบุเหตุผลในประวัติการทำงาน) — ไม่มีการ skip เทสต์

## ครอบคลุมเทสต์ 20+ กรณีตามที่กำหนด
✅ ซื้อหลายครั้ง WAC/FIFO • ขายข้าม lot • เศษหุ้นขายเหลือ 0 พอดี • ค่าธรรมเนียม • FX ต่างกัน (ผลรวมตรง) • ปันผล+ภาษี • split • reverse split • symbol change • แก้/ลบย้อนหลัง • ลบแล้วติดลบถูกปฏิเสธ (ทั้ง TS และ SQL) • เปลี่ยน WAC↔FIFO • import ซ้ำ • key ซ้ำ (แบบ DCA) • ข้อมูลผิดปกติ (ราคา 0/ติดลบ, วันที่อนาคต, FX หาย, ไฟล์ผิดรูปแบบ) • transaction ล้มกลางทาง rollback • ชนกันพร้อมกัน 8 คำสั่ง
⏳ **ยังไม่ทำ (ต้องรอเฟสที่เกี่ยวข้อง)**: API ล่ม/429 + fallback (เฟส 2 ตอนมี adapter ข้อมูลตลาด) • งาน DCA รันซ้ำ (เฟส 2; ตอนนี้ทดสอบเฉพาะ unique key แบบ `dca:<plan>:<วัน>`) • XIRR เทียบ Excel (เฟส 3)

## สิ่งที่ยังไม่ได้ตรวจ / ข้อจำกัด — อ่านก่อนใช้งานจริง
1. **E2E flow หลักยังไม่เคยรัน** (`tests/e2e/main-flow.spec.ts` เขียนไว้แล้ว): เครื่องที่ผมใช้ไม่มี Supabase จริง (Docker daemon เปิดได้ แต่เครือข่ายบล็อกการดึง image ของ Supabase) หน้าที่ต้องล็อกอิน (พอร์ต/รายการ/นำเข้า/กระทบยอด/ตั้งค่า) **ยังไม่เคยถูก render ในเบราว์เซอร์จริง** ตรวจแล้วเฉพาะ: build + typecheck ผ่าน, และ logic ชุดเดียวกับหน้าจอ (`buildPortfolioView`) ทดสอบกับข้อมูลจาก Postgres จริง (D17) → คาดว่าอาจมี bug หน้าตา/ฟอร์มที่เจอแค่ตอนใช้จริง
2. DB test รันบน PostgreSQL 16 + shim ของ `auth.uid()`/roles/Storage (จำลอง default privileges แบบ Supabase) **ไม่ใช่ stack เต็มของ Supabase** (GoTrue/PostgREST/Storage API จริงยังไม่ถูกทดสอบ) — โค้ดที่ผ่าน PostgREST (`SupabaseStore`, upload Storage, upsert `manual_quotes`) ยังไม่เคยรันกับของจริง
3. ข้อมูลตลาด: **ยังไม่มี** (เฟส 2) ราคา/FX กรอกเอง ตัวเลขมูลค่าพอร์ตจึงถูกต้องเท่าที่คุณกรอก
4. **Dime statement parser ยังไม่มี** ตามกฎ "ห้ามเดารูปแบบ" — ต้องการไฟล์ตัวอย่างจริงจากคุณ (ลบข้อมูลส่วนตัวแล้ว) เช่น statement PDF/CSV, อีเมลยืนยัน, screenshot หน้าประวัติ
5. รอบ DCA ถัดไปบนหน้าหลักยังเป็นข้อความ "เฟส 2" (ยังไม่มีแผน DCA)
6. ไม่มีกราฟ "มูลค่าพอร์ตเทียบเงินต้น" และสัดส่วนรายอุตสาหกรรม (ต้องมีราคาย้อนหลัง/ข้อมูลอุตสาหกรรม → เฟส 2) USD deposit ไม่นับในเงินต้นสะสม (ไม่มี FX)
7. หุ้นจากการ reverse split ที่ได้เศษหุ้นถูกถือเป็นเศษ (ไม่มี cash-in-lieu) — ใช้ "ปรับยอด" ด้วยตนเอง
8. ยังไม่มีหน้ารายการ audit ของตารางอื่นนอกจาก transactions ในปุ่มย้อนกลับ (audit บันทึกครบ แต่ย้อนกลับได้เฉพาะ transactions)
9. CI (`.github/workflows/ci.yml`) เขียนแล้วแต่ยังไม่เคยรันบน GitHub

## คำสั่งให้คุณตรวจเอง
```bash
npm install
npm run lint && npm test          # unit
npm run test:db                   # ต้องมี PostgreSQL (sudo apt install postgresql) หรือ TEST_DATABASE_URL
npx playwright test               # smoke
npx supabase start                # ต้องมี Docker → ทดสอบกับ stack จริง แล้วรัน E2E:
E2E_BASE_URL=http://localhost:3000 E2E_EMAIL=you@example.com E2E_PASSWORD=... npx playwright test
```
