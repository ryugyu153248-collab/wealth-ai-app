import { expect, test } from "@playwright/test";

// Smoke test: ไม่ต้องใช้ Supabase จริง (เช็คเฉพาะ middleware, หน้า login, route ที่ไม่ต้องล็อกอิน)
test("ยังไม่ล็อกอิน -> ถูกส่งไปหน้า login ทุกหน้า", async ({ page }) => {
  for (const path of ["/", "/transactions", "/import", "/reconcile", "/settings", "/prices", "/audit", "/dca", "/goals", "/watchlist", "/news", "/calendar", "/stocks/NVDA"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("หน้า login: ภาษาไทย ใช้งานบนมือถือได้ (ไม่มี scroll แนวนอน)", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "WEALTH AI" })).toBeVisible();
  await expect(page.getByRole("button", { name: "เข้าสู่ระบบ" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("endpoint งานตามรอบ: ไม่มี/ผิด secret -> 401", async ({ request }) => {
  for (const p of ["keepalive", "market-sync", "news-sync"]) {
    expect((await request.post(`/api/cron/${p}`)).status()).toBe(401);
    expect((await request.post(`/api/cron/${p}`, { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  }
  expect((await request.post("/api/cron/keepalive", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
});

test("ดาวน์โหลด CSV template ได้โดยไม่ต้องล็อกอิน? -> ต้องถูกบังคับล็อกอิน", async ({ request }) => {
  const r = await request.get("/api/template", { maxRedirects: 0 });
  expect([307, 308]).toContain(r.status());
});
