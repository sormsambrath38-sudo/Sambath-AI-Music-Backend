-- SAMBATH AI MUSIC — subscription and payment foundation
-- Apply manually in Supabase SQL Editor after reviewing this migration.
-- No PayWay credentials or payment tokens are stored in client-accessible tables.

create extension if not exists pgcrypto;

create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  display_name text not null,
  billing_interval text not null check (billing_interval in ('monthly','yearly')),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency in ('USD','KHR')),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id),
  provider text not null default 'aba_payway' check (provider in ('aba_payway')),
  status text not null default 'pending'
    check (status in ('pending','active','past_due','canceled','expired')),
  provider_customer_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists user_subscriptions_user_status_idx
  on public.user_subscriptions(user_id, status);
create index if not exists user_subscriptions_period_end_idx
  on public.user_subscriptions(status, current_period_end);

create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid references public.user_subscriptions(id) on delete set null,
  provider text not null default 'aba_payway' check (provider in ('aba_payway')),
  merchant_transaction_id text not null unique,
  provider_transaction_id text unique,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null check (currency in ('USD','KHR')),
  status text not null default 'pending'
    check (status in ('pending','succeeded','failed','refunded')),
  provider_reference text,
  paid_at timestamptz,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_transactions_user_created_idx
  on public.payment_transactions(user_id, created_at desc);

-- PayWay PWT is a payment credential. Store only encrypted ciphertext here.
-- Encryption/decryption must happen in the backend with a separate environment key.
create table if not exists public.payway_payment_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid references public.user_subscriptions(id) on delete set null,
  provider_credential_id text not null,
  pwt_ciphertext text not null,
  pwt_iv text not null,
  pwt_auth_tag text not null,
  source_of_fund_masked text,
  credential_type text,
  credential_status smallint not null default 1 check (credential_status in (0,1,2)),
  token_expires_at timestamptz,
  authorized_amount numeric(12,2),
  currency text check (currency in ('USD','KHR')),
  frequency text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider_credential_id)
);

create table if not exists public.payway_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_key text not null unique,
  event_type text not null,
  merchant_transaction_id text,
  payload jsonb not null default '{}'::jsonb,
  processing_status text not null default 'received'
    check (processing_status in ('received','verified','processed','rejected','retry')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error_message text
);

-- RLS: users may view only their own subscriptions and payment history.
-- All writes, webhook processing and payment-token access are backend-only.
alter table public.subscription_plans enable row level security;
alter table public.user_subscriptions enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.payway_payment_credentials enable row level security;
alter table public.payway_webhook_events enable row level security;

-- Explicitly prevent browser roles from accessing payment credentials or webhook payloads.
revoke all on public.payway_payment_credentials, public.payway_webhook_events from public, anon, authenticated;
grant all on public.payway_payment_credentials, public.payway_webhook_events to service_role;

drop policy if exists "active plans are readable" on public.subscription_plans;
create policy "active plans are readable"
  on public.subscription_plans for select
  to authenticated
  using (is_active = true);

drop policy if exists "users read own subscriptions" on public.user_subscriptions;
create policy "users read own subscriptions"
  on public.user_subscriptions for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "users read own payments" on public.payment_transactions;
create policy "users read own payments"
  on public.payment_transactions for select
  to authenticated
  using (auth.uid() = user_id);

-- Intentionally no client policies for payment credentials or webhook events.
-- Do not expose service-role credentials in the frontend.
