"use client";
import { useEffect, useRef, useState } from "react";
import { createChart, ColorType, type IChartApi } from "lightweight-charts";

export interface PriceBar { time: string; open: number; high: number; low: number; close: number }

/** ค่าที่วาดเป็น number เฉพาะการแสดงผลกราฟ (ค่าจริงเก็บเป็น string/Decimal ฝั่ง server) */
export function PriceChart({ bars }: { bars: PriceBar[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<"1M" | "3M" | "1Y" | "ALL">("1Y");
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      height: 320, autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#0f1629" }, textColor: "#94a3b8" },
      grid: { vertLines: { color: "#1e2b4a" }, horzLines: { color: "#1e2b4a" } },
      rightPriceScale: { borderColor: "#2a3a60" }, timeScale: { borderColor: "#2a3a60" },
    });
    chartRef.current = chart;
    const s = chart.addCandlestickSeries({ upColor: "#10b981", downColor: "#ef4444", wickUpColor: "#10b981", wickDownColor: "#ef4444", borderVisible: false });
    s.setData(bars);
    return () => { chart.remove(); chartRef.current = null; };
  }, [bars]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || bars.length === 0) return;
    if (range === "ALL") { chart.timeScale().fitContent(); return; }
    const days = range === "1M" ? 30 : range === "3M" ? 90 : 365;
    const last = new Date(bars[bars.length - 1].time + "T00:00:00Z");
    const from = new Date(last.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    chart.timeScale().setVisibleRange({ from, to: bars[bars.length - 1].time });
  }, [range, bars]);

  return (
    <div>
      <div className="flex gap-2 mb-2">
        {(["1M", "3M", "1Y", "ALL"] as const).map((r) => (
          <button key={r} onClick={() => setRange(r)} className={`px-3 py-1 rounded-md text-xs ${range === r ? "bg-gold text-navy-950" : "bg-navy-700 text-slate-300"}`}>{r === "ALL" ? "ทั้งหมด" : r}</button>
        ))}
      </div>
      <div ref={ref} className="w-full" />
    </div>
  );
}
