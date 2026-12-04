"use client";
import { useActionState } from "react";
import { saveQuoteAction, type FormState } from "@/app/actions";
import { Button, Notice } from "./ui";

export function QuoteForm({ kind, symbol, current }: { kind: "price" | "fx"; symbol: string; current?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveQuoteAction, {});
  return (
    <form action={action} className="flex items-end gap-2">
      <input type="hidden" name="kind" value={kind} /><input type="hidden" name="symbol" value={symbol} />
      <div className="flex-1"><input name="value" inputMode="decimal" defaultValue={current} placeholder={kind === "fx" ? "บาทต่อ 1 USD" : "ราคา USD"} aria-label={symbol} required /></div>
      <Button disabled={pending} className="shrink-0">บันทึก</Button>
      {state.message && !state.ok && <Notice tone="loss">{state.message}</Notice>}
    </form>
  );
}
