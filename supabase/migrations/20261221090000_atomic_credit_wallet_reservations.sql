-- SAMBATH AI MUSIC — atomic credit reservation, settlement and refund
-- Additive foundation. No costs, plan allowances, prices, or user balances are seeded.
-- Apply only after the live Supabase read-only preflight has been reviewed.

begin;

alter table public.user_credit_wallets
  add column if not exists reserved_plan_balance bigint not null default 0
    check (reserved_plan_balance >= 0),
  add column if not exists reserved_purchased_balance bigint not null default 0
    check (reserved_purchased_balance >= 0),
  add constraint user_credit_wallets_reserved_within_balance_check
    check (reserved_plan_balance <= plan_balance
       and reserved_purchased_balance <= purchased_balance);

create table if not exists public.credit_cost_rules (
  credit_type text primary key
    check (credit_type in ('generation','download','song_doctor')),
  credits_per_unit bigint not null check (credits_per_unit > 0),
  is_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credit_type text not null check (credit_type in ('generation','download','song_doctor')),
  credits bigint not null check (credits > 0),
  plan_credits bigint not null default 0 check (plan_credits >= 0),
  purchased_credits bigint not null default 0 check (purchased_credits >= 0),
  idempotency_key text not null,
  reference_type text,
  reference_id text,
  status text not null default 'reserved'
    check (status in ('reserved','settled','released','refunded')),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  closed_at timestamptz,
  unique (user_id, idempotency_key),
  check (plan_credits + purchased_credits = credits)
);

create index if not exists credit_reservations_user_status_idx
  on public.credit_reservations(user_id, status, created_at desc);

alter table public.credit_cost_rules enable row level security;
alter table public.credit_reservations enable row level security;
revoke all on public.credit_cost_rules, public.credit_reservations from public, anon, authenticated;
grant all on public.credit_cost_rules, public.credit_reservations to service_role;

-- Reserve according to server-owned cost rules. Available credits exclude
-- credits already held by other in-flight requests. Plan credits are used first.
create or replace function public.reserve_user_credits(
  p_user_id uuid,
  p_credit_type text,
  p_idempotency_key text,
  p_reference_type text default null,
  p_reference_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cost bigint;
  v_wallet public.user_credit_wallets%rowtype;
  v_existing public.credit_reservations%rowtype;
  v_plan_available bigint;
  v_purchased_available bigint;
  v_plan_hold bigint;
  v_purchased_hold bigint;
  v_reservation public.credit_reservations%rowtype;
begin
  if p_user_id is null
     or p_credit_type not in ('generation','download','song_doctor')
     or length(coalesce(p_idempotency_key,'')) not between 1 and 128 then
    return jsonb_build_object('ok',false,'code','INVALID_RESERVATION_INPUT');
  end if;

  -- Serialize retries using the same idempotency key before checking for an existing hold.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key, 0));

  select * into v_existing
  from public.credit_reservations
  where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.credit_type <> p_credit_type then
      return jsonb_build_object('ok',false,'code','IDEMPOTENCY_KEY_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'reused',true,'reservation_id',v_existing.id,
      'status',v_existing.status,'credits',v_existing.credits);
  end if;

  select credits_per_unit into v_cost
  from public.credit_cost_rules
  where credit_type = p_credit_type and is_enabled = true;
  if not found or v_cost is null or v_cost <= 0 then
    return jsonb_build_object('ok',false,'code','CREDIT_COST_NOT_CONFIGURED');
  end if;

  insert into public.user_credit_wallets(user_id,credit_type)
  values(p_user_id,p_credit_type)
  on conflict(user_id,credit_type) do nothing;

  select * into v_wallet
  from public.user_credit_wallets
  where user_id = p_user_id and credit_type = p_credit_type
  for update;

  v_plan_available := v_wallet.plan_balance - v_wallet.reserved_plan_balance;
  v_purchased_available := v_wallet.purchased_balance - v_wallet.reserved_purchased_balance;
  if v_plan_available + v_purchased_available < v_cost then
    return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS',
      'required',v_cost,'available',v_plan_available + v_purchased_available);
  end if;

  v_plan_hold := least(v_plan_available,v_cost);
  v_purchased_hold := v_cost - v_plan_hold;

  update public.user_credit_wallets
  set reserved_plan_balance = reserved_plan_balance + v_plan_hold,
      reserved_purchased_balance = reserved_purchased_balance + v_purchased_hold,
      updated_at = now()
  where user_id = p_user_id and credit_type = p_credit_type;

  insert into public.credit_reservations(
    user_id,credit_type,credits,plan_credits,purchased_credits,
    idempotency_key,reference_type,reference_id
  ) values (
    p_user_id,p_credit_type,v_cost,v_plan_hold,v_purchased_hold,
    p_idempotency_key,p_reference_type,p_reference_id
  ) returning * into v_reservation;

  return jsonb_build_object('ok',true,'reused',false,'reservation_id',v_reservation.id,
    'status',v_reservation.status,'credits',v_reservation.credits);
end;
$$;

-- Settle only after the provider confirms acceptance. Repeated calls are safe.
create or replace function public.settle_user_credit_reservation(
  p_reservation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res public.credit_reservations%rowtype;
begin
  select * into v_res from public.credit_reservations
  where id = p_reservation_id for update;
  if not found then return jsonb_build_object('ok',false,'code','RESERVATION_NOT_FOUND'); end if;
  if v_res.status = 'settled' then
    return jsonb_build_object('ok',true,'reused',true,'status','settled');
  end if;
  if v_res.status <> 'reserved' then
    return jsonb_build_object('ok',false,'code','RESERVATION_NOT_SETTLEABLE','status',v_res.status);
  end if;

  update public.user_credit_wallets
  set plan_balance = plan_balance - v_res.plan_credits,
      purchased_balance = purchased_balance - v_res.purchased_credits,
      reserved_plan_balance = reserved_plan_balance - v_res.plan_credits,
      reserved_purchased_balance = reserved_purchased_balance - v_res.purchased_credits,
      updated_at = now()
  where user_id = v_res.user_id and credit_type = v_res.credit_type
    and plan_balance >= v_res.plan_credits
    and purchased_balance >= v_res.purchased_credits
    and reserved_plan_balance >= v_res.plan_credits
    and reserved_purchased_balance >= v_res.purchased_credits;
  if not found then return jsonb_build_object('ok',false,'code','WALLET_RESERVATION_INCONSISTENT'); end if;

  insert into public.credit_ledger(user_id,credit_type,source,plan_delta,purchased_delta,
    reference_type,reference_id,idempotency_key,note)
  values(v_res.user_id,v_res.credit_type,'usage',-v_res.plan_credits,-v_res.purchased_credits,
    v_res.reference_type,v_res.reference_id,v_res.idempotency_key || ':settle','Generation or service usage confirmed');
  update public.credit_reservations
  set status='settled',settled_at=now(),closed_at=now()
  where id=p_reservation_id;
  return jsonb_build_object('ok',true,'reused',false,'status','settled','credits',v_res.credits);
end;
$$;

-- Release a reservation when the provider did not accept the request.
create or replace function public.release_user_credit_reservation(
  p_reservation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_res public.credit_reservations%rowtype;
begin
  select * into v_res from public.credit_reservations
  where id=p_reservation_id for update;
  if not found then return jsonb_build_object('ok',false,'code','RESERVATION_NOT_FOUND'); end if;
  if v_res.status='released' then return jsonb_build_object('ok',true,'reused',true,'status','released'); end if;
  if v_res.status<>'reserved' then
    return jsonb_build_object('ok',false,'code','RESERVATION_NOT_RELEASABLE','status',v_res.status);
  end if;
  update public.user_credit_wallets
  set reserved_plan_balance=reserved_plan_balance-v_res.plan_credits,
      reserved_purchased_balance=reserved_purchased_balance-v_res.purchased_credits,
      updated_at=now()
  where user_id=v_res.user_id and credit_type=v_res.credit_type
    and reserved_plan_balance>=v_res.plan_credits
    and reserved_purchased_balance>=v_res.purchased_credits;
  if not found then return jsonb_build_object('ok',false,'code','WALLET_RESERVATION_INCONSISTENT'); end if;
  update public.credit_reservations set status='released',closed_at=now() where id=p_reservation_id;
  return jsonb_build_object('ok',true,'reused',false,'status','released');
end;
$$;

-- Refund a settled reservation exactly once after a confirmed failed job.
create or replace function public.refund_user_credit_reservation(
  p_reservation_id uuid,
  p_note text default 'Confirmed failed generation refund'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_res public.credit_reservations%rowtype;
begin
  select * into v_res from public.credit_reservations
  where id=p_reservation_id for update;
  if not found then return jsonb_build_object('ok',false,'code','RESERVATION_NOT_FOUND'); end if;
  if v_res.status='refunded' then return jsonb_build_object('ok',true,'reused',true,'status','refunded'); end if;
  if v_res.status<>'settled' then
    return jsonb_build_object('ok',false,'code','RESERVATION_NOT_REFUNDABLE','status',v_res.status);
  end if;

  update public.user_credit_wallets
  set plan_balance=plan_balance+v_res.plan_credits,
      purchased_balance=purchased_balance+v_res.purchased_credits,
      updated_at=now()
  where user_id=v_res.user_id and credit_type=v_res.credit_type;
  insert into public.credit_ledger(user_id,credit_type,source,plan_delta,purchased_delta,
    reference_type,reference_id,idempotency_key,note)
  values(v_res.user_id,v_res.credit_type,'refund',v_res.plan_credits,v_res.purchased_credits,
    v_res.reference_type,v_res.reference_id,v_res.idempotency_key || ':refund',
    left(coalesce(p_note,'Confirmed failed generation refund'),300));
  update public.credit_reservations set status='refunded',closed_at=now() where id=p_reservation_id;
  return jsonb_build_object('ok',true,'reused',false,'status','refunded','credits',v_res.credits);
end;
$$;

revoke all on function public.reserve_user_credits(uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.settle_user_credit_reservation(uuid) from public,anon,authenticated;
revoke all on function public.release_user_credit_reservation(uuid) from public,anon,authenticated;
revoke all on function public.refund_user_credit_reservation(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_user_credits(uuid,text,text,text,text) to service_role;
grant execute on function public.settle_user_credit_reservation(uuid) to service_role;
grant execute on function public.release_user_credit_reservation(uuid) to service_role;
grant execute on function public.refund_user_credit_reservation(uuid,text) to service_role;

commit;
