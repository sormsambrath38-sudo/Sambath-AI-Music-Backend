-- Provider mapping for SAMBATH AI MUSIC jobs.
-- The public job ID remains local and is never assumed to be the provider's task ID.
-- This permits ACE-Step and HeartMuLa tasks to share one user-facing Music Library.

begin;

create table if not exists public.music_job_provider_tasks (
  local_task_id text primary key references public.music_jobs(task_id) on delete cascade,
  provider text not null check (provider in ('ace_step','heartmula')),
  provider_task_id text not null,
  created_at timestamptz not null default now(),
  unique (provider, provider_task_id)
);

create index if not exists music_job_provider_tasks_provider_idx
  on public.music_job_provider_tasks(provider, created_at desc);

alter table public.music_job_provider_tasks enable row level security;
revoke all on public.music_job_provider_tasks from public, anon, authenticated;
grant all on public.music_job_provider_tasks to service_role;

comment on table public.music_job_provider_tasks is
  'Private mapping between a SAMBATH AI MUSIC job ID and the external provider task ID. Backend service role only.';

commit;
