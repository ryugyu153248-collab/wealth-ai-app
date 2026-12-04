import { cva, type VariantProps } from "class-variance-authority";
import clsx from "clsx";
import { twMerge } from "tailwind-merge";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { fmtMoney, fmtPct, fmtSigned, type Dec } from "@/lib/money";

export const cn = (...a: Parameters<typeof clsx>) => twMerge(clsx(a));

const button = cva("inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50 min-h-10", {
  variants: {
    variant: {
      primary: "bg-gold text-navy-950 hover:bg-gold-soft",
      ghost: "bg-navy-700 text-slate-100 hover:bg-navy-600",
      danger: "bg-loss/20 text-loss hover:bg-loss/30",
    },
  },
  defaultVariants: { variant: "primary" },
});
export function Button({ className, variant, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button>) {
  return <button className={cn(button({ variant }), className)} {...p} />;
}

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-2xl bg-navy-900 border border-navy-700 p-4", className)} {...p} />;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "gain" | "loss" | "gold" | "warn"; children: ReactNode }) {
  const t = { neutral: "bg-navy-700 text-slate-300", gain: "bg-gain/15 text-gain", loss: "bg-loss/15 text-loss", gold: "bg-gold/15 text-gold", warn: "bg-amber-500/15 text-amber-300" }[tone];
  return <span className={cn("inline-block rounded-md px-2 py-0.5 text-xs", t)}>{children}</span>;
}

/** ตัวเลขบวก = เขียว, ลบ = แดง; null = "ไม่มีข้อมูล" (ไม่แต่งตัวเลข) */
export function Pnl({ v, pct, suffix = " ฿" }: { v: Dec | null; pct?: Dec | null; suffix?: string }) {
  if (v === null) return <span className="text-slate-500">ไม่มีข้อมูล</span>;
  const tone = v.gt(0) ? "text-gain" : v.lt(0) ? "text-loss" : "text-slate-300";
  return (
    <span className={cn("num", tone)}>
      {fmtSigned(v)}{suffix}{pct !== undefined && <span className="ml-1 text-xs">({fmtPct(pct)})</span>}
    </span>
  );
}
export function Money({ v, suffix = " ฿" }: { v: Dec | null; suffix?: string }) {
  return v === null ? <span className="text-slate-500">ไม่มีข้อมูล</span> : <span className="num">{fmtMoney(v)}{suffix}</span>;
}

export function Field({ label, children, error }: { label: string; children: ReactNode; error?: string }) {
  return <div><label>{label}</label>{children}{error && <p className="text-xs text-loss mt-1">{error}</p>}</div>;
}

export function DataLabel({ children }: { children: ReactNode }) {
  return <span className="text-[11px] text-slate-500">{children}</span>;
}
export function Notice({ tone = "warn", children }: { tone?: "warn" | "loss" | "gain"; children: ReactNode }) {
  const c = { warn: "border-amber-500/40 bg-amber-500/10 text-amber-200", loss: "border-loss/40 bg-loss/10 text-red-200", gain: "border-gain/40 bg-gain/10 text-emerald-200" }[tone];
  return <div className={cn("rounded-lg border px-3 py-2 text-sm", c)}>{children}</div>;
}
