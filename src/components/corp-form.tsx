"use client";
import { useActionState, useState } from "react";
import { addCorpActionAction, type FormState } from "@/app/actions";
import { Button, Field, Notice } from "./ui";
import { toBangkokLocalInput } from "@/lib/format";

export function CorpActionForm({ symbols }: { symbols: string[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addCorpActionAction, {});
  const [type, setType] = useState("split");
  const [key] = useState(() => crypto.randomUUID());
  const [now] = useState(() => toBangkokLocalInput(new Date().toISOString()));
  const err = (f: string) => state.errors?.find((e) => e.field === f)?.message;
  return (
    <form action={action} className="space-y-3" key={state.nonce ?? "x"}>
      <input type="hidden" name="idempotencyKey" value={state.nonce ? crypto.randomUUID() : key} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="ประเภท"><select name="actionType" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="split">Stock Split</option><option value="reverse_split">Reverse Split</option><option value="symbol_change">Symbol Change</option></select></Field>
        <Field label="วันที่มีผล (เวลาไทย)" error={err("effectiveAt")}><input type="datetime-local" name="effectiveAt" required defaultValue={now} /></Field>
      </div>
      <Field label="สัญลักษณ์เดิม" error={err("symbol")}><input name="symbol" list="symbols2" required autoCapitalize="characters" /><datalist id="symbols2">{symbols.map((s) => <option key={s} value={s} />)}</datalist></Field>
      {type === "symbol_change" ? (
        <Field label="สัญลักษณ์ใหม่" error={err("newSymbol")}><input name="newSymbol" required autoCapitalize="characters" /></Field>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Field label={type === "split" ? "ได้หุ้นใหม่ (เช่น 4 ใน 4:1)" : "หุ้นใหม่ (เช่น 1 ใน 1:10)"} error={err("ratioNew")}><input name="ratioNew" inputMode="decimal" required /></Field>
          <Field label={type === "split" ? "ต่อหุ้นเดิม (เช่น 1)" : "ต่อหุ้นเดิม (เช่น 10)"} error={err("ratioOld")}><input name="ratioOld" inputMode="decimal" required /></Field>
        </div>
      )}
      <Field label="บันทึก"><input name="note" maxLength={500} /></Field>
      <p className="text-xs text-slate-500">ต้นทุนรวมจะเท่าเดิม จำนวนหุ้นเปลี่ยนตามอัตราส่วน — ไม่เกิดกำไร/ขาดทุนปลอม</p>
      {state.message && <Notice tone={state.ok ? "gain" : "loss"}>{state.message}</Notice>}
      <Button disabled={pending} className="w-full">บันทึก Corporate Action</Button>
    </form>
  );
}
