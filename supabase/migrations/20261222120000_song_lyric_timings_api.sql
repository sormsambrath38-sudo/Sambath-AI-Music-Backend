-- Full Player lyric timing storage.
-- Existing production table is retained; this migration only adds the lyrics hash
-- needed to invalidate timestamps when a user edits song lyrics.
create table if not exists public.song_lyric_timings (
  task_id text not null references public.music_jobs(task_id),
  user_id uuid not null references auth.users(id),
  timings jsonb not null default '[]'::jsonb check (jsonb_typeof(timings) = 'array'),
  lyrics_hash text,
  updated_at timestamptz not null default now(),
  primary key (task_id, user_id)
);

alter table public.song_lyric_timings
  add column if not exists lyrics_hash text;

alter table public.song_lyric_timings enable row level security;

revoke all on table public.song_lyric_timings from anon, authenticated;
grant all on table public.song_lyric_timings to service_role;

comment on table public.song_lyric_timings is
  'Owner-scoped line start timestamps used by SAMBATH AI MUSIC Full Player lyric synchronization. Backend service role only.';
