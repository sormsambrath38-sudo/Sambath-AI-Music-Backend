-- Automatic OpenAI Assistant usage ledger and atomic pilot-budget reservations.
-- Draft migration: do not apply to production until reviewed and explicitly approved.

create table if not exists public.ai_assistant_budget_periods (
  period_key text primary key,
  limit_usd numeric(14,8) not null check (limit_usd >= 0),
  settled_usd numeric(14,8) not null default 0 check (settled_usd >= 0),
  reserved_usd numeric(14,8) not null default 0 check (reserved_usd >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_assistant_budget_reservations (
  id uuid primary key default gen_random_uuid(),
  period_key text not null references public.ai_assistant_budget_periods(period_key),
  user_id uuid not null,
  operation_id uuid not null unique,
  reserved_usd numeric(14,8) not null check (reserved_usd > 0),
  settled_usd numeric(14,8),
  status text not null default 'reserved' check (status in ('reserved','settled','released')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create index if not exists ai_assistant_budget_reservations_period_status_idx
  on public.ai_assistant_budget_reservations(period_key, status);

create table if not exists public.ai_assistant_usage_events (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null unique references public.ai_assistant_budget_reservations(operation_id),
  user_id uuid not null,
  model text not null,
  action text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  total_tokens integer not null default 0 check (total_tokens >= 0),
  input_cost_usd numeric(14,8) not null check (input_cost_usd >= 0),
  output_cost_usd numeric(14,8) not null check (output_cost_usd >= 0),
  total_cost_usd numeric(14,8) not null check (total_cost_usd >= 0),
  cost_basis text not null default 'configured_token_rates',
  created_at timestamptz not null default now()
);

alter table public.ai_assistant_budget_periods enable row level security;
alter table public.ai_assistant_budget_reservations enable row level security;
alter table public.ai_assistant_usage_events enable row level security;

drop policy if exists "Admins can view assistant budget periods" on public.ai_assistant_budget_periods;
create policy "Admins can view assistant budget periods"
  on public.ai_assistant_budget_periods for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins can view assistant budget reservations" on public.ai_assistant_budget_reservations;
create policy "Admins can view assistant budget reservations"
  on public.ai_assistant_budget_reservations for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins can view assistant usage events" on public.ai_assistant_usage_events;
create policy "Admins can view assistant usage events"
  on public.ai_assistant_usage_events for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

revoke all on public.ai_assistant_budget_periods from anon, authenticated;
revoke all on public.ai_assistant_budget_reservations from anon, authenticated;
revoke all on public.ai_assistant_usage_events from anon, authenticated;
grant select on public.ai_assistant_budget_periods to authenticated;
grant select on public.ai_assistant_budget_reservations to authenticated;
grant select on public.ai_assistant_usage_events to authenticated;

create or replace function public.reserve_ai_assistant_budget(
  p_period_key text,
  p_user_id uuid,
  p_operation_id uuid,
  p_limit_usd numeric,
  p_reserve_usd numeric
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_period public.ai_assistant_budget_periods%rowtype;
  v_existing public.ai_assistant_budget_reservations%rowtype;
begin
  if p_period_key is null or length(p_period_key) < 7 or p_period_key !~ '^(\d{4}-\d{2}|pilot-[a-z0-9-]{3,40})$'
     or p_user_id is null or p_operation_id is null
     or p_limit_usd is null or p_reserve_usd is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;

     or p_user_id is null or p_operation_id is null
     or p_limit_usd <= 0 or p_reserve_usd <= 0 or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id;

  if found then
    return jsonb_build_object(
      'allowed', v_existing.status = 'reserved' or v_existing.status = 'settled',
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
  end if;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  if v_period.settled_usd + v_period.reserved_usd + p_reserve_usd > v_period.limit_usd then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'BUDGET_LIMIT_REACHED',
      'limit_usd', v_period.limit_usd,
      'settled_usd', v_period.settled_usd,
      'reserved_usd', v_period.reserved_usd
    );
  end if;

  insert into public.ai_assistant_budget_reservations(
    period_key, user_id, operation_id, reserved_usd, status
  ) values (
    p_period_key, p_user_id, p_operation_id, p_reserve_usd, 'reserved'
  );

  update public.ai_assistant_budget_periods
  set reserved_usd = reserved_usd + p_reserve_usd, updated_at = now()
  where period_key = p_period_key;

  return jsonb_build_object('allowed', true, 'duplicate', false, 'operation_id', p_operation_id);
end;
$$;

create or replace function public.settle_ai_assistant_budget(
  p_operation_id uuid,
  p_actual_cost_usd numeric,
  p_input_cost_usd numeric,
  p_output_cost_usd numeric,
  p_model text,
  p_action text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_cost_basis text default 'configured_token_rates'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
  v_actual numeric(14,8);
begin
  if p_operation_id is null or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then raise exception 'Assistant budget reservation not found'; end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('settled', true, 'duplicate', true, 'actual_cost_usd', v_res.settled_usd);
  end if;
  if v_res.status <> 'reserved' then raise exception 'Assistant budget reservation is not active'; end if;

  v_actual := round(p_actual_cost_usd, 8);
  if round(p_input_cost_usd + p_output_cost_usd, 8) <> v_actual then
    raise exception 'Input/output costs must sum to actual cost';
  end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd),
      settled_usd = settled_usd + v_actual,
      updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'settled', settled_usd = v_actual, settled_at = now()
  where operation_id = p_operation_id;

  insert into public.ai_assistant_usage_events(
    operation_id, user_id, model, action, input_tokens, output_tokens,
    total_tokens, input_cost_usd, output_cost_usd, total_cost_usd, cost_basis
  ) values (
    p_operation_id, v_res.user_id, coalesce(nullif(p_model,''),'unknown'),
    coalesce(nullif(p_action,''),'unknown'), p_input_tokens, p_output_tokens,
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8), round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  return jsonb_build_object('settled', true, 'duplicate', false, 'actual_cost_usd', v_actual);
end;
$$;

create or replace function public.release_ai_assistant_budget(p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.ai_assistant_budget_reservations%rowtype;
begin
  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then return jsonb_build_object('released', false, 'reason', 'NOT_FOUND'); end if;
  if v_res.status = 'released' then return jsonb_build_object('released', true, 'duplicate', true); end if;
  if v_res.status = 'settled' then return jsonb_build_object('released', false, 'reason', 'ALREADY_SETTLED'); end if;

  update public.ai_assistant_budget_periods
  set reserved_usd = greatest(0, reserved_usd - v_res.reserved_usd), updated_at = now()
  where period_key = v_res.period_key;

  update public.ai_assistant_budget_reservations
  set status = 'released', settled_at = now()
  where operation_id = p_operation_id;

  return jsonb_build_object('released', true, 'duplicate', false);
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.release_ai_assistant_budget(uuid) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
grant execute on function public.release_ai_assistant_budget(uuid) to service_role;
