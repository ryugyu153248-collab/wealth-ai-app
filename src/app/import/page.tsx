import { getCtx } from "@/server/context";
import { Shell } from "@/components/shell";
import { Card, Notice } from "@/components/ui";
import { ImportFlow } from "@/components/import-flow";
import { PARSERS } from "@/lib/import/registry";
import { CSV_COLUMNS } from "@/lib/import/csvTemplate";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const { supabase, user, portfolioId } = await getCtx();
  const { data: batches } = await supabase.from("import_batches").select("id, source, file_name, rows_inserted, rows_skipped, created_at").eq("portfolio_id", portfolioId).order("created_at", { ascending: false }).limit(10);
  const { data: prof } = await supabase.from("profiles").select("settings").eq("id", user.id).maybeSingle();
  const llmImport = (prof?.settings as { llm_import?: boolean } | null)?.llm_import === true;
  return (
    <Shell title="นำเข้าจาก Dime!" email={user.email}>
      <Notice>Dime! ไม่มี API สาธารณะ ระบบจึงไม่ขอ username/password/PIN และไม่ดึงข้อมูลจากแอปโดยตรง — นำเข้าผ่านไฟล์ที่คุณดาวน์โหลด/กรอกเองเท่านั้น</Notice>
      <ImportFlow llmImport={llmImport} parsers={PARSERS.filter((p) => p.id !== "dime_screenshot").map((p) => ({ id: p.id, label: p.label, status: p.status, note: p.statusNote }))} />
      <Card>
        <h2 className="font-medium mb-2">รูปแบบ CSV template</h2>
        <p className="text-xs text-slate-400 mb-2">คอลัมน์: <code className="text-gold">{CSV_COLUMNS.join(", ")}</code></p>
        <ul className="text-xs text-slate-400 list-disc pl-5 space-y-1">
          <li>วันที่: <code>YYYY-MM-DD</code> หรือ <code>YYYY-MM-DD HH:mm</code> (ไม่ระบุเขตเวลา = เวลาไทย, ไม่ระบุเวลา = 12:00)</li>
          <li>ประเภท: buy, sell, dividend, tax, fee, fx_exchange, deposit, withdraw (หรือ ซื้อ ขาย ปันผล ภาษี ค่าธรรมเนียม แลกเงิน ฝาก ถอน)</li>
          <li>ซื้อ/ขาย: symbol, quantity, price_usd, fx_rate (บาทต่อ USD), settle_currency (THB/USD), fee_usd</li>
          <li>ปันผล/ภาษี: symbol, amount (USD), fx_rate, settle_currency</li>
          <li>ฝาก/ถอน: amount, currency • แลกเงิน: amount+currency (จ่าย), counter_amount+counter_currency (ได้รับ)</li>
          <li>นำเข้าไฟล์เดิมซ้ำได้ปลอดภัย — รายการเดิมถูกข้าม (hash ของแต่ละรายการ)</li>
        </ul>
      </Card>
      {batches && batches.length > 0 && (
        <Card>
          <h2 className="font-medium mb-2">ประวัติการนำเข้า</h2>
          <ul className="text-sm space-y-1">
            {batches.map((b) => <li key={b.id} className="text-slate-300">{fmtDateTime(b.created_at)} • {b.file_name ?? b.source} • เพิ่ม {b.rows_inserted} / ข้าม {b.rows_skipped}</li>)}
          </ul>
        </Card>
      )}
    </Shell>
  );
}
