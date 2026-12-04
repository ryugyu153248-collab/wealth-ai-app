"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BarChart3, CalendarDays, Eye, FileUp, History, ListOrdered, Newspaper, PiggyBank, Repeat, Scale, Settings, Tag } from "lucide-react";
import { cn } from "./ui";

const items = [
  { href: "/", label: "พอร์ต", icon: BarChart3 },
  { href: "/transactions", label: "รายการ", icon: ListOrdered },
  { href: "/dca", label: "DCA", icon: Repeat },
  { href: "/goals", label: "เป้าหมาย", icon: PiggyBank },
  { href: "/watchlist", label: "Watchlist", icon: Eye },
  { href: "/news", label: "ข่าว", icon: Newspaper },
  { href: "/calendar", label: "ปฏิทิน", icon: CalendarDays },
  { href: "/import", label: "นำเข้า", icon: FileUp },
  { href: "/reconcile", label: "กระทบยอด", icon: Scale },
  { href: "/prices", label: "ราคา", icon: Tag },
  { href: "/audit", label: "ประวัติ", icon: History },
  { href: "/settings", label: "ตั้งค่า", icon: Settings },
];

export function Nav() {
  const path = usePathname();
  return (
    <nav className="fixed bottom-0 inset-x-0 z-20 bg-navy-900/95 backdrop-blur border-t border-navy-700 md:static md:border-0 md:bg-transparent md:w-52 md:shrink-0">
      <ul className="flex justify-around md:flex-col md:gap-1 md:p-3 overflow-x-auto">
        {items.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <li key={href} className="flex-1 md:flex-none">
              <Link href={href} className={cn("flex flex-col md:flex-row items-center gap-1 md:gap-3 px-2 py-2 md:px-3 rounded-lg text-[11px] md:text-sm", active ? "text-gold md:bg-navy-800" : "text-slate-400 hover:text-slate-100")}>
                <Icon size={20} /> <span>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
