-- WEALTH AI :: 0002 RLS + audit triggers + storage

-- ---------- RLS: เปิดทุกตาราง ----------
do $$
declare t text;
begin
  -- ตารางที่เป็นของผู้ใช้ (มีคอลัมน์ user_id): เข้าถึงได้เฉพาะแถวของตัวเอง
  foreach t in array array[
    'portfolios','cost_method_changes','assets','import_batches','transactions',
    'corporate_actions','lots','lot_allocations','manual_quotes','reconciliations',
    'dca_plans','goals','watchlist','journal_entries','screener_presets',
    'alert_rules','alerts','signals','backtests'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format($p$create policy %I on public.%I for select to authenticated using (user_id = auth.uid())$p$, t || '_sel', t);
    execute format($p$create policy %I on public.%I for insert to authenticated with check (user_id = auth.uid())$p$, t || '_ins', t);
    execute format($p$create policy %I on public.%I for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())$p$, t || '_upd', t);
    execute format($p$create policy %I on public.%I for delete to authenticated using (user_id = auth.uid())$p$, t || '_del', t);
  end loop;
end $$;

-- profiles: id = auth.uid()
alter table public.profiles enable row level security;
alter table public.profiles force row level security;
create policy profiles_sel on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_ins on public.profiles for insert to authenticated with check (id = auth.uid());
create policy profiles_upd on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ข้อมูลตลาดร่วม: ผู้ใช้อ่านได้ ไม่มี policy เขียน (service role ข้าม RLS เอง)
do $$
declare t text;
begin
  foreach t in array array['fx_rates','price_cache','fundamentals_cache','news_cache','job_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy %I on public.%I for select to authenticated using (true)$p$, t || '_sel', t);
  end loop;
end $$;

-- audit_log: อ่านได้เฉพาะของตัวเอง และห้ามแก้ (เขียนผ่าน trigger SECURITY DEFINER เท่านั้น)
alter table public.audit_log enable row level security;
alter table public.audit_log force row level security;
create policy audit_log_sel on public.audit_log for select to authenticated using (owner_id = auth.uid());

-- ---------- GRANTS ----------
-- Supabase ตั้ง default privileges ให้ anon/authenticated ได้ ALL (รวม TRUNCATE ซึ่งข้าม RLS) บนของใหม่ใน public
-- จึงต้องถอนทั้งหมดก่อน แล้วให้เฉพาะที่ต้องใช้
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke insert, update, delete on public.fx_rates, public.price_cache, public.fundamentals_cache,
  public.news_cache, public.job_runs from authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ---------- Audit trigger ----------
-- SECURITY DEFINER เพราะผู้ใช้เขียน audit_log โดยตรงไม่ได้; ไม่รับ input จากผู้เรียก (ใช้เฉพาะ OLD/NEW ของ trigger)
revoke execute on function public.touch_updated_at() from public, anon, authenticated;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid;
  v_id text;
begin
  if tg_op = 'DELETE' then
    v_owner := (to_jsonb(old) ->> 'user_id')::uuid;
    v_id := to_jsonb(old) ->> 'id';
    insert into public.audit_log (user_id, owner_id, table_name, record_id, action, old_data)
    values (auth.uid(), v_owner, tg_table_name, v_id, 'DELETE', to_jsonb(old));
    return old;
  elsif tg_op = 'UPDATE' then
    v_owner := (to_jsonb(new) ->> 'user_id')::uuid;
    v_id := to_jsonb(new) ->> 'id';
    insert into public.audit_log (user_id, owner_id, table_name, record_id, action, old_data, new_data)
    values (auth.uid(), v_owner, tg_table_name, v_id, 'UPDATE', to_jsonb(old), to_jsonb(new));
    return new;
  else
    v_owner := (to_jsonb(new) ->> 'user_id')::uuid;
    v_id := to_jsonb(new) ->> 'id';
    insert into public.audit_log (user_id, owner_id, table_name, record_id, action, new_data)
    values (auth.uid(), v_owner, tg_table_name, v_id, 'INSERT', to_jsonb(new));
    return new;
  end if;
end $$;
revoke all on function public.audit_row() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'transactions','corporate_actions','assets','portfolios','reconciliations',
    'dca_plans','goals','journal_entries','import_batches','cost_method_changes'
  ] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', t || '_audit', t);
  end loop;
end $$;

-- ---------- Storage: bucket ส่วนตัวสำหรับ statement ที่อัปโหลด ----------
-- (รันได้เฉพาะบน Supabase จริง/Supabase CLI ที่มี schema storage; ถ้าไม่มีจะข้ามโดยไม่ error)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('statements', 'statements', false)
    on conflict (id) do update set public = false;

    -- path ต้องขึ้นต้นด้วย <user_id>/
    create policy statements_select on storage.objects for select to authenticated
      using (bucket_id = 'statements' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy statements_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'statements' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy statements_delete on storage.objects for delete to authenticated
      using (bucket_id = 'statements' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;

-- ---------- สร้าง profile อัตโนมัติเมื่อสมัครสมาชิก ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, display_name) values (new.id, split_part(new.email, '@', 1))
  on conflict (id) do nothing;
  insert into public.portfolios (user_id, name) values (new.id, 'พอร์ตหลัก');
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
