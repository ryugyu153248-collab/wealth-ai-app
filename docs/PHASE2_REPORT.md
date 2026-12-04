# รายงานเฟส 2 (ข้อมูลตลาด, กราฟ, DCA/เป้าหมาย, Watchlist, ข่าว, ปฏิทิน, screenshot)

## สิ่งที่ "รันทดสอบจริงแล้ว" (ใน sandbox นี้)
| ชุด | ผล |
|---|---|
| `tsc --noEmit` | ผ่าน |
| Unit (Vitest) | 129/129 (เฟส 2 เพิ่ม: market M01–M29, planning P01–P32, news/LLM/screenshot N01–N08 + S50–S55) |
| DB integration (PG16 ชั่วคราว + shim) | 99/99 (เฟส 2 เพิ่ม F01–F22: สิทธิ์ตารางตลาด, insert_alert_once, โควตา, allocation_targets, DCA reminder รันซ้ำ) |
| Playwright smoke | 4 ผ่าน, 1 ข้าม (main-flow ต้องใช้ Supabase จริง) — รวมหน้าใหม่ทุกหน้าถูกบังคับล็อกอิน และ cron ใหม่ 2 ตัวตอบ 401 เมื่อไม่มี/ผิด secret |
| `next build` + bundle scan | ผ่าน ไม่พบ key ใน client bundle |

บั๊กจริงที่เทสต์จับได้ในรอบนี้ (แก้ที่โค้ด ไม่ได้แก้ค่าที่คาดหวัง): (1) เรต FX ผิดปกติถูกเขียนแล้วอ่านกลับมาใช้จากแคชได้ → แคชไม่คืนแถว flagged; (2) dedupe ข่าวไม่จำ url ของฉบับที่ถูกตัด → จำแล้ว.
ที่ปรับ "ค่าที่คาดหวัง" ของเทสต์เดิม 1 จุด: T40 (service role) จาก allowlist ไฟล์เดียวเป็น 3 route ใต้ `api/cron/` และเพิ่มเงื่อนไขว่าทุกไฟล์ต้องเรียก `authorizeCron` — เข้มขึ้น ไม่ได้ผ่อน.

## สิ่งที่ "ยังไม่ได้ทดสอบกับของจริง"
- **ผู้ให้บริการข้อมูลตลาดทุกราย (Twelve Data / Finnhub / Frankfurter)**: sandbox บล็อกโฮสต์เหล่านี้ (HTTP 403 จาก proxy) → adapter ทดสอบด้วย fixture ที่ "เขียนเองตามรูปแบบเอกสาร" ไม่ใช่การตอบจริง ต้องรันกับ key จริงก่อนเชื่อถือ รูปแบบ response อาจต่างจากที่ตั้งสมมติ
- ข้อจำกัดแผนฟรีเป็นข้อมูลจากการค้นเว็บ ยังไม่ยืนยันกับเอกสารทางการ/บัญชีจริง: Finnhub (candle อาจไม่ฟรี, earnings calendar ไม่ทราบ), Twelve Data (น้ำหนัก credit ของ time_series, forex USD/THB บนแผนฟรี), FMP/Alpha Vantage ยังไม่ใช้ (เป็นตัวเลือกสำรอง ยังไม่ได้เขียน adapter)
- **ไม่สมมติว่า real-time**: Twelve Data = `end_of_day`, Finnhub quote = `delayed`, Frankfurter FX = `end_of_day` (เรตอ้างอิง ECB ไม่ใช่เรต Dime/ธนาคาร)
- LLM (สรุปข่าว/อ่านภาพ): ทดสอบเฉพาะการ parse/validate ด้วย LLM จำลอง ไม่ได้ทดสอบกับ Anthropic API หรือรูป Dime จริง; ชื่อโมเดล `claude-haiku-5-5` ยังไม่ได้ลองเรียก
- หน้า UI ใหม่ (dca/goals/watchlist/news/calendar/stocks, กราฟ) ผ่าน build และ redirect ตอนไม่ล็อกอิน แต่ **ยังไม่เคยเปิดดูแบบล็อกอินใน browser** (ไม่มี Supabase จริงใน sandbox); Lightweight Charts ยังไม่เคยเรนเดอร์จริง
- Vercel Hobby cron ไม่ได้ใช้ (ใช้ GitHub Actions ตามเดิม) จึงไม่ต้องพึ่งข้อจำกัดของ Vercel

## ของที่ยังเป็น mock / ยังไม่มี
- ไม่มีข้อมูลตลาดจริงใน DB จนกว่าจะตั้ง key + รันงานตามรอบ (ไม่มี seed ปลอม) — หน้าจะแสดง "ไม่มีข้อมูล"
- ปฏิทิน: มีเฉพาะ "ประกาศงบ" (Finnhub) ; **XD/วันจ่ายปันผล และ FOMC ไม่มีแหล่งข้อมูลที่ยืนยันแล้ว → ไม่มีข้อมูล (ไม่เดาวัน)**
- ตัวช่วย "รายรับ-รายจ่าย" เป็นเครื่องคิดเลข ไม่บันทึกลง DB
- Dime statement/อีเมล: ยังรอไฟล์ตัวอย่างจริงจากคุณ (ไม่เดารูปแบบ)
- screenshot import ผ่านทาง CSV แก้ไขได้ → preview เดิม; hash ซ้ำใช้ source `csv_template` (ตั้งใจให้ไฟล์ CSV กับภาพเดียวกันไม่เกิดรายการซ้ำ)
- การจับคู่รอบ DCA ใช้กติกา "ซื้อหุ้นเดียวกันภายใน 3 วันหลังวันครบรอบ" (ไม่ดูจำนวนเงิน) — ยืนยันกับพฤติกรรมจริงของคุณด้วย
- FX history ในกราฟมูลค่ามาจากเรตที่ cron สะสมไว้ตั้งแต่เริ่มรัน (ไม่ backfill) กราฟจึงสั้นในช่วงแรก

## Definition of Done เฟส 2
- [x] adapter + fallback + cache + stale + anomaly flag (ทดสอบด้วย fixture)
- [x] label แหล่ง/ประเภท/เวลา ทุกจุดที่แสดงข้อมูลตลาด
- [x] DCA/What-if (3 กรณี แก้สมมติฐานได้ + disclaimer), แผน DCA + จับคู่รอบ + สถิติ, เป้าหมาย/เงินสำรอง, แบ่งเงิน, Rebalance
- [x] Watchlist + ตารางเปรียบเทียบ (แจ้งเตือนราคาเป้าแสดงเป็นป้าย "ถึงเป้า" บนหน้า; **ยังไม่มี alert push/in-app จากราคา — อยู่เฟส 4**)
- [x] ข่าว (dedupe, ลิงก์ต้นฉบับ, สรุปไทยเปิด/ปิดได้) + ปฏิทิน (เฉพาะงบ)
- [x] import จาก screenshot (ปิดเป็นค่าเริ่มต้น, ผ่าน preview)
- [x] เทสต์: API ล่ม/429 + fallback, DCA job รันซ้ำ, สิทธิ์/แยกผู้ใช้ของตารางใหม่
- [ ] ยืนยันกับ API จริง / browser จริง (รอ key + Supabase ของคุณ)

## สิ่งที่ต้องทำฝั่งคุณ
1. รัน migration `0005_phase2.sql` ต่อจาก 0001–0004
2. สมัคร Twelve Data (หลัก: ราคาปิดรายวัน) และ Finnhub (ข่าว/งบ) ใส่ใน Vercel: `TWELVEDATA_API_KEY`, `FINNHUB_API_KEY` (ไม่ขึ้นต้น NEXT_PUBLIC_)
3. (ถ้าต้องการ AI) `ANTHROPIC_API_KEY`; สรุปข่าว: `NEWS_LLM_ENABLED=true`; อ่านภาพ: เปิดในหน้า ตั้งค่า
4. GitHub Secrets `APP_URL`, `CRON_SECRET` (workflow: keepalive, market-sync, news-sync); รัน workflow แบบ manual 1 ครั้งแล้วดูตาราง `job_runs`
