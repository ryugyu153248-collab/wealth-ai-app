-- shim ขั้นต่ำให้ Postgres ธรรมดาทำงานเหมือน Supabase (ไม่ใช่ stack เต็มของ Supabase)
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public, auth to anon, authenticated;
-- จำลอง default privileges ของ Supabase จริง: ของใหม่ใน public ให้ anon/authenticated ได้ ALL โดยอัตโนมัติ
-- (ทำให้เทสต์เข้มเท่าของจริง — ถ้า migration ไม่ถอนสิทธิ์เอง เทสต์ security ต้องล้ม)
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to service_role;

-- shim ของ Storage (เฉพาะส่วนที่ migration ใช้) เพื่อทดสอบ policy ของ bucket private
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
grant usage on schema storage to authenticated, anon;
grant select, insert, delete on storage.objects to authenticated;
