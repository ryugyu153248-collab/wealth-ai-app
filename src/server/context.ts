import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SupabaseStore } from "@/lib/service/supabaseStore";

/** ต้องล็อกอิน; คืน client ของผู้ใช้ (RLS ทำงานด้วย JWT ของผู้ใช้) + พอร์ตหลัก */
export async function getCtx() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: pf, error } = await supabase.from("portfolios").select("id, name, cost_method").order("created_at").limit(1).maybeSingle();
  if (error || !pf) throw new Error("ไม่พบพอร์ตของผู้ใช้ (ตรวจว่ารัน migration และ trigger สร้างพอร์ตแล้ว)");
  return { supabase, user, portfolioId: pf.id as string, store: new SupabaseStore(supabase) };
}
