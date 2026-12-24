-- Draft only: provider-scoped HeartMuLa pricing and durable recovery payload.
-- Applying this migration changes schema but does not enable generation: the
-- HeartMuLa rule is deliberately disabled until separately reviewed/activated.
alter table public.credit_reservations
  add column if not exists provider text;

alter table public.generation_requests
  add column if not exists request_payload jsonb;

comment on column public.generation_requests.request_payload is
  'Service-role-only canonical generation input required to recover an accepted provider task. Never expose in user-facing queries or logs.';

create table if not exists public.provider_credit_cost_rules (
  provider text not null,
  credit_type text not null,
  credits_per_unit bigint not null check (credits_per_unit > 0),
  is_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (provider, credit_type),
  constraint provider_credit_cost_rules_provider_check check (provider in ('heartmula','suno','ace_step')),
  constraint provider_credit_cost_rules_type_check check (credit_type in ('generation','download','song_doctor'))
);

insert into public.provider_credit_cost_rules(provider,credit_type,credits_per_unit,is_enabled)
values ('heartmula','generation',10,false)
on conflict(provider,credit_type) do nothing;

comment on table public.provider_credit_cost_rules is
  'Provider-specific SAMBATH Credit prices. HeartMuLa pilot target is 10 Credits/song and remains disabled by default.';

-- Pricing configuration is backend-only; never expose it to browser roles.
alter table public.provider_credit_cost_rules enable row level security;
revoke all on table public.provider_credit_cost_rules from public, anon, authenticated;

create or replace function public.reserve_provider_user_credits(
  p_user_id uuid,
  p_credit_type text,
  p_provider text,
  p_idempotency_key text,
  p_reference_type text default null,
  p_reference_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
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
     or p_credit_type is null
     or p_credit_type not in ('generation','download','song_doctor')
     or p_provider is null
     or p_provider not in ('heartmula','suno','ace_step')
     or length(coalesce(p_idempotency_key,'')) not between 1 and 128 then
    return jsonb_build_object('ok',false,'code','INVALID_RESERVATION_INPUT');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_idempotency_key, 0));

  select * into v_existing from public.credit_reservations
  where user_id=p_user_id and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.credit_type <> p_credit_type
       or v_existing.provider is distinct from p_provider
       or v_existing.reference_type is distinct from p_reference_type
       or v_existing.reference_id is distinct from p_reference_id then
      return jsonb_build_object('ok',false,'code','IDEMPOTENCY_KEY_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'reused',true,'reservation_id',v_existing.id,
      'status',v_existing.status,'credits',v_existing.credits);
  end if;

  select credits_per_unit into v_cost from public.provider_credit_cost_rules
  where provider=p_provider and credit_type=p_credit_type and is_enabled=true;
  if not found or v_cost is null or v_cost <= 0 then
    return jsonb_build_object('ok',false,'code','PROVIDER_CREDIT_COST_NOT_CONFIGURED');
  end if;

  insert into public.user_credit_wallets(user_id,credit_type)
  values(p_user_id,p_credit_type) on conflict(user_id,credit_type) do nothing;

  select * into v_wallet from public.user_credit_wallets
  where user_id=p_user_id and credit_type=p_credit_type for update;

  v_plan_available := v_wallet.plan_balance-v_wallet.reserved_plan_balance;
  v_purchased_available := v_wallet.purchased_balance-v_wallet.reserved_purchased_balance;
  if v_plan_available+v_purchased_available < v_cost then
    return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS',
      'required',v_cost,'available',v_plan_available+v_purchased_available);
  end if;

  v_plan_hold := least(v_plan_available,v_cost);
  v_purchased_hold := v_cost-v_plan_hold;

  update public.user_credit_wallets
  set reserved_plan_balance=reserved_plan_balance+v_plan_hold,
      reserved_purchased_balance=reserved_purchased_balance+v_purchased_hold,
      updated_at=now()
  where user_id=p_user_id and credit_type=p_credit_type;

  insert into public.credit_reservations(
    user_id,credit_type,credits,plan_credits,purchased_credits,
    idempotency_key,reference_type,reference_id,provider
  ) values (
    p_user_id,p_credit_type,v_cost,v_plan_hold,v_purchased_hold,
    p_idempotency_key,p_reference_type,p_reference_id,p_provider
  ) returning * into v_reservation;

  return jsonb_build_object('ok',true,'reused',false,'reservation_id',v_reservation.id,
    'status',v_reservation.status,'credits',v_reservation.credits);
end;
$function$;

revoke all on function public.reserve_provider_user_credits(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.reserve_provider_user_credits(uuid,text,text,text,text,text) to service_role;
