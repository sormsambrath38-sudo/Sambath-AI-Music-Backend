-- SAMBATH AI MUSIC: Admin Security Audit Log
-- Apply manually in Supabase SQL Editor. Backend service role writes; Admin API reads.
create table if not exists public.admin_security_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  event_type text not null check (event_type in ('admin_access_granted','admin_access_denied','admin_mfa_required')),
  route text not null default '',
  ip_address text,
  user_agent text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_security_events_created_idx
  on public.admin_security_events (created_at desc);
create index if not exists admin_security_events_actor_idx
  on public.admin_security_events (actor_id, created_at desc);
create index if not exists admin_security_events_type_idx
  on public.admin_security_events (event_type, created_at desc);
alter table public.admin_security_events enable row level security;
revoke all on public.admin_security_events from anon, authenticated;
grant all on public.admin_security_events to service_role;
comment on table public.admin_security_events is
  'Audit log for privileged Admin API access and denied Admin access attempts. Backend service role only.';
