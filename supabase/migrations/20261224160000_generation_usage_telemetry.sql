-- Draft only: persist provider generation usage for pricing and Free/Paid plan analysis.
-- No existing user or job data is changed. No provider cost is guessed.
-- Apply only after explicit owner approval and local migration/RLS tests.

create table if not exists public.ai_generation_usage_events (
  task_id uuid primary key,
  provider_task_id text,
  user_id uuid not null,
  provider text not null check (provider in ('heartmula', 'suno', 'ace_step')),
  model text,
  gpu_type text,
  requested_duration_seconds integer check (requested_duration_seconds is null or requested_duration_seconds between 1 and 600),
  inference_steps integer check (inference_steps is null or inference_steps > 0),
  thinking boolean,
  status text not null check (status in ('accepted', 'processing', 'completed', 'failed')),
  request_started_at timestamptz not null,
  provider_accepted_at timestamptz not null,
  completed_at timestamptz,
  total_elapsed_seconds numeric(14,3) check (total_elapsed_seconds is null or total_elapsed_seconds >= 0),
  provider_runtime_seconds numeric(14,3) check (provider_runtime_seconds is null or provider_runtime_seconds >= 0),
  actual_allocated_cost_usd numeric(14,8) check (actual_allocated_cost_usd is null or actual_allocated_cost_usd >= 0),
  cost_source text check (cost_source is null or cost_source in ('provider_invoice', 'period_allocation', 'benchmark_estimate')),
  cost_note text,
  created_at timestamptz not null default now(),
  constraint ai_generation_usage_cost_source_pair_check
    check ((actual_allocated_cost_usd is null and cost_source is null) or
           (actual_allocated_cost_usd is not null and cost_source is not null))
);

comment on table public.ai_generation_usage_events is
  'Service-role-only generation telemetry. Unknown provider costs remain NULL until reconciled against invoices or documented allocations.';
comment on column public.ai_generation_usage_events.total_elapsed_seconds is
  'Backend wall-clock elapsed time from request start to terminal status; not provider or GPU runtime.';
comment on column public.ai_generation_usage_events.provider_runtime_seconds is
  'Provider-reported runtime only; NULL unless a trusted provider source supplies it.';
comment on column public.ai_generation_usage_events.actual_allocated_cost_usd is
  'Verified invoice, period allocation, or documented benchmark estimate. NULL means unknown, not zero.';

create unique index if not exists ai_generation_usage_provider_task_uidx
  on public.ai_generation_usage_events(provider, provider_task_id)
  where provider_task_id is not null;
create index if not exists ai_generation_usage_created_provider_idx
  on public.ai_generation_usage_events(created_at desc, provider);
create index if not exists ai_generation_usage_user_created_idx
  on public.ai_generation_usage_events(user_id, created_at desc);

-- The Admin API reads this ledger using the server-side service-role client.
-- Browser roles receive no direct privileges; RLS remains enabled as defense in depth.
alter table public.ai_generation_usage_events enable row level security;
revoke all on table public.ai_generation_usage_events from public, anon, authenticated;
grant all on table public.ai_generation_usage_events to service_role;
