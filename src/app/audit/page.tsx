import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { revertAuditAction } from "../actions";
import { fmtDateTime, TYPE_LABEL } from "@/lib/format";

export const dynamic = "force-dynamic";

const FIELDS = ["type", "executed_at", "quantity", "price", "fx_rate", "fee", "amount", "currency", "note", "deleted_at"];

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const { supabase, user } = await getCtx();
  const { data } = await supabase.from("audit_log").select("id, table_name, record_id, action, old_data, new_data, created_at").order("id", { ascending: false }).limit(60);
  return (
    <Shell title="ประวัติการแก้ไข (Audit log)" email={user.email}>
      {sp.error && <Notice tone="loss">{sp.error}</Notice>}
      <p className="text-sm text-slate-400">ทุกการเพิ่ม/แก้/ลบถูกบันทึกโดยฐานข้อมูล (trigger) พร้อมค่าเดิม-ค่าใหม่ และผู้ทำรายการ ย้อนค่าเดิมของรายการธุรกรรมได้</p>
      {(data ?? []).map((a) => {
        const changed = a.action === "UPDATE" ? FIELDS.filter((k) => JSON.stringify(a.old_data?.[k]) !== JSON.stringify(a.new_data?.[k])) : [];
        const row = (a.new_data ?? a.old_data) as Record<string, string | null> | null;
        return (
          <Card key={a.id}>
            <div className="flex justify-between items-center gap-2">
              <div className="flex gap-2 items-center"><Badge tone={a.action === "INSERT" ? "gain" : a.action === "DELETE" ? "loss" : "gold"}>{a.action}</Badge><span className="text-sm">{a.table_name}</span>{a.table_name === "transactions" && row?.type && <span className="text-xs text-slate-400">{TYPE_LABEL[row.type] ?? row.type}</span>}</div>
              <span className="text-xs text-slate-500">{fmtDateTime(a.created_at)}</span>
            </div>
            {changed.length > 0 && (
              <ul className="text-xs mt-2 space-y-0.5">
                {changed.map((k) => <li key={k} className="text-slate-300"><span className="text-slate-500">{k}:</span> <span className="text-loss line-through">{String(a.old_data?.[k] ?? "—")}</span> → <span className="text-gain">{String(a.new_data?.[k] ?? "—")}</span></li>)}
              </ul>
            )}
            {a.action === "UPDATE" && a.table_name === "transactions" && (
              <form action={revertAuditAction} className="mt-2"><input type="hidden" name="auditId" value={a.id} /><Button variant="ghost" className="!min-h-8 !py-1">ย้อนกลับเป็นค่าเดิม</Button></form>
            )}
          </Card>
        );
      })}
    </Shell>
  );
}
