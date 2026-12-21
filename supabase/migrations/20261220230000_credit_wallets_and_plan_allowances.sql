-- SAMBATH AI MUSIC — recurring plan allowances and separate credit wallets
-- Additive foundation only. No prices, active plans, payment provider credentials,
-- live balances, or existing user records are changed by this migration.
-- Review and apply manually in the intended Supabase project after approval.

begin;

-- Support all requested subscription intervals.
alter table public.subscription_plans
  drop constraint if exists subscription_plans_billing_interval_check;
alter table public.subscription_plans
  add constraint subscription_plans_billing_interval_check
  check (billing_interval in ('monthly','3_months','6_months','yearly'));

-- Monthly allowance is issued per monthly service cycle, including multi-month plans.
alter table public.subscription_plans
  add column if not exists generation_credits_per_cycle integer not null default 0
    check (generation_credits_per_cycle >= 0),
  add column if not exists download_credits_per_cycle integer not null default 0
    check (download_credits_per_cycle >= 0),
  add column if not exists song_doctor_credits_per_cycle integer not null default 0
    check (song_doctor_credits_per_cycle >= 0),
  add column if not exists plan_features jsonb not null default '{}'::jsonb;

-- Wallets are separated by purpose. Purchased top-ups are tracked separately
-- from plan allowances and must never be silently overwritten at renewal.
create table if not exists public.user_credit_wallets (
  user_id uuid not null references auth.users(id) on delete cascade,
  credit_type text not null check (credit_type in ('generation','download','song_doctor')),
  plan_balance bigint not null default 0 check (plan_balance >= 0),
  purchased_balance bigint not null default 0 check (purchased_balance >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, credit_type)
);

create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  credit_type text not null check (credit_type in ('generation','download','song_doctor')),
  source text not null check (source in ('plan_allowance','top_up','usage','refund','admin_adjustment','expiry')),
  plan_delta bigint not null default 0,
  purchased_delta bigint not null default 0,
  reference_type text,
  reference_id text,
  idempotency_key text,
  note text,
  created_at timestamptz not null default now(),
  check (plan_delta <> 0 or purchased_delta <> 0)
);

create unique index if not exists credit_ledger_user_idempotency_idx
  on public.credit_ledger(user_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists credit_ledger_user_created_idx
  on public.credit_ledger(user_id, created_at desc);

alter table public.user_credit_wallets enable row level security;
alter table public.credit_ledger enable row level security;

drop policy if exists "users read own credit wallets" on public.user_credit_wallets;
create policy "users read own credit wallets"
  on public.user_credit_wallets for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "users read own credit ledger" on public.credit_ledger;
create policy "users read own credit ledger"
  on public.credit_ledger for select to authenticated
  using (auth.uid() = user_id);

-- No client INSERT/UPDATE/DELETE policies: only trusted backend/service role
-- should mutate balances and ledger entries after verified payment or usage.

commit;
