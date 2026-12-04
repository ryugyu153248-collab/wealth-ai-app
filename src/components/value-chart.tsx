"use client";
import { useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface ValueRow { date: string; value: number; principal: number }

export function ValueVsPrincipalChart({ data }: { data: ValueRow[] }) {
  const [r, setR] = useState<"1M" | "3M" | "1Y" | "ALL">("ALL");
  const days = r === "1M" ? 30 : r === "3M" ? 90 : r === "1Y" ? 365 : 36500;
  const last = data.length ? new Date(data[data.length - 1].date + "T00:00:00Z").getTime() : 0;
  const rows = data.filter((d) => last - new Date(d.date + "T00:00:00Z").getTime() <= days * 86_400_000);
  return (
    <div>
      <div className="flex gap-2 mb-2">
        {(["1M", "3M", "1Y", "ALL"] as const).map((x) => (
          <button key={x} onClick={() => setR(x)} className={`px-3 py-1 rounded-md text-xs ${r === x ? "bg-gold text-navy-950" : "bg-navy-700 text-slate-300"}`}>{x === "ALL" ? "ทั้งหมด" : x}</button>
        ))}
      </div>
      <div className="h-64 w-full">
        <ResponsiveContainer>
          <LineChart data={rows} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
            <CartesianGrid stroke="#1e2b4a" vertical={false} />
            <XAxis dataKey="date" stroke="#64748b" fontSize={11} minTickGap={32} />
            <YAxis stroke="#64748b" fontSize={11} width={60} tickFormatter={(v: number) => v.toLocaleString("en-US")} domain={["auto", "auto"]} />
            <Tooltip contentStyle={{ background: "#0f1629", border: "1px solid #2a3a60", borderRadius: 8 }} formatter={(v: number) => v.toLocaleString("th-TH", { maximumFractionDigits: 2 }) + " ฿"} />
            <Legend />
            <Line type="monotone" dataKey="value" name="มูลค่าพอร์ต" stroke="#10b981" dot={false} strokeWidth={2} />
            <Line type="stepAfter" dataKey="principal" name="เงินต้น (ต้นทุน)" stroke="#e0b04b" dot={false} strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
