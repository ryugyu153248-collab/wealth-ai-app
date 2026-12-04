import { expect, test } from "@playwright/test";

/**
 * E2E ของ flow หลัก: ต้องมี Supabase จริง (local หรือ project ทดสอบ) และบัญชีทดสอบ
 *   E2E_BASE_URL=http://localhost:3000 E2E_EMAIL=... E2E_PASSWORD=... npm run test:e2e
 * (บัญชีทดสอบต้องเป็นบัญชีที่ยืนยันอีเมลแล้ว และไม่มีข้อมูลสำคัญ — เทสต์จะเพิ่มรายการลงพอร์ต)
 */
const email = process.env.E2E_EMAIL, password = process.env.E2E_PASSWORD;
test.skip(!email || !password || !process.env.E2E_BASE_URL, "ต้องตั้ง E2E_BASE_URL, E2E_EMAIL, E2E_PASSWORD");

const CSV = (sym: string) => [
  "datetime,type,symbol,quantity,price_usd,fx_rate,fee_usd,amount,currency,counter_amount,counter_currency,settle_currency,amount_thb,note",
  `2025-01-02 10:00,buy,${sym},1,100,30,0,,,,,THB,,e2e`,
  `2025-01-03 10:00,buy,${sym},1,110,31,0,,,,,THB,,e2e`,
  `2025-01-04 10:00,sell,${sym},0.5,120,32,0,,,,,THB,,e2e`,
].join("\n");

test("login -> นำเข้า CSV -> นำเข้าซ้ำไม่เกิดรายการซ้ำ -> กรอกราคา -> เห็นพอร์ต -> เปลี่ยน FIFO -> กระทบยอด", async ({ page }) => {
  const sym = "E" + Date.now().toString(36).toUpperCase().slice(-5);
  await page.goto("/login");
  await page.getByLabel("อีเมล").fill(email!);
  await page.getByLabel("รหัสผ่าน").fill(password!);
  await page.getByRole("button", { name: "เข้าสู่ระบบ" }).click();
  await expect(page.getByRole("heading", { name: "พอร์ตของฉัน" })).toBeVisible();

  const file = { name: "e2e.csv", mimeType: "text/csv", buffer: Buffer.from(CSV(sym)) };
  for (const expectNew of [3, 0]) {
    await page.goto("/import");
    await page.setInputFiles('input[type="file"]', file);
    await page.getByRole("button", { name: "ดูตัวอย่างก่อนบันทึก" }).click();
    await expect(page.getByText(`ใหม่ ${expectNew}`, { exact: false })).toBeVisible();
    if (expectNew > 0) { await page.getByRole("button", { name: /นำเข้า 3 รายการ/ }).click(); await expect(page.getByText(/นำเข้า 3 รายการ/)).toBeVisible(); }
  }
  await page.goto("/transactions");
  await expect(page.getByText(sym).first()).toBeVisible();
  expect(await page.getByText("e2e").count()).toBe(3);

  await page.goto("/prices");
  await page.locator('input[aria-label="USDTHB"]').fill("35");
  await page.locator('input[aria-label="USDTHB"]').locator("xpath=ancestor::form").getByRole("button", { name: "บันทึก" }).click();
  await page.locator(`input[aria-label="${sym}"]`).fill("130");
  await page.locator(`input[aria-label="${sym}"]`).locator("xpath=ancestor::form").getByRole("button", { name: "บันทึก" }).click();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: sym })).toBeVisible();
  await expect(page.getByText("ผลจากราคาหุ้น").first()).toBeVisible();

  await page.goto("/settings?preview=FIFO");
  await page.getByRole("button", { name: /ยืนยันเปลี่ยนเป็น FIFO/ }).click();
  await expect(page.getByText("เปลี่ยนวิธีคิดต้นทุนแล้ว")).toBeVisible();

  await page.goto("/reconcile");
  await page.locator('textarea[name="shares"]').fill(`${sym} 1.5`);
  await page.getByRole("button", { name: "เทียบกับในระบบ" }).click();
  await expect(page.getByText("ตรง").first()).toBeVisible();
});
