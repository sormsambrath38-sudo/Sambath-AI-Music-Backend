-- SAMBATH AI MUSIC — user-confirmed line-level lyric synchronization.
-- No existing song, audio, or lyrics are modified.
begin;

create table if not exists public.song_lyric_timings (
  task_id text not null references public.music_jobs(task_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  timings jsonb not null default '[]'::jsonb
    check (jsonb_typeof(timings) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (task_id, user_id)
);

create index if not exists song_lyric_timings_user_updated_idx
  on public.song_lyric_timings (user_id, updated_at desc);

alter table public.song_lyric_timings enable row level security;
revoke all on public.song_lyric_timings from public, anon, authenticated;
grant all on public.song_lyric_timings to service_role;

comment on table public.song_lyric_timings is
  'Owner-scoped line start timestamps used by SAMBATH AI MUSIC Full Player lyric synchronization. Backend service role only.';

commit;
