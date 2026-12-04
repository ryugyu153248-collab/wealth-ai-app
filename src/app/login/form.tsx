"use client";
import { useActionState, useState } from "react";
import { signInAction, signUpAction, type FormState } from "../actions";
import { Button, Card, Field, Notice } from "@/components/ui";

export function LoginForm() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [state, action, pending] = useActionState<FormState, FormData>(mode === "in" ? signInAction : signUpAction, {});
  return (
    <Card>
      <form action={action} className="space-y-3">
        <Field label="อีเมล"><input name="email" type="email" required autoComplete="email" /></Field>
        <Field label="รหัสผ่าน"><input name="password" type="password" required minLength={8} autoComplete={mode === "in" ? "current-password" : "new-password"} /></Field>
        {state.message && <Notice tone={state.ok ? "gain" : "loss"}>{state.message}</Notice>}
        <Button className="w-full" disabled={pending}>{mode === "in" ? "เข้าสู่ระบบ" : "สมัครสมาชิก"}</Button>
      </form>
      <button className="text-xs text-slate-400 underline mt-3" onClick={() => setMode(mode === "in" ? "up" : "in")}>
        {mode === "in" ? "ยังไม่มีบัญชี? สมัครสมาชิก" : "มีบัญชีแล้ว? เข้าสู่ระบบ"}
      </button>
    </Card>
  );
}
