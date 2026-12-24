-- Harden assistant budget idempotency and settlement input validation.
-- Safe follow-up migration: does not create provider credentials or enable paid AI.
-- Apply only after review and explicit production approval.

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
  if p_period_key is null
     or length(p_period_key) < 7
     or p_period_key !~ '^([0-9]{4}-[0-9]{2}|pilot-[a-z0-9-]{3,40})$'
     or p_user_id is null
     or p_operation_id is null
     or p_limit_usd is null
     or p_reserve_usd is null
     or p_limit_usd <= 0
     or p_reserve_usd <= 0
     or p_reserve_usd > p_limit_usd then
    raise exception 'Invalid assistant budget reservation parameters';
  end if;

  -- Serialize all retries of one operation ID, even if a caller changes period.
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 0));

  insert into public.ai_assistant_budget_periods(period_key, limit_usd)
  values (p_period_key, p_limit_usd)
  on conflict (period_key) do nothing;

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = p_period_key
  for update;

  if v_period.limit_usd <> p_limit_usd then
    raise exception 'Budget limit mismatch for period';
  end if;

  select * into v_existing
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if found then
    if v_existing.user_id <> p_user_id
       or v_existing.period_key <> p_period_key
       or v_existing.reserved_usd <> p_reserve_usd then
      raise exception 'Assistant budget operation idempotency conflict';
    end if;

    return jsonb_build_object(
      'allowed', v_existing.status in ('reserved', 'settled'),
      'duplicate', true,
      'status', v_existing.status,
      'operation_id', v_existing.operation_id
    );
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

  return jsonb_build_object(
    'allowed', true,
    'duplicate', false,
    'operation_id', p_operation_id
  );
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
  v_period public.ai_assistant_budget_periods%rowtype;
  v_existing_event public.ai_assistant_usage_events%rowtype;
begin
  if p_operation_id is null
     or p_actual_cost_usd is null or p_actual_cost_usd < 0
     or p_input_cost_usd is null or p_input_cost_usd < 0
     or p_output_cost_usd is null or p_output_cost_usd < 0
     or p_input_tokens is null or p_input_tokens < 0
     or p_output_tokens is null or p_output_tokens < 0
     or p_input_tokens::bigint + p_output_tokens::bigint > 2147483647 then
    raise exception 'Invalid assistant budget settlement parameters';
  end if;

  select * into v_res
  from public.ai_assistant_budget_reservations
  where operation_id = p_operation_id
  for update;

  if not found then
    raise exception 'Assistant budget reservation not found';
  end if;

  if v_res.status = 'settled' then
    select * into v_existing_event
    from public.ai_assistant_usage_events
    where operation_id = p_operation_id;

    if not found
       or v_existing_event.input_tokens <> p_input_tokens
       or v_existing_event.output_tokens <> p_output_tokens
       or v_existing_event.total_cost_usd <> round(p_actual_cost_usd, 8)
       or v_existing_event.input_cost_usd <> round(p_input_cost_usd, 8)
       or v_existing_event.output_cost_usd <> round(p_output_cost_usd, 8)
       or v_existing_event.model <> coalesce(nullif(p_model,''),'unknown')
       or v_existing_event.action <> coalesce(nullif(p_action,''),'unknown')
       or v_existing_event.cost_basis <> coalesce(nullif(p_cost_basis,''),'configured_token_rates') then
      raise exception 'Assistant budget settlement idempotency conflict';
    end if;

    return jsonb_build_object(
      'settled', true,
      'duplicate', true,
      'actual_cost_usd', v_res.settled_usd
    );
  end if;

  if v_res.status <> 'reserved' then
    raise exception 'Assistant budget reservation is not active';
  end if;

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
    p_input_tokens + p_output_tokens, round(p_input_cost_usd, 8),
    round(p_output_cost_usd, 8), v_actual,
    coalesce(nullif(p_cost_basis,''),'configured_token_rates')
  );

  select * into v_period
  from public.ai_assistant_budget_periods
  where period_key = v_res.period_key;

  return jsonb_build_object(
    'settled', true,
    'duplicate', false,
    'actual_cost_usd', v_actual,
    'over_budget', (v_period.settled_usd + v_period.reserved_usd) > v_period.limit_usd
  );
end;
$$;

revoke all on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
revoke all on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.reserve_ai_assistant_budget(text, uuid, uuid, numeric, numeric) to service_role;
grant execute on function public.settle_ai_assistant_budget(uuid, numeric, numeric, numeric, text, text, integer, integer, text) to service_role;
