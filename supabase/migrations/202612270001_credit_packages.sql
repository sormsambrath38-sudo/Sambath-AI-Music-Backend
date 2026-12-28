-- Credit top-up package catalog.
-- Safe to apply repeatedly. No packages are seeded and no payments or credits are issued.
create table if not exists public.credit_packages (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  display_name text not null,
  description text,
  credits integer not null check (credits > 0 and credits <= 1000000),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'USD' check (currency in ('USD','KHR')),
  is_active boolean not null default false,
  sort_order integer not null default 100,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint credit_packages_code_format check (code ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  constraint credit_packages_name_length check (char_length(trim(display_name)) between 2 and 80)
);

create index if not exists credit_packages_active_sort_idx
  on public.credit_packages (is_active, sort_order, amount);

alter table public.credit_packages enable row level security;

drop policy if exists "authenticated users read active credit packages" on public.credit_packages;
create policy "authenticated users read active credit packages"
  on public.credit_packages for select to authenticated
  using (is_active = true);

comment on table public.credit_packages is
  'Owner-managed catalog of purchasable generation credit bundles. Catalog only; payment settlement is handled separately.';
