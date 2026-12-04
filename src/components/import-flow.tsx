"use client";
import { useActionState, useState } from "react";
import { ScreenshotExtractor } from "./screenshot-extractor";
import { commitImportAction, previewImportAction, type ImportState } from "@/app/actions";
import { Badge, Button, Card, Notice } from "./ui";
import { fmtDateTime, TYPE_LABEL } from "@/lib/format";
import type { RowStatus } from "@/lib/service/ledgerService";

const STATUS: Record<RowStatus, { label: string; tone: "gain" | "neutral" | "loss" | "warn" }> = {
  new: { label: "ใหม่", tone: "gain" }, duplicate: { label: "ซ้ำ — ข้าม", tone: "neutral" },
  duplicate_deleted: { label: "ซ้ำกับรายการที่ลบไว้ — ข้าม", tone: "warn" }, error: { label: "ผิดพลาด", tone: "loss" }, blocked: { label: "ทำให้ ledger ผิดกติกา", tone: "loss" },
};

export function ImportFlow({ parsers, llmImport = false }: { parsers: { id: string; label: string; status: string; note?: string }[]; llmImport?: boolean }) {
  const [csvText, setCsvText] = useState("");
  const [pv, previewAction, pvPending] = useActionState<ImportState, FormData>(previewImportAction, {});
  const [cm, commitAction, cmPending] = useActionState<ImportState, FormData>(commitImportAction, {});
  const preview = cm.preview ?? pv.preview;
  const source = cm.preview ? cm : pv;
  const done = cm.ok && !cm.preview;
  return (
    <div className="space-y-4">
      <ScreenshotExtractor enabled={llmImport} onCsv={setCsvText} />
      <Card>
        <h2 className="font-medium mb-2">1) เลือกช่องทางและไฟล์</h2>
        <form action={previewAction} className="space-y-3">
          <div className="space-y-1">
            {parsers.map((p) => (
              <label key={p.id} className={`flex items-start gap-2 !text-slate-200 ${p.status !== "ready" ? "opacity-50" : ""}`}>
                <input type="radio" name="parserId" value={p.id} defaultChecked={p.id === "csv_template"} disabled={p.status !== "ready"} className="!w-auto mt-1" />
                <span>{p.label}{p.status !== "ready" && <span className="block text-xs text-amber-300">ยังไม่พร้อม: {p.note}</span>}</span>
              </label>
            ))}
          </div>
          <input type="file" name="file" accept=".csv,text/csv" required={!csvText} />
          {csvText && <div><label>ข้อมูลจาก screenshot (แก้ไขได้ — ใช้แทนไฟล์)</label><textarea name="fileText" rows={8} className="font-mono text-xs" value={csvText} onChange={(e) => setCsvText(e.target.value)} /><input type="hidden" name="fileName" value="screenshot-edited.csv" /></div>}
          <div className="flex gap-2">
            <Button disabled={pvPending}>{pvPending ? "กำลังอ่าน…" : "ดูตัวอย่างก่อนบันทึก"}</Button>
            <a href="/api/template" className="inline-flex items-center rounded-lg px-4 min-h-10 text-sm bg-navy-700 hover:bg-navy-600">ดาวน์โหลด CSV template</a>
          </div>
        </form>
        {pv.message && !pv.ok && <div className="mt-3"><Notice tone="loss">{pv.message}</Notice></div>}
      </Card>

      {done && <Notice tone="gain">{cm.message}</Notice>}

      {preview && !done && (
        <Card>
          <h2 className="font-medium mb-2">2) ตรวจสอบก่อนบันทึก</h2>
          {preview.fileErrors.length > 0 && <Notice tone="loss">{preview.fileErrors.join(" • ")}</Notice>}
          <p className="text-sm text-slate-300 my-2">
            ใหม่ <b className="text-gain">{preview.counts.new}</b> • ซ้ำ (ข้าม) <b>{preview.counts.duplicate + preview.counts.duplicate_deleted}</b> • ผิดพลาด <b className="text-loss">{preview.counts.error + preview.counts.blocked}</b>
          </p>
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm">
              <thead><tr className="text-slate-400 text-left"><th className="p-2">บรรทัด</th><th className="p-2">สถานะ</th><th className="p-2">วันที่</th><th className="p-2">รายการ</th><th className="p-2 text-right">จำนวน</th><th className="p-2 text-right">ราคา</th><th className="p-2 text-right">FX</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className={`border-t border-navy-700 align-top ${r.status === "error" || r.status === "blocked" ? "bg-loss/10" : ""}`}>
                    <td className="p-2 num">{r.line}</td>
                    <td className="p-2"><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></td>
                    <td className="p-2 whitespace-nowrap">{r.draft ? fmtDateTime(r.draft.executedAt) : ""}</td>
                    <td className="p-2">{r.draft ? `${TYPE_LABEL[r.draft.type]} ${r.draft.symbol ?? ""}` : ""}{r.issues.map((i, k) => <div key={k} className={i.level === "error" ? "text-loss text-xs" : "text-amber-300 text-xs"}>{i.field ? `[${i.field}] ` : ""}{i.message}</div>)}</td>
                    <td className="p-2 num">{r.draft?.quantity ?? r.draft?.amount ?? ""}</td>
                    <td className="p-2 num">{r.draft?.price ?? ""}</td>
                    <td className="p-2 num">{r.draft?.fxRate ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cm.message && !cm.ok && <div className="mt-3"><Notice tone="loss">{cm.message}</Notice></div>}
          {preview.counts.error + preview.counts.blocked > 0 ? (
            <p className="text-sm text-amber-300 mt-3">แก้ไฟล์แล้วอัปโหลดใหม่ — รายการที่เคยนำเข้าแล้วจะถูกข้ามอัตโนมัติ ไม่เกิดซ้ำ</p>
          ) : (
            <form action={commitAction} className="mt-3">
              <input type="hidden" name="parserId" value={source.parserId ?? "csv_template"} />
              <input type="hidden" name="fileName" value={source.fileName ?? ""} />
              <input type="hidden" name="fileText" value={source.fileText ?? ""} />
              <Button disabled={cmPending || preview.counts.new === 0} className="w-full">{preview.counts.new === 0 ? "ไม่มีรายการใหม่ให้นำเข้า" : `นำเข้า ${preview.counts.new} รายการ`}</Button>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
