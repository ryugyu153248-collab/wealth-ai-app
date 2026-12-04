// สแกน bundle ฝั่ง client หลัง build: ต้องไม่มี service_role key หรือ API key / secret
// ใช้: npm run build && npm run scan:bundle
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const roots = [".next/static"];
// ค่า secret จริงจาก env (ถ้ามี) + รูปแบบที่ห้ามพบ
const secrets = ["SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "FINNHUB_API_KEY", "ALPHAVANTAGE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
  .map((k) => process.env[k]).filter((v) => v && v.length >= 8);
const patterns = [/service_role/i, /SUPABASE_SERVICE_ROLE_KEY/, /CRON_SECRET/, /sb_secret_[A-Za-z0-9_-]{10,}/, /sk-ant-[A-Za-z0-9_-]{10,}/, /sk-[A-Za-z0-9]{32,}/];

function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p); else yield p;
  }
}
let files = 0, bad = [];
for (const r of roots) {
  for (const f of walk(r)) {
    if (!/\.(js|css|html|json|map)$/.test(f)) continue;
    files++;
    const t = readFileSync(f, "utf8");
    for (const s of secrets) if (t.includes(s)) bad.push(`${f}: พบค่า secret จริง`);
    for (const re of patterns) if (re.test(t)) bad.push(`${f}: ตรงรูปแบบ ${re}`);
    // JWT ที่ role = service_role (payload ถูก base64) 
    for (const m of t.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
      try { if (JSON.parse(Buffer.from(m[1], "base64url").toString()).role === "service_role") bad.push(`${f}: JWT role=service_role`); } catch {}
    }
  }
}
console.log(`สแกน ${files} ไฟล์ใน ${roots.join(", ")}`);
if (bad.length) { console.error("พบปัญหา:\n" + bad.join("\n")); process.exit(1); }
console.log("ไม่พบ service_role key หรือ API key ใน client bundle ✓");
