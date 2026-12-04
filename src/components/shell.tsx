import { Nav } from "./nav";
import { signOutAction } from "@/app/actions";

export function Shell({ title, children, email }: { title: string; children: React.ReactNode; email?: string }) {
  return (
    <div className="min-h-screen md:flex max-w-6xl mx-auto">
      <Nav />
      <main className="flex-1 px-4 pt-4 pb-28 md:pb-8 space-y-4 min-w-0">
        <header className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-gold">{title}</h1>
          <form action={signOutAction} className="flex items-center gap-3">
            {email && <span className="text-xs text-slate-500 hidden sm:inline">{email}</span>}
            <button className="text-xs text-slate-400 underline">ออกจากระบบ</button>
          </form>
        </header>
        {children}
        <p className="text-[11px] text-slate-600 pt-4">WEALTH AI แสดงข้อมูลประกอบการตัดสินใจ ไม่ใช่คำแนะนำการลงทุน ตัวเลขทั้งหมดคำนวณจากรายการที่คุณบันทึกและราคาที่กรอกเอง</p>
      </main>
    </div>
  );
}
