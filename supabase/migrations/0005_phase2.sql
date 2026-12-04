-- WEALTH AI :: 0005 เฟส 2 — ข้อมูลตลาด, ปฏิทิน, เป้าหมายสัดส่วน, alert แบบไม่ซ้ำ, โควตา API

-- ---------- watchlist: ทิศทางของราคาเป้าหมาย ----------
alter table public.watchlist
  add column target_direction text not null default 'above' check (target_direction in ('above', 'below')),
  add column note text;

-- ---------- alerts: dedupe ----------
alter table public.alerts
  add column kind text,
  add column dedupe_key text;
create unique index alerts_dedupe_uq on public.alerts (user_id, dedupe_key) where dedupe_key is not null;

-- ---------- news_cache: dedupe ข้ามแหล่ง + สรุปไทย/ความรู้สึก (LLM เป็นตัวเลือก; ค่า null = ยังไม่ได้สรุป) ----------
alter table public.news_cache
  add column title_hash text,
  add column summary_th text,
  add column sentiment text check (sentiment in ('positive', 'neutral', 'negative')),
  add column summarized_by text,
  add column summarized_at timestamptz;
create unique index news_cache_title_uq on public.news_cache (coalesce(symbol, ''), title_hash) where title_hash is not null;
create index news_cache_symbol_idx on public.news_cache (symbol, published_at desc);

create index price_cache_symbol_date_idx on public.price_cache (symbol, price_date desc);

-- ---------- ปฏิทินเหตุการณ์ (ข้อมูลร่วม อ่านอย่างเดียว) ----------
create table public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  symbol text,                                   -- null = เหตุการณ์ทั้งตลาด (เช่น FOMC)
  kind text not null check (kind in ('earnings', 'ex_dividend', 'dividend_pay', 'fomc')),
  event_date date not null,
  detail jsonb,
  source text not null,
  fetched_at timestamptz not null default now()
);
create unique index calendar_events_uq on public.calendar_events (coalesce(symbol, ''), kind, event_date);
alter table public.calendar_events enable row level security;
create policy calendar_events_sel on public.calendar_events for select to authenticated using (true);

-- ---------- โควตาเรียก API ต่อวัน (service role เท่านั้น) ----------
create table public.provider_usage (
  provider text not null,
  day date not null,
  calls integer not null default 0,
  primary key (provider, day)
);
alter table public.provider_usage enable row level security;

-- ---------- สัดส่วนเป้าหมายต่อสินทรัพย์ (ใช้กับ Rebalance) ----------
create table public.allocation_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  asset_id uuid not null references public.assets (id) on delete cascade,
  target_pct numeric(7, 4) not null check (target_pct >= 0 and target_pct <= 100),
  unique (portfolio_id, asset_id)
);
alter table public.allocation_targets enable row level security;
alter table public.allocation_targets force row level security;
create policy allocation_targets_sel on public.allocation_targets for select to authenticated using (user_id = auth.uid());
create policy allocation_targets_ins on public.allocation_targets for insert to authenticated with check (user_id = auth.uid());
create policy allocation_targets_upd on public.allocation_targets for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy allocation_targets_del on public.allocation_targets for delete to authenticated using (user_id = auth.uid());
create trigger allocation_targets_refs before insert or update on public.allocation_targets
  for each row execute function public.enforce_owner_refs();

-- ---------- สิทธิ์ (ถอนทั้งหมดก่อนแล้วให้เฉพาะที่ต้องใช้ เหมือนเฟส 1) ----------
revoke all on public.calendar_events, public.provider_usage, public.allocation_targets from public, anon, authenticated;
grant select on public.calendar_events to authenticated;
grant select, insert, update, delete on public.allocation_targets to authenticated;
-- ผู้ใช้ไม่เขียนข้อมูลตลาดเอง; ข้อมูลตลาดอ่านได้เฉพาะผู้ล็อกอิน
revoke all on public.price_cache, public.fx_rates, public.fundamentals_cache, public.news_cache, public.job_runs from anon;
grant select on public.price_cache, public.fx_rates, public.fundamentals_cache, public.news_cache, public.job_runs to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.price_cache, public.fx_rates, public.fundamentals_cache,
      public.news_cache, public.calendar_events, public.provider_usage, public.job_runs to service_role;
    grant select on public.dca_plans, public.assets, public.watchlist, public.portfolios, public.alert_rules to service_role;
    grant select, insert on public.alerts to service_role;
  end if;
end $$;

-- ---------- สร้าง alert แบบไม่ซ้ำ: เรียกซ้ำกี่ครั้งก็ได้ 1 รอบ = 1 alert (เรียกได้เฉพาะ service role) ----------
create or replace function public.insert_alert_once(p_user uuid, p_key text, p_kind text, p_title text, p_body text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if p_key is null or length(p_key) = 0 then raise exception 'dedupe_key_required'; end if;
  insert into public.alerts (user_id, kind, dedupe_key, title, body)
  values (p_user, p_kind, p_key, p_title, p_body)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.insert_alert_once(uuid, text, text, text, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.insert_alert_once(uuid, text, text, text, text) to service_role;
  end if;
end $$;

-- ---------- นับโควตาแบบ atomic ----------
create or replace function public.bump_provider_usage(p_provider text, p_day date, p_n integer)
returns integer language sql security definer set search_path = public, pg_temp as $$
  insert into public.provider_usage (provider, day, calls) values (p_provider, p_day, p_n)
  on conflict (provider, day) do update set calls = public.provider_usage.calls + excluded.calls
  returning calls
$$;
revoke all on function public.bump_provider_usage(text, date, integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bump_provider_usage(text, date, integer) to service_role;
  end if;
end $$;
