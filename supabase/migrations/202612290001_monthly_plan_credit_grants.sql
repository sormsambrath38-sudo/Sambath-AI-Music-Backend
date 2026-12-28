-- Monthly Membership Plan Credit grant lots and reservation allocation records.
-- Additive schema only: does not alter existing wallet balances or RPC behavior.
-- Do not apply to production until the legacy wallet migration and RPC replacement
-- are reviewed and an integration test plan is approved.

create table if not exists public.plan_credit_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid not null references public.user_subscriptions(id) on delete restrict,
  credit_type text not null
    check (credit_type in ('generation', 'download', 'song_doctor')),
  cycle_number integer not null check (cycle_number > 0),
  granted_credits bigint not null check (granted_credits > 0),
  remaining_credits bigint not null check (
    remaining_credits >= 0 and remaining_credits <= granted_credits
  ),
  reserved_credits bigint not null default 0 check (
    reserved_credits >= 0 and reserved_credits <= remaining_credits
  ),
  granted_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'active'
    check (status in ('active', 'expired', 'exhausted')),
  idempotency_key text not null unique
    check (char_length(idempotency_key) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plan_credit_grants_expiry_after_grant
    check (expires_at > granted_at),
  constraint plan_credit_grants_subscription_cycle_unique
    unique (subscription_id, cycle_number, credit_type)
);

create index if not exists plan_credit_grants_user_spendable_idx
  on public.plan_credit_grants (user_id, credit_type, expires_at, granted_at)
  where status = 'active';

create index if not exists plan_credit_grants_expiry_idx
  on public.plan_credit_grants (expires_at, id)
  where status = 'active';

create table if not exists public.credit_reservation_allocations (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null
    references public.credit_reservations(id) on delete restrict,
  grant_id uuid not null
    references public.plan_credit_grants(id) on delete restrict,
  credits bigint not null check (credits > 0),
  created_at timestamptz not null default now(),
  constraint credit_reservation_allocations_reservation_grant_unique
    unique (reservation_id, grant_id)
);

create index if not exists credit_reservation_allocations_grant_idx
  on public.credit_reservation_allocations (grant_id, reservation_id);

alter table public.plan_credit_grants enable row level security;
alter table public.credit_reservation_allocations enable row level security;

-- No direct Data API access. Backend RPCs will be the only supported access path.
revoke all on table public.plan_credit_grants from public, anon, authenticated;
revoke all on table public.credit_reservation_allocations from public, anon, authenticated;
grant select, insert, update, delete on table public.plan_credit_grants to service_role;
grant select, insert, update, delete on table public.credit_reservation_allocations to service_role;

comment on table public.plan_credit_grants is
  'Monthly Membership Plan Credit lots. Remaining and reserved values are maintained transactionally by trusted backend RPCs.';
comment on table public.credit_reservation_allocations is
  'Immutable source allocation of Plan Credits held by a reservation, used for correct settle, release, and refund behavior.';
