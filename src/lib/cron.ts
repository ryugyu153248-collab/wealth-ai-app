import { timingSafeEqual } from "node:crypto";

/** ตรวจ secret ของงานตามรอบ: Authorization: Bearer <CRON_SECRET>; ถ้ายังไม่ตั้ง CRON_SECRET จะปฏิเสธทุกคำขอ */
export function authorizeCron(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) return false;
  const m = authHeader?.match(/^Bearer (.+)$/);
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
