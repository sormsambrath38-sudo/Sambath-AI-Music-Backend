-- ABA PayWay Sandbox credit top-up settlement.
-- Adds immutable package snapshots to payment rows and an atomic, idempotent wallet settlement RPC.
-- This migration does not seed packages, create live credentials, or enable production PayWay.

-- Explicit service-role grants are required for Data API access on newly created public tables.
grant select, insert, update on table public.credit_packages to service_role;

alter table public.payment_transactions
  add column if not exists payment_purpose text,
  add column if not exists credit_package_id uuid,
  add column if not exists credit_type text,
  add column if not exists credits_granted integer,
  add column if not exists package_code_snapshot text,
  add column if not exists package_name_snapshot text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_transactions_credit_package_fk'
      and conrelid = 'public.payment_transactions'::regclass
  ) then
    alter table public.payment_transactions
      add constraint payment_transactions_credit_package_fk
      foreign key (credit_package_id)
      references public.credit_packages(id)
      on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_transactions_purpose_check'
      and conrelid = 'public.payment_transactions'::regclass
  ) then
    alter table public.payment_transactions
      add constraint payment_transactions_purpose_check
      check (payment_purpose is null or payment_purpose in ('subscription','credit_topup'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_transactions_topup_snapshot_check'
      and conrelid = 'public.payment_transactions'::regclass
  ) then
    alter table public.payment_transactions
      add constraint payment_transactions_topup_snapshot_check
      check (
        payment_purpose is distinct from 'credit_topup'
        or (
          currency = 'USD'
          and credit_type = 'generation'
          and credits_granted > 0
          and credit_package_id is not null
          and nullif(trim(package_code_snapshot), '') is not null
          and nullif(trim(package_name_snapshot), '') is not null
        )
      );
  end if;
end;
$$;

create index if not exists payment_transactions_purpose_user_created_idx
  on public.payment_transactions (payment_purpose, user_id, created_at desc);

create index if not exists payment_transactions_pending_topup_idx
  on public.payment_transactions (created_at)
  where status = 'pending' and payment_purpose = 'credit_topup';

create or replace function public.settle_payway_credit_topup(
  p_payment_id uuid,
  p_provider_transaction_id text,
  p_verified_amount numeric,
  p_verified_currency text,
  p_provider_status text,
  p_provider_reference text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_payment public.payment_transactions%rowtype;
  v_wallet public.user_credit_wallets%rowtype;
  v_ledger public.credit_ledger%rowtype;
  v_idempotency_key text;
  v_provider_tx text;
begin
  if p_payment_id is null then
    raise exception using errcode = '22023', message = 'payment_id_required';
  end if;

  if upper(coalesce(p_provider_status, '')) not in ('PAID','APPROVED','0') then
    raise exception using errcode = '22023', message = 'provider_payment_not_confirmed';
  end if;

  if p_verified_amount is null or p_verified_amount <= 0
     or upper(coalesce(p_verified_currency, '')) <> 'USD' then
    raise exception using errcode = '22023', message = 'invalid_verified_payment_amount_or_currency';
  end if;

  select *
    into v_payment
  from public.payment_transactions
  where id = p_payment_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'payment_transaction_not_found';
  end if;

  if v_payment.provider <> 'aba_payway'
     or v_payment.payment_purpose <> 'credit_topup'
     or v_payment.currency <> 'USD'
     or v_payment.credit_type <> 'generation'
     or coalesce(v_payment.credits_granted, 0) <= 0
     or v_payment.credit_package_id is null then
    raise exception using errcode = '23514', message = 'payment_is_not_a_valid_credit_topup';
  end if;

  if round(v_payment.amount, 2) <> round(p_verified_amount, 2) then
    raise exception using errcode = '23514', message = 'verified_payment_amount_mismatch';
  end if;

  v_provider_tx := nullif(trim(coalesce(p_provider_transaction_id, '')), '');

  if v_payment.status = 'succeeded' then
    v_idempotency_key := 'payway-topup:' || v_payment.id::text;

    select *
      into v_ledger
    from public.credit_ledger
    where user_id = v_payment.user_id
      and idempotency_key = v_idempotency_key
      and source = 'top_up'
      and credit_type = 'generation'
      and plan_delta = 0
      and purchased_delta = v_payment.credits_granted
      and reference_type = 'payment_transaction'
      and reference_id = v_payment.id::text;

    if not found then
      raise exception using errcode = '23514', message = 'succeeded_payment_missing_matching_topup_ledger';
    end if;

    if v_provider_tx is not null
       and v_payment.provider_transaction_id is not null
       and v_payment.provider_transaction_id <> v_provider_tx then
      raise exception using errcode = '23514', message = 'provider_transaction_id_conflict';
    end if;

    return jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'payment_id', v_payment.id,
      'credits_granted', v_payment.credits_granted,
      'credit_type', v_payment.credit_type
    );
  end if;

  if v_payment.status <> 'pending' then
    raise exception using errcode = '23514', message = 'payment_is_not_pending';
  end if;

  if v_payment.provider_transaction_id is not null
     and v_provider_tx is not null
     and v_payment.provider_transaction_id <> v_provider_tx then
    raise exception using errcode = '23514', message = 'provider_transaction_id_conflict';
  end if;

  v_idempotency_key := 'payway-topup:' || v_payment.id::text;

  insert into public.user_credit_wallets (user_id, credit_type)
  values (v_payment.user_id, 'generation')
  on conflict (user_id, credit_type) do nothing;

  select *
    into v_wallet
  from public.user_credit_wallets
  where user_id = v_payment.user_id
    and credit_type = 'generation'
  for update;

  update public.user_credit_wallets
  set purchased_balance = purchased_balance + v_payment.credits_granted,
      updated_at = now()
  where user_id = v_payment.user_id
    and credit_type = 'generation';

  insert into public.credit_ledger (
    user_id, credit_type, source, plan_delta, purchased_delta,
    reference_type, reference_id, idempotency_key, note
  )
  values (
    v_payment.user_id, 'generation', 'top_up', 0, v_payment.credits_granted,
    'payment_transaction', v_payment.id::text, v_idempotency_key,
    'ABA PayWay Sandbox credit top-up: ' || v_payment.package_code_snapshot
  );

  update public.payment_transactions
  set status = 'succeeded',
      provider_transaction_id = coalesce(v_provider_tx, provider_transaction_id),
      provider_reference = coalesce(nullif(trim(p_provider_reference), ''), provider_reference),
      paid_at = coalesce(paid_at, now()),
      updated_at = now()
  where id = v_payment.id;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'payment_id', v_payment.id,
    'credits_granted', v_payment.credits_granted,
    'credit_type', v_payment.credit_type
  );
end;
$function$;

revoke all on function public.settle_payway_credit_topup(uuid,text,numeric,text,text,text)
  from public, anon, authenticated;
grant execute on function public.settle_payway_credit_topup(uuid,text,numeric,text,text,text)
  to service_role;

comment on function public.settle_payway_credit_topup(uuid,text,numeric,text,text,text) is
  'Backend-only atomic and idempotent settlement for verified ABA PayWay credit top-ups. Never call before Check Transaction confirms payment.';
