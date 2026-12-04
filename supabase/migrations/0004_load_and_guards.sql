-- WEALTH AI :: 0004 ledger_load (numeric -> text) + ตรวจ reference ข้ามผู้ใช้ของตารางเฟสถัดไป

-- PostgREST ส่ง numeric เป็น JSON number ซึ่งเสียความแม่นยำใน JavaScript
-- ฟังก์ชันนี้จึงส่งทุกค่า numeric เป็นข้อความ เพื่อให้ฝั่งแอปแปลงเป็น Decimal ได้ตรงตัว
-- SECURITY INVOKER: RLS ทำงานตามผู้เรียก (ไม่มีทางเห็นพอร์ตของคนอื่น)
create or replace function public.ledger_load(p_portfolio uuid) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare v jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from public.portfolios where id = p_portfolio and user_id = auth.uid()) then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'portfolio', (select jsonb_build_object('id', p.id, 'name', p.name, 'cost_method', p.cost_method,
                                           'ledger_version', p.ledger_version::text)
                  from public.portfolios p where p.id = p_portfolio),
    'assets', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'symbol', a.symbol, 'name', a.name,
                         'asset_class', a.asset_class, 'currency', a.currency, 'sector', a.sector) order by a.symbol)
                        from public.assets a where a.user_id = auth.uid()), '[]'::jsonb),
    'transactions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'type', t.type, 'executed_at', t.executed_at, 'created_at', t.created_at,
        'asset_id', t.asset_id, 'quantity', t.quantity::text, 'price', t.price::text, 'fx_rate', t.fx_rate::text,
        'fee', t.fee::text, 'amount', t.amount::text, 'currency', t.currency,
        'counter_amount', t.counter_amount::text, 'counter_currency', t.counter_currency,
        'settle_currency', t.settle_currency, 'amount_thb_actual', t.amount_thb_actual::text,
        'note', t.note, 'idempotency_key', t.idempotency_key, 'import_batch_id', t.import_batch_id,
        'deleted_at', t.deleted_at) order by t.executed_at, t.created_at, t.id)
        from public.transactions t where t.portfolio_id = p_portfolio), '[]'::jsonb),
    'corporate_actions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'action_type', c.action_type, 'asset_id', c.asset_id, 'new_asset_id', c.new_asset_id,
        'ratio_new', c.ratio_new::text, 'ratio_old', c.ratio_old::text, 'effective_at', c.effective_at,
        'created_at', c.created_at, 'note', c.note, 'idempotency_key', c.idempotency_key, 'deleted_at', c.deleted_at)
        order by c.effective_at, c.created_at, c.id)
        from public.corporate_actions c where c.portfolio_id = p_portfolio), '[]'::jsonb),
    'manual_quotes', coalesce((select jsonb_agg(jsonb_build_object('kind', q.kind, 'symbol', q.symbol,
        'value', q.value::text, 'as_of', q.as_of)) from public.manual_quotes q where q.user_id = auth.uid()), '[]'::jsonb)
  ) into v;
  return v;
end $$;
revoke all on function public.ledger_load(uuid) from public, anon, authenticated;
grant execute on function public.ledger_load(uuid) to authenticated;

-- ---------- ตรวจ reference ข้ามผู้ใช้ (ตารางที่ผู้ใช้เขียนตรงได้) ----------
create or replace function public.enforce_owner_refs() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jsonb := to_jsonb(new);
begin
  if j ? 'portfolio_id' and (j ->> 'portfolio_id') is not null and not exists (
      select 1 from public.portfolios p where p.id = (j ->> 'portfolio_id')::uuid and p.user_id = (j ->> 'user_id')::uuid) then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;
  if j ? 'asset_id' and (j ->> 'asset_id') is not null and not exists (
      select 1 from public.assets a where a.id = (j ->> 'asset_id')::uuid and a.user_id = (j ->> 'user_id')::uuid) then
    raise exception 'forbidden_asset' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.enforce_owner_refs() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['dca_plans','journal_entries','signals'] loop
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.enforce_owner_refs()', t || '_refs', t);
  end loop;
end $$;
