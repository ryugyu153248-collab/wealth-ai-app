-- WEALTH AI :: 0001 schema
-- ตัวเลขเงิน / จำนวนหุ้น / FX ใช้ numeric ทั้งหมด (ห้าม float)
-- ธุรกรรม (transactions + corporate_actions) คือแหล่งข้อมูลหลัก (ledger)
-- lots / lot_allocations เป็น "ข้อมูลที่คำนวณจาก ledger" เก็บไว้เพื่ออ่านเร็ว และถูกสร้างใหม่ทุกครั้งที่ ledger เปลี่ยน

-- gen_random_uuid() มีในตัวตั้งแต่ Postgres 13 จึงไม่ต้องติดตั้ง pgcrypto (กัน extension ไปสร้างฟังก์ชันใน public)

-- ---------- enums ----------
-- asset_class: เพิ่มชนิดใหม่ภายหลังได้ด้วย  alter type asset_class add value 'thai_stock';
create type asset_class as enum ('stock', 'etf');
create type cost_method as enum ('WAC', 'FIFO');
create type tx_type as enum (
  'buy', 'sell', 'dividend', 'tax', 'fee',
  'fx_exchange', 'deposit', 'withdraw',
  'share_adjustment', 'cash_adjustment'
);
create type corp_action_type as enum ('split', 'reverse_split', 'symbol_change');

-- ---------- helper ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  base_currency text not null default 'THB' check (base_currency in ('THB')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------- portfolios ----------
create table public.portfolios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null check (length(trim(name)) > 0),
  base_currency text not null default 'THB',
  cost_method cost_method not null default 'WAC',
  -- ใช้ทำ optimistic concurrency ร่วมกับ row lock ใน ledger_apply
  ledger_version bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.portfolios (user_id);
create trigger portfolios_touch before update on public.portfolios
  for each row execute function public.touch_updated_at();

create table public.cost_method_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  from_method cost_method not null,
  to_method cost_method not null,
  impact jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------- assets ----------
create table public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  symbol text not null check (symbol = upper(trim(symbol)) and length(symbol) > 0),
  name text,
  asset_class asset_class not null default 'stock',
  currency text not null default 'USD',
  sector text,
  exchange text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, symbol)
);
create trigger assets_touch before update on public.assets
  for each row execute function public.touch_updated_at();

-- ---------- import_batches ----------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  source text not null,                 -- csv_template | dime_statement | dime_email | dime_screenshot
  file_name text,
  file_sha256 text,
  storage_path text,                    -- ไฟล์ต้นฉบับใน Storage (private)
  rows_total integer not null default 0,
  rows_inserted integer not null default 0,
  rows_skipped integer not null default 0,
  created_at timestamptz not null default now()
);
create index on public.import_batches (portfolio_id, created_at desc);

-- ---------- transactions ----------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  type tx_type not null,
  executed_at timestamptz not null,
  asset_id uuid references public.assets (id),
  quantity numeric(38, 12),             -- buy/sell: >0 ; share_adjustment: มีเครื่องหมาย
  price numeric(38, 12),                -- USD ต่อหุ้น
  fx_rate numeric(38, 12),              -- THB ต่อ 1 USD ณ เวลารายการ
  fee numeric(38, 12) not null default 0 check (fee >= 0),   -- ค่าธรรมเนียม USD
  amount numeric(38, 12),               -- dividend/tax/fee (USD) / deposit/withdraw/fx_exchange (ต้นทาง) / cash_adjustment (มีเครื่องหมาย)
  currency text check (currency in ('THB', 'USD')),          -- สกุลของ amount
  counter_amount numeric(38, 12),       -- fx_exchange: ยอดที่ได้รับ
  counter_currency text check (counter_currency in ('THB', 'USD')),
  settle_currency text check (settle_currency in ('THB', 'USD')),  -- buy/sell/dividend/tax/fee จ่าย/รับเป็นสกุลไหน
  amount_thb_actual numeric(38, 12),    -- ยอดบาทจริงจากแอป (ถ้ามี) ใช้เทียบกับที่คำนวณ
  note text,
  idempotency_key text not null,
  import_batch_id uuid references public.import_batches (id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, idempotency_key),
  constraint tx_buy_sell_shape check (
    type not in ('buy', 'sell') or (
      asset_id is not null and quantity > 0 and price > 0 and fx_rate > 0
      and settle_currency is not null)
  ),
  constraint tx_cash_shape check (
    type not in ('deposit', 'withdraw') or (amount > 0 and currency is not null)
  ),
  constraint tx_fx_shape check (
    type <> 'fx_exchange' or (
      amount > 0 and counter_amount > 0 and currency is not null
      and counter_currency is not null and currency <> counter_currency)
  ),
  constraint tx_adjust_reason check (
    type not in ('share_adjustment', 'cash_adjustment') or length(trim(coalesce(note, ''))) > 0
  )
);
create index on public.transactions (portfolio_id, executed_at, created_at);
create index on public.transactions (asset_id);

-- ---------- corporate_actions ----------
create table public.corporate_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  action_type corp_action_type not null,
  asset_id uuid not null references public.assets (id),
  new_asset_id uuid references public.assets (id),     -- symbol_change
  ratio_new numeric(38, 12),                            -- split 4:1 -> new=4, old=1 ; reverse 1:10 -> new=1, old=10
  ratio_old numeric(38, 12),
  effective_at timestamptz not null,
  note text,
  idempotency_key text not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (portfolio_id, idempotency_key),
  constraint ca_shape check (
    (action_type = 'symbol_change' and new_asset_id is not null and new_asset_id <> asset_id)
    or (action_type in ('split', 'reverse_split') and ratio_new > 0 and ratio_old > 0)
  )
);
create index on public.corporate_actions (portfolio_id, effective_at);

-- ---------- lots / lot_allocations (derived) ----------
create table public.lots (
  id uuid primary key,                   -- = id ของ transaction ที่สร้าง lot (buy / share_adjustment)
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  asset_id uuid not null references public.assets (id),
  acquired_at timestamptz not null,
  qty_original numeric(38, 12) not null,
  qty_remaining numeric(38, 12) not null check (qty_remaining >= 0),
  principal_usd numeric(38, 12) not null,   -- Σ qty*price ของส่วนที่เหลือ
  principal_thb numeric(38, 12) not null,   -- Σ qty*price*fx
  qty_fx numeric(38, 12) not null,          -- Σ qty*fx  (ใช้แยกกำไรหุ้น/ค่าเงินแบบตรงตัว)
  fee_usd numeric(38, 12) not null default 0,
  fee_thb numeric(38, 12) not null default 0,
  computed_at timestamptz not null default now()
);
create index on public.lots (portfolio_id, asset_id);

create table public.lot_allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  sell_tx_id uuid not null references public.transactions (id) on delete cascade,
  lot_id uuid not null references public.lots (id) on delete cascade,
  qty numeric(38, 12) not null,
  cost_thb numeric(38, 12) not null,        -- principal + fee ของส่วนที่ตัด
  cost_usd numeric(38, 12) not null,
  realized_stock_thb numeric(38, 12) not null,
  realized_fx_thb numeric(38, 12) not null,
  realized_fee_thb numeric(38, 12) not null,
  unique (sell_tx_id, lot_id)
);

-- ---------- fx_rates (ข้อมูลตลาดร่วม; เขียนผ่าน service role เท่านั้น) ----------
create table public.fx_rates (
  id uuid primary key default gen_random_uuid(),
  pair text not null default 'USDTHB',
  rate_date date not null,
  rate numeric(38, 12) not null check (rate > 0),
  source text not null,
  data_class text not null check (data_class in ('realtime', 'delayed', 'end_of_day')),
  fetched_at timestamptz not null default now(),
  flagged boolean not null default false,
  unique (pair, rate_date, source)
);

-- ราคา/FX ที่ผู้ใช้กรอกเอง (เฟส 1 ใช้แทนข้อมูลตลาด; ติดป้ายว่า "กรอกเอง")
create table public.manual_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null check (kind in ('price', 'fx')),
  symbol text not null,                  -- ticker หรือ 'USDTHB'
  value numeric(38, 12) not null check (value > 0),
  as_of timestamptz not null default now(),
  unique (user_id, kind, symbol)
);

-- ---------- reconciliations ----------
create table public.reconciliations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  as_of timestamptz not null default now(),
  items jsonb not null,                  -- [{kind:'shares'|'cash', key, app, system, diff}]
  adjusted boolean not null default false,
  reason text,
  created_at timestamptz not null default now()
);

-- ---------- ตารางสำหรับเฟสถัดไป (สร้างโครงไว้พร้อม RLS) ----------
create table public.dca_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  portfolio_id uuid not null references public.portfolios (id) on delete cascade,
  asset_id uuid not null references public.assets (id),
  name text not null,
  amount_thb numeric(38, 12) not null check (amount_thb > 0),
  frequency text not null check (frequency in ('weekly', 'biweekly', 'monthly')),
  day_of_cycle integer,
  start_date date not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  is_emergency_fund boolean not null default false,
  target_amount_thb numeric(38, 12) not null check (target_amount_thb > 0),
  current_amount_thb numeric(38, 12) not null default 0,
  due_date date,
  created_at timestamptz not null default now()
);
create table public.watchlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  symbol text not null,
  target_price numeric(38, 12),
  created_at timestamptz not null default now(),
  unique (user_id, symbol)
);
create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  asset_id uuid references public.assets (id),
  transaction_id uuid references public.transactions (id) on delete set null,
  reason text not null,
  target_price numeric(38, 12),
  review_date date,
  created_at timestamptz not null default now()
);
create table public.screener_presets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  universe text not null,
  weights jsonb not null,
  created_at timestamptz not null default now()
);
create table public.alert_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  kind text not null,
  params jsonb not null default '{}'::jsonb,
  channel text not null default 'in_app',
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  rule_id uuid references public.alert_rules (id) on delete set null,
  title text not null,
  body text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  asset_id uuid references public.assets (id),
  rule text not null,
  payload jsonb not null,
  data_as_of timestamptz not null,
  created_at timestamptz not null default now()
);
create table public.backtests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  params jsonb not null,
  result jsonb,
  created_at timestamptz not null default now()
);

-- cache ข้อมูลตลาด (ร่วมทุกผู้ใช้; เขียนด้วย service role เท่านั้น)
create table public.price_cache (
  symbol text not null,
  price_date date not null,
  open numeric(38, 12), high numeric(38, 12), low numeric(38, 12),
  close numeric(38, 12) not null,
  adj_close numeric(38, 12),
  volume numeric(38, 0),
  source text not null,
  data_class text not null check (data_class in ('realtime', 'delayed', 'end_of_day')),
  fetched_at timestamptz not null default now(),
  flagged boolean not null default false,
  flag_reason text,
  primary key (symbol, price_date, source)
);
create table public.fundamentals_cache (
  symbol text not null,
  as_of date not null,
  source text not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (symbol, as_of, source)
);
create table public.news_cache (
  id uuid primary key default gen_random_uuid(),
  symbol text,
  url text not null,
  headline text not null,
  source text not null,
  published_at timestamptz not null,
  fetched_at timestamptz not null default now(),
  unique (url)
);

-- ---------- audit_log / job_runs ----------
create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id uuid,                          -- ผู้ทำรายการ (auth.uid())
  owner_id uuid,                         -- เจ้าของข้อมูล
  table_name text not null,
  record_id text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_log (owner_id, created_at desc);
create index on public.audit_log (table_name, record_id);

create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  status text not null check (status in ('running', 'success', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  detail jsonb
);
