-- SAMBATH AI MUSIC — AI generation usage telemetry for cost audit
-- Additive only: records operational timing; does not deduct credits or set prices.
-- Apply manually in the intended Supabase project after review.

begin;

create table if not exists public.ai_generation_usage_events (
  id uuid primary key default gen_random_uuid(),
  task_id text not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'ace_step',
  model text not null,
  gpu_type text,
  requested_duration_seconds integer
    check (requested_duration_seconds is null or requested_duration_seconds between 1 and 600),
  inference_steps integer
    check (inference_steps is null or inference_steps > 0),
  thinking boolean,
  status text not null default 'accepted'
    check (status in ('accepted','processing','completed','failed')),
  request_started_at timestamptz not null,
  provider_accepted_at timestamptz,
  completed_at timestamptz,
  total_elapsed_seconds numeric(14,3)
    check (total_elapsed_seconds is null or total_elapsed_seconds >= 0),
  provider_runtime_seconds numeric(14,3)
    check (provider_runtime_seconds is null or provider_runtime_seconds >= 0),
  actual_allocated_cost_usd numeric(14,6)
    check (actual_allocated_cost_usd is null or actual_allocated_cost_usd >= 0),
  cost_source text
    check (cost_source is null or cost_source in ('provider_invoice','period_allocation','benchmark_estimate')),
  cost_note text,
  created_at timestamptz not null default now()
);

create index if not exists ai_generation_usage_user_created_idx
  on public.ai_generation_usage_events (user_id, created_at desc);
create index if not exists ai_generation_usage_status_created_idx
  on public.ai_generation_usage_events (status, created_at desc);
create index if not exists ai_generation_usage_model_created_idx
  on public.ai_generation_usage_events (model, created_at desc);

alter table public.ai_generation_usage_events enable row level security;

-- Usage telemetry is private. All reads/writes go through the trusted backend.
revoke all on public.ai_generation_usage_events from public, anon, authenticated;
grant all on public.ai_generation_usage_events to service_role;

comment on table public.ai_generation_usage_events is
  'Private AI generation timing telemetry for cost analysis. Timings are not provider billing records.';
comment on column public.ai_generation_usage_events.total_elapsed_seconds is
  'Backend-observed elapsed time from request start to terminal task status; not exact GPU runtime.';
comment on column public.ai_generation_usage_events.actual_allocated_cost_usd is
  'Optional reconciled cost allocated from provider invoices or a documented cost-allocation method. Never inferred from elapsed time alone.';

commit;
