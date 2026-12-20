-- SAMBATH AI MUSIC: additive Admin Finance ledger
-- Apply manually in Supabase SQL Editor after reviewing this migration.
-- This table records explicit USD revenue/expense entries; it does not infer payments.
create table if not exists public.admin_financial_entries (
  id uuid primary key default gen_random_uuid(),
  entry_type text not null check (entry_type in ('revenue','expense')),
  category text not null check (char_length(trim(category)) between 1 and 60),
  amount_usd numeric(14,2) not null check (amount_usd > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  description text not null default '' check (char_length(description) <= 500),
  source text not null default 'manual' check (char_length(source) <= 80),
  occurred_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index if not exists admin_financial_entries_occurred_at_idx
  on public.admin_financial_entries (occurred_at desc);
create index if not exists admin_financial_entries_type_idx
  on public.admin_financial_entries (entry_type, occurred_at desc);

alter table public.admin_financial_entries enable row level security;
revoke all on public.admin_financial_entries from anon, authenticated;
grant all on public.admin_financial_entries to service_role;

comment on table public.admin_financial_entries is
  'Owner-entered finance ledger. Backend service-role routes enforce profiles.role=admin.';
