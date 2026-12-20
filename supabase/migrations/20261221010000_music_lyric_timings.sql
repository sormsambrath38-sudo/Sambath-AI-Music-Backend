-- Persist per-line playback timestamps for Full Player synchronized lyrics.
-- Access is intentionally backend-only: browser roles cannot read or write this table.
create table if not exists public.music_lyric_timings (
  task_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  lyrics_text text not null,
  timed_lines jsonb not null default '[]'::jsonb,
  duration_seconds numeric(10,3) not null,
  updated_at timestamptz not null default now(),
  constraint music_lyric_timings_pkey primary key (task_id, user_id),
  constraint music_lyric_timings_lines_array check (jsonb_typeof(timed_lines) = 'array'),
  constraint music_lyric_timings_duration_positive check (duration_seconds > 0)
);

alter table public.music_lyric_timings enable row level security;
revoke all on table public.music_lyric_timings from anon, authenticated;
grant all on table public.music_lyric_timings to service_role;

comment on table public.music_lyric_timings is
  'Owner-scoped timed lyric lines used by the SAMBATH AI MUSIC Full Player; accessed only through authenticated backend routes.';
