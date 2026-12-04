import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { authorizeCron } from "../../src/lib/cron";

describe("T40 ความปลอดภัยฝั่งโค้ด", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  it("endpoint งานตามรอบ: ปฏิเสธเมื่อไม่มี/ผิด secret", () => {
    expect(authorizeCron(null, secret)).toBe(false);
    expect(authorizeCron("Bearer wrong", secret)).toBe(false);
    expect(authorizeCron(secret, secret)).toBe(false); // ไม่มีคำว่า Bearer
    expect(authorizeCron(`Bearer ${secret}`, secret)).toBe(true);
  });
  it("ยังไม่ตั้ง CRON_SECRET (หรือสั้นเกินไป) -> ปฏิเสธทุกคำขอ", () => {
    expect(authorizeCron("Bearer ", undefined)).toBe(false);
    expect(authorizeCron("Bearer abc", "abc")).toBe(false);
  });
  it(".env อยู่ใน .gitignore และมี .env.example", () => {
    const gi = readFileSync(".gitignore", "utf8").split("\n").map((l) => l.trim());
    expect(gi).toContain(".env");
    expect(gi).toContain(".env.*");
    expect(existsSync(".env.example")).toBe(true);
  });
  it(".env.example ไม่มีค่า secret จริง", () => {
    const t = readFileSync(".env.example", "utf8");
    expect(t).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    expect(t).toMatch(/SUPABASE_SERVICE_ROLE_KEY=\s*$/m);
  });
  it("service role ถูกใช้เฉพาะใน route ฝั่ง server (ไม่ถูก import จาก client component)", async () => {
    const { execSync } = await import("node:child_process");
    const files = execSync("grep -rl SUPABASE_SERVICE_ROLE_KEY src || true").toString().trim().split("\n").filter(Boolean);
    // service role ใช้ได้เฉพาะ route ใต้ api/cron และทุกไฟล์ต้องตรวจ CRON_SECRET ด้วย authorizeCron ก่อนทำงาน
    expect(files.sort()).toEqual(["src/app/api/cron/keepalive/route.ts", "src/app/api/cron/market-sync/route.ts", "src/app/api/cron/news-sync/route.ts"]);
    for (const f of files) expect(readFileSync(f, "utf8")).toMatch(/authorizeCron\(req\.headers\.get\("authorization"\)/);
    for (const f of execSync("grep -rl '\"use client\"' src || true").toString().trim().split("\n").filter(Boolean))
      expect(readFileSync(f, "utf8")).not.toMatch(/SERVICE_ROLE|CRON_SECRET/);
  });
});
