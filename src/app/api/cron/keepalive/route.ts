import { createClient } from "@supabase/supabase-js";
import { authorizeCron } from "@/lib/cron";

export const dynamic = "force-dynamic";

/**
 * งานตามรอบที่เรียกจาก GitHub Actions (ฟรี, ทุกวัน): ป้องกัน Supabase แผนฟรีถูก pause เพราะไม่มีการใช้งาน
 * และบันทึกผลลงตาราง job_runs (ใช้ service role — อยู่ฝั่ง server เท่านั้น)
 */
export async function POST(req: Request) {
  if (!authorizeCron(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return Response.json({ error: "server not configured" }, { status: 500 });
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const started = new Date().toISOString();
  const { error } = await sb.from("job_runs").insert({ job_name: "keepalive", status: "success", started_at: started, finished_at: new Date().toISOString() });
  if (error) {
    await sb.from("job_runs").insert({ job_name: "keepalive", status: "failed", started_at: started, finished_at: new Date().toISOString(), detail: { message: error.message } });
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ ok: true });
}
