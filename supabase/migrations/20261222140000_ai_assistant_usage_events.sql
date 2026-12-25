-- Draft only: AI Assistant usage ledger.
-- Apply only after owner review and provider usage-contract verification.
create table if not exists public.ai_assistant_usage_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in (
    'lyrics_guide',
    'generate_lyrics',
    'review_lyrics',
    'hook_improvement',
    'vocal_direction',
    'generate_description',
    'companion'
  )),
  provider text not null check (length(btrim(provider)) between 1 and 100),
  model text not null check (length(btrim(model)) between 1 and 200),
  status text not null check (status in ('received', 'succeeded', 'failed', 'timed_out', 'cancelled')),
  input_tokens bigint null check (input_tokens is null or input_tokens >= 0),
  output_tokens bigint null check (output_tokens is null or output_tokens >= 0),
  cached_input_tokens bigint null check (cached_input_tokens is null or cached_input_tokens >= 0),
  latency_ms bigint null check (latency_ms is null or latency_ms >= 0),
  provider_cost_amount numeric(20, 8) null check (provider_cost_amount is null or provider_cost_amount >= 0),
  provider_cost_currency char(3) null,
  cost_source text null check (cost_source is null or cost_source in (
    'provider_response',
    'provider_invoice',
    'period_allocation',
    'benchmark_estimate'
  )),
  started_at timestamptz not null,
  completed_at timestamptz null,
  created_at timestamptz not null default now(),
  constraint ai_assistant_usage_cost_pair_check check (
    (provider_cost_amount is null and provider_cost_currency is null and cost_source is null)
    or
    (provider_cost_amount is not null and provider_cost_currency is not null and cost_source is not null)
  ),
  constraint ai_assistant_usage_currency_check check (
    provider_cost_currency is null or provider_cost_currency ~ '^[A-Z]{3}$'
  ),
  constraint ai_assistant_usage_completed_after_started check (
    completed_at is null or completed_at >= started_at
  )
);

create index if not exists ai_assistant_usage_user_created_idx
  on public.ai_assistant_usage_events (user_id, created_at desc);
create index if not exists ai_assistant_usage_created_idx
  on public.ai_assistant_usage_events (created_at desc);
create index if not exists ai_assistant_usage_feature_created_idx
  on public.ai_assistant_usage_events (feature, created_at desc);

alter table public.ai_assistant_usage_events enable row level security;

-- No anon/authenticated policies: client access is denied by default.
revoke all on table public.ai_assistant_usage_events from anon, authenticated;
grant all on table public.ai_assistant_usage_events to service_role;
