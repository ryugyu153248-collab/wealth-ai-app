-- WEALTH AI :: 0003 ledger RPC
-- การเขียน ledger ทั้งหมดผ่านฟังก์ชันเหล่านี้เท่านั้น (ผู้ใช้ไม่มีสิทธิ์ DML ตรง ๆ บนตาราง ledger)
-- ทุกฟังก์ชันเป็น SECURITY DEFINER และตรวจ auth.uid() เองทุกครั้ง

-- ---------- ปิดสิทธิ์เขียนตรงบนตาราง ledger ----------
revoke insert, update, delete on public.transactions, public.corporate_actions,
  public.lots, public.lot_allocations, public.import_batches,
  public.reconciliations, public.cost_method_changes from authenticated;
revoke insert, update, delete on public.portfolios from authenticated;
grant insert (name) on public.portfolios to authenticated;
grant update (name) on public.portfolios to authenticated;

-- ---------- ตรวจความเป็นเจ้าของของ reference ----------
create or replace function public.assert_assets_owned(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_bad integer;
begin
  select count(*) into v_bad
  from unnest(p_ids) as x(id)
  where x.id is not null
    and not exists (select 1 from public.assets a where a.id = x.id and a.user_id = auth.uid());
  if v_bad > 0 then
    raise exception 'forbidden_asset' using errcode = '42501';
  end if;
end $$;
revoke all on function public.assert_assets_owned(uuid[]) from public, anon, authenticated;

-- ---------- ตรวจจำนวนหุ้นไม่ติดลบ (ด่านสุดท้ายในฐานข้อมูล) ----------
-- เดินตาม ledger ตามลำดับ (เวลา, created_at, id) เหมือนกับ engine ฝั่ง TypeScript
create or replace function public.validate_no_negative_shares(p_portfolio uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  v_qty jsonb := '{}'::jsonb;
  v_cur numeric;
  v_move numeric;
  v_eps constant numeric := 0.000000000001;
  v_sym text;
begin
  if not exists (select 1 from public.portfolios where id = p_portfolio and user_id = auth.uid()) then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;

  for r in
    select executed_at as at, created_at, id, type::text as kind, asset_id, quantity as q,
           null::numeric as rn, null::numeric as ro, null::uuid as new_asset
    from public.transactions
    where portfolio_id = p_portfolio and deleted_at is null
      and type in ('buy', 'sell', 'share_adjustment')
    union all
    select effective_at, created_at, id, action_type::text, asset_id, null, ratio_new, ratio_old, new_asset_id
    from public.corporate_actions
    where portfolio_id = p_portfolio and deleted_at is null
    order by 1, 2, 3
  loop
    v_cur := coalesce((v_qty ->> r.asset_id::text)::numeric, 0);
    if r.kind = 'buy' then
      v_cur := v_cur + r.q;
    elsif r.kind = 'sell' then
      v_cur := v_cur - r.q;
    elsif r.kind = 'share_adjustment' then
      v_cur := v_cur + r.q;
    elsif r.kind in ('split', 'reverse_split') then
      v_cur := v_cur * r.rn / r.ro;
    elsif r.kind = 'symbol_change' then
      v_move := v_cur;
      v_cur := 0;
      v_qty := jsonb_set(v_qty, array[r.new_asset::text],
        to_jsonb(coalesce((v_qty ->> r.new_asset::text)::numeric, 0) + v_move));
    end if;

    if v_cur < -v_eps then
      select symbol into v_sym from public.assets where id = r.asset_id;
      raise exception 'negative_shares:%', coalesce(v_sym, r.asset_id::text)
        using errcode = 'P0001';
    end if;
    if abs(v_cur) <= v_eps then v_cur := 0; end if;
    v_qty := jsonb_set(v_qty, array[r.asset_id::text], to_jsonb(v_cur));
  end loop;
end $$;
revoke all on function public.validate_no_negative_shares(uuid) from public, anon, authenticated;
grant execute on function public.validate_no_negative_shares(uuid) to authenticated;

-- ---------- แทนที่ lots / lot_allocations ด้วยค่าที่คำนวณจาก ledger ----------
create or replace function public._replace_derived(p_portfolio uuid, p_lots jsonb, p_allocs jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid();
begin
  -- ป้องกันซ้ำชั้นที่สอง: ฟังก์ชันภายในนี้ต้องแตะได้เฉพาะพอร์ตของผู้เรียกเอง
  if v_uid is null or not exists (select 1 from public.portfolios where id = p_portfolio and user_id = v_uid) then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;
  perform public.assert_assets_owned(
    array(select (e ->> 'asset_id')::uuid from jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) e));

  delete from public.lot_allocations where portfolio_id = p_portfolio;
  delete from public.lots where portfolio_id = p_portfolio;

  insert into public.lots
  select (jsonb_populate_record(null::public.lots,
      jsonb_build_object('computed_at', now(), 'fee_usd', 0, 'fee_thb', 0) || e
      || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio))).*
  from jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) e;

  insert into public.lot_allocations
  select (jsonb_populate_record(null::public.lot_allocations,
      jsonb_build_object('id', gen_random_uuid()) || e
      || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio))).*
  from jsonb_array_elements(coalesce(p_allocs, '[]'::jsonb)) e;
end $$;
revoke all on function public._replace_derived(uuid, jsonb, jsonb) from public, anon, authenticated;

-- ---------- ledger_apply ----------
-- p_ops: [{table:'transactions'|'corporate_actions', op:'insert'|'update'|'soft_delete'|'restore', id?, data?}]
-- ทุกอย่างอยู่ใน transaction เดียว: ถ้าบรรทัดใดผิดพลาด ทั้งหมด rollback
create or replace function public.ledger_apply(
  p_portfolio uuid,
  p_expected_version bigint,
  p_ops jsonb,
  p_lots jsonb,
  p_allocs jsonb,
  p_batch jsonb default null,
  p_recon jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ver bigint;
  v_op jsonb;
  v_tbl text;
  v_kind text;
  v_data jsonb;
  v_id uuid;
  v_old jsonb;
  v_n integer;
  v_ins integer := 0;
  v_upd integer := 0;
  v_ids uuid[] := '{}';
  v_exec timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- LOCK: กันการบันทึกพร้อมกันของพอร์ตเดียวกัน
  select ledger_version into v_ver
  from public.portfolios where id = p_portfolio and user_id = v_uid
  for update;
  if not found then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;
  if v_ver <> p_expected_version then
    raise exception 'version_conflict:%', v_ver using errcode = 'P0002';
  end if;

  if p_batch is not null then
    insert into public.import_batches
    select (jsonb_populate_record(null::public.import_batches,
      jsonb_build_object('id', gen_random_uuid(), 'created_at', now(),
                         'rows_total', 0, 'rows_inserted', 0, 'rows_skipped', 0) || p_batch
      || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio))).*;
  end if;

  for v_op in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) loop
    v_tbl := v_op ->> 'table';
    v_kind := v_op ->> 'op';
    v_data := coalesce(v_op -> 'data', '{}'::jsonb);
    v_id := nullif(v_op ->> 'id', '')::uuid;

    if v_tbl not in ('transactions', 'corporate_actions') then
      raise exception 'bad_table:%', v_tbl;
    end if;

    v_ids := v_ids || array[
      nullif(v_data ->> 'asset_id', '')::uuid,
      nullif(v_data ->> 'new_asset_id', '')::uuid];

    if v_kind = 'insert' then
      v_exec := coalesce((v_data ->> 'executed_at')::timestamptz, (v_data ->> 'effective_at')::timestamptz);
      if v_exec is null then raise exception 'missing_date'; end if;
      if v_exec > now() + interval '1 day' then raise exception 'future_date'; end if;

      if v_tbl = 'transactions' then
        insert into public.transactions
        select (jsonb_populate_record(null::public.transactions,
          jsonb_build_object('id', gen_random_uuid(), 'fee', 0, 'created_at', now(), 'updated_at', now())
          || v_data || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio,
                                          'deleted_at', null))).*
        on conflict (portfolio_id, idempotency_key) do nothing;
      else
        insert into public.corporate_actions
        select (jsonb_populate_record(null::public.corporate_actions,
          jsonb_build_object('id', gen_random_uuid(), 'created_at', now(), 'updated_at', now())
          || v_data || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio,
                                          'deleted_at', null))).*
        on conflict (portfolio_id, idempotency_key) do nothing;
      end if;
      get diagnostics v_n = row_count;
      if v_n = 0 then
        -- ข้อมูลที่ lots คำนวณมาตั้งอยู่บนสมมติฐานว่าแถวถูกเพิ่ม จึงต้อง rollback ทั้งก้อน
        raise exception 'idempotency_conflict:%', v_data ->> 'idempotency_key' using errcode = '23505';
      end if;
      v_ins := v_ins + v_n;

    elsif v_kind in ('update', 'soft_delete', 'restore') then
      if v_id is null then raise exception 'missing_id'; end if;
      if v_tbl = 'transactions' then
        select to_jsonb(t) into v_old from public.transactions t
        where t.id = v_id and t.portfolio_id = p_portfolio and t.user_id = v_uid for update;
      else
        select to_jsonb(c) into v_old from public.corporate_actions c
        where c.id = v_id and c.portfolio_id = p_portfolio and c.user_id = v_uid for update;
      end if;
      if v_old is null then raise exception 'not_found:%', v_id using errcode = 'P0002'; end if;

      if v_kind = 'soft_delete' then
        v_data := v_old || jsonb_build_object('deleted_at', now());
      elsif v_kind = 'restore' then
        v_data := v_old || jsonb_build_object('deleted_at', null);
      else
        v_exec := coalesce((v_data ->> 'executed_at')::timestamptz, (v_data ->> 'effective_at')::timestamptz);
        if v_exec is not null and v_exec > now() + interval '1 day' then raise exception 'future_date'; end if;
        -- ห้ามเปลี่ยนเจ้าของ/พอร์ต/คีย์/เวลาสร้าง
        v_data := v_old || v_data || jsonb_build_object(
          'id', v_id, 'user_id', v_uid, 'portfolio_id', p_portfolio,
          'created_at', v_old -> 'created_at', 'idempotency_key', v_old -> 'idempotency_key',
          'deleted_at', v_old -> 'deleted_at');
      end if;
      v_data := v_data || jsonb_build_object('updated_at', now());

      if v_tbl = 'transactions' then
        update public.transactions t set
          type = r.type, executed_at = r.executed_at, asset_id = r.asset_id, quantity = r.quantity,
          price = r.price, fx_rate = r.fx_rate, fee = r.fee, amount = r.amount, currency = r.currency,
          counter_amount = r.counter_amount, counter_currency = r.counter_currency,
          settle_currency = r.settle_currency, amount_thb_actual = r.amount_thb_actual,
          note = r.note, deleted_at = r.deleted_at, updated_at = r.updated_at
        from (select (jsonb_populate_record(null::public.transactions, v_data)).*) r
        where t.id = v_id;
      else
        update public.corporate_actions c set
          action_type = r.action_type, asset_id = r.asset_id, new_asset_id = r.new_asset_id,
          ratio_new = r.ratio_new, ratio_old = r.ratio_old, effective_at = r.effective_at,
          note = r.note, deleted_at = r.deleted_at, updated_at = r.updated_at
        from (select (jsonb_populate_record(null::public.corporate_actions, v_data)).*) r
        where c.id = v_id;
      end if;
      v_upd := v_upd + 1;
    else
      raise exception 'bad_op:%', v_kind;
    end if;
  end loop;

  perform public.assert_assets_owned(v_ids);

  if p_recon is not null then
    insert into public.reconciliations
    select (jsonb_populate_record(null::public.reconciliations,
      jsonb_build_object('id', gen_random_uuid(), 'created_at', now(), 'adjusted', false) || p_recon
      || jsonb_build_object('user_id', v_uid, 'portfolio_id', p_portfolio))).*;
  end if;

  perform public.validate_no_negative_shares(p_portfolio);
  perform public._replace_derived(p_portfolio, p_lots, p_allocs);

  update public.portfolios set ledger_version = ledger_version + 1 where id = p_portfolio
  returning ledger_version into v_ver;

  return jsonb_build_object('version', v_ver, 'inserted', v_ins, 'updated', v_upd);
end $$;
revoke all on function public.ledger_apply(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.ledger_apply(uuid, bigint, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------- เปลี่ยนวิธีคิดต้นทุน WAC <-> FIFO ----------
create or replace function public.set_cost_method(
  p_portfolio uuid,
  p_expected_version bigint,
  p_method cost_method,
  p_impact jsonb,
  p_lots jsonb,
  p_allocs jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ver bigint;
  v_old cost_method;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select ledger_version, cost_method into v_ver, v_old
  from public.portfolios where id = p_portfolio and user_id = v_uid for update;
  if not found then
    raise exception 'forbidden_portfolio' using errcode = '42501';
  end if;
  if v_ver <> p_expected_version then
    raise exception 'version_conflict:%', v_ver using errcode = 'P0002';
  end if;
  if v_old = p_method then
    raise exception 'same_method';
  end if;

  insert into public.cost_method_changes (user_id, portfolio_id, from_method, to_method, impact)
  values (v_uid, p_portfolio, v_old, p_method, coalesce(p_impact, '{}'::jsonb));

  update public.portfolios set cost_method = p_method where id = p_portfolio;
  perform public._replace_derived(p_portfolio, p_lots, p_allocs);
  update public.portfolios set ledger_version = ledger_version + 1 where id = p_portfolio
  returning ledger_version into v_ver;

  return jsonb_build_object('version', v_ver);
end $$;
revoke all on function public.set_cost_method(uuid, bigint, cost_method, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.set_cost_method(uuid, bigint, cost_method, jsonb, jsonb, jsonb) to authenticated;
