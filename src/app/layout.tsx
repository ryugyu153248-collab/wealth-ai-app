import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "WEALTH AI — วางแผนการลงทุน", description: "วางแผนการลงทุน DCA หุ้นสหรัฐ (ข้อมูลประกอบการตัดสินใจ ไม่ใช่คำแนะนำการลงทุน)" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0a0f1c" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
