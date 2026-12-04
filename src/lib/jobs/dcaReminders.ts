import { cycleDates, type PlanLike } from "../planning/dca";

export interface ActivePlan extends PlanLike {
  id: string;
  userId: string;
  name: string;
  symbol: string;
  amountThb: string;
}

export interface AlertSink {
  /** คืน true เมื่อสร้างใหม่, false เมื่อมี key นี้อยู่แล้ว (ฝั่ง DB บังคับด้วย unique index) */
  insertOnce(userId: string, key: string, kind: string, title: string, body: string): Promise<boolean>;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** แจ้งเตือนรอบ DCA ที่จะถึงภายใน lookaheadDays วัน; รันซ้ำกี่ครั้งก็ได้ผลเท่าเดิม (key = dca:<plan>:<date>) */
export async function generateDcaReminders(plans: ActivePlan[], sink: AlertSink, today: string, lookaheadDays = 2) {
  const end = iso(new Date(new Date(today + "T00:00:00Z").getTime() + lookaheadDays * 86_400_000));
  let created = 0, skipped = 0;
  for (const p of plans) {
    const due = cycleDates(p, end).filter((d) => d >= today && d <= end);
    for (const d of due) {
      const key = `dca:${p.id}:${d}`;
      const ok = await sink.insertOnce(p.userId, key, "dca_due", `ถึงรอบ DCA ${p.symbol} วันที่ ${d}`, `แผน "${p.name}" ${p.amountThb} บาท — ซื้อใน Dime แล้วนำเข้า/บันทึกรายการเพื่อให้ระบบจับคู่รอบ`);
      ok ? created++ : skipped++;
    }
  }
  return { created, skipped };
}
