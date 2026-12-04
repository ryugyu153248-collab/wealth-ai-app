"use client";
import { useActionState, useEffect, useState } from "react";
import { addTransactionAction, editTransactionAction, type FormState } from "@/app/actions";
import { Button, Field, Notice } from "./ui";
import { TYPE_LABEL, toBangkokLocalInput } from "@/lib/format";
import type { DbTxRow } from "@/lib/service/store";

const TYPES = Object.keys(TYPE_LABEL);
const clean = (v: string | null | undefined) => (v ? String(Number(v) === 0 && v.includes(".") ? "0" : v.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")) : "");

export function TxForm({ symbols, defaultFx, initial, symbolOf }: { symbols: string[]; defaultFx?: string; initial?: DbTxRow; symbolOf?: string }) {
  const edit = !!initial;
  const [state, action, pending] = useActionState<FormState, FormData>(edit ? editTransactionAction : addTransactionAction, {});
  const [type, setType] = useState<string>(initial?.type ?? "buy");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [nowLocal] = useState(() => toBangkokLocalInput(new Date().toISOString()));
  useEffect(() => { if (state.ok && !edit) setKey(crypto.randomUUID()); }, [state.nonce, state.ok, edit]);
  const err = (f: string) => state.errors?.find((e) => e.field === f)?.message;
  const isTrade = type === "buy" || type === "sell";
  const isDivTax = type === "dividend" || type === "tax";
  const needsSymbol = isTrade || type === "dividend" || type === "tax" || type === "share_adjustment";
  const d = (k: keyof DbTxRow) => clean(initial?.[k] as string | null);

  return (
    <form action={action} className="space-y-3" key={state.ok && !edit ? state.nonce : "f"}>
      <input type="hidden" name="idempotencyKey" value={key} />
      {edit && <input type="hidden" name="id" value={initial!.id} />}
      <div className="grid grid-cols-2 gap-3">
        <Field label="ประเภท" error={err("type")}>
          <select name="type" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </Field>
        <Field label="วันที่-เวลา (เวลาไทย)" error={err("executedAt")}>
          <input type="datetime-local" name="executedAt" required defaultValue={initial ? toBangkokLocalInput(initial.executed_at) : nowLocal} />
        </Field>
      </div>

      {needsSymbol && (
        <Field label="สัญลักษณ์ (เช่น NVDA)" error={err("symbol")}>
          <input name="symbol" list="symbols" autoCapitalize="characters" required={type !== "tax"} defaultValue={symbolOf ?? ""} />
          <datalist id="symbols">{symbols.map((s) => <option key={s} value={s} />)}</datalist>
        </Field>
      )}

      {(isTrade || type === "share_adjustment") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={type === "share_adjustment" ? "จำนวนหุ้นที่ปรับ (+/−)" : "จำนวนหุ้น (ทศนิยมได้)"} error={err("quantity")}><input name="quantity" inputMode="decimal" defaultValue={d("quantity")} required /></Field>
          <Field label={type === "share_adjustment" ? "ราคา USD (ถ้าปรับเพิ่ม, ไม่บังคับ)" : "ราคา USD ต่อหุ้น"} error={err("price")}><input name="price" inputMode="decimal" defaultValue={d("price")} required={isTrade} /></Field>
        </div>
      )}
      {isDivTax && (<><input type="hidden" name="currency" value="USD" />
        <Field label={type === "dividend" ? "ปันผลก่อนภาษี (USD)" : "ภาษีที่ถูกหัก (USD)"} error={err("amount")}><input name="amount" inputMode="decimal" defaultValue={d("amount")} required /></Field></>)}
      {type === "fee" && (<><input type="hidden" name="currency" value="USD" /><Field label="ค่าธรรมเนียม (USD)" error={err("amount")}><input name="amount" inputMode="decimal" defaultValue={d("amount")} required /></Field></>)}
      {(isTrade || isDivTax || type === "fee" || type === "share_adjustment") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="FX (บาทต่อ 1 USD)" error={err("fxRate")}><input name="fxRate" inputMode="decimal" defaultValue={d("fx_rate") || defaultFx || ""} required={type !== "share_adjustment" && type !== "fee"} /></Field>
          {isTrade && <Field label="ค่าธรรมเนียม (USD)" error={err("fee")}><input name="fee" inputMode="decimal" defaultValue={d("fee") || "0"} /></Field>}
        </div>
      )}
      {(isTrade || isDivTax || type === "fee") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={type === "sell" || type === "dividend" ? "รับเป็นสกุล" : "จ่ายเป็นสกุล"} error={err("settleCurrency")}>
            <select name="settleCurrency" defaultValue={initial?.settle_currency ?? "THB"}><option value="THB">บาท (THB)</option><option value="USD">ดอลลาร์ (USD)</option></select>
          </Field>
          {isTrade && <Field label="ยอดบาทจริงในแอป (ไม่บังคับ — ใช้เทียบ)" error={err("amountThbActual")}><input name="amountThbActual" inputMode="decimal" defaultValue={d("amount_thb_actual")} /></Field>}
        </div>
      )}
      {(type === "deposit" || type === "withdraw" || type === "cash_adjustment") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={type === "cash_adjustment" ? "ยอดปรับ (+/−)" : "จำนวนเงิน"} error={err("amount")}><input name="amount" inputMode="decimal" defaultValue={d("amount")} required /></Field>
          <Field label="สกุลเงิน" error={err("currency")}><select name="currency" defaultValue={initial?.currency ?? "THB"}><option value="THB">THB</option><option value="USD">USD</option></select></Field>
        </div>
      )}
      {type === "fx_exchange" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="จ่ายออก" error={err("amount")}><input name="amount" inputMode="decimal" defaultValue={d("amount")} required /></Field>
          <Field label="สกุลที่จ่าย" error={err("currency")}><select name="currency" defaultValue={initial?.currency ?? "THB"}><option value="THB">THB</option><option value="USD">USD</option></select></Field>
          <Field label="ได้รับ" error={err("counterAmount")}><input name="counterAmount" inputMode="decimal" defaultValue={d("counter_amount")} required /></Field>
          <Field label="สกุลที่ได้รับ" error={err("counterCurrency")}><select name="counterCurrency" defaultValue={initial?.counter_currency ?? "USD"}><option value="USD">USD</option><option value="THB">THB</option></select></Field>
        </div>
      )}
      <Field label={type.endsWith("adjustment") ? "เหตุผล (จำเป็น)" : "บันทึก (ไม่บังคับ)"} error={err("note")}>
        <input name="note" defaultValue={initial?.note ?? ""} required={type.endsWith("adjustment")} maxLength={500} />
      </Field>
      {state.message && <Notice tone={state.ok ? "gain" : "loss"}>{state.message}{state.errors && state.errors.length > 0 && state.errors.every((e) => !e.field) && <ul className="list-disc pl-5">{state.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul>}</Notice>}
      <Button disabled={pending} className="w-full">{pending ? "กำลังบันทึก…" : edit ? "บันทึกการแก้ไข" : "บันทึกรายการ"}</Button>
    </form>
  );
}
