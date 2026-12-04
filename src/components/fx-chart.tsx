"use client";
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** ค่าที่ส่งเข้ามาคำนวณเสร็จแล้วจาก decimal.js ฝั่ง server; ตรงนี้แปลงเป็น number เพื่อวาดกราฟเท่านั้น */
export interface FxChartRow { name: string; stock: number; fx: number; fee: number }

export function StockVsFxChart({ data }: { data: FxChartRow[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <BarChart data={data} stackOffset="sign" margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid stroke="#1e2b4a" vertical={false} />
          <XAxis dataKey="name" stroke="#64748b" fontSize={12} />
          <YAxis stroke="#64748b" fontSize={11} width={56} tickFormatter={(v: number) => v.toLocaleString("en-US")} />
          <Tooltip contentStyle={{ background: "#0f1629", border: "1px solid #2a3a60", borderRadius: 8 }} formatter={(v: number) => v.toLocaleString("th-TH", { maximumFractionDigits: 2 }) + " ฿"} />
          <Legend />
          <ReferenceLine y={0} stroke="#475569" />
          <Bar dataKey="stock" name="ผลจากราคาหุ้น" stackId="a" fill="#10b981" />
          <Bar dataKey="fx" name="ผลจากค่าเงิน" stackId="a" fill="#e0b04b" />
          <Bar dataKey="fee" name="ค่าธรรมเนียม" stackId="a" fill="#ef4444" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
