-- SAMBATH AI MUSIC — Community Feed foundation
-- Apply manually in Supabase SQL Editor after review. Backend service role only.
create extension if not exists pgcrypto;

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  author_display_name text not null default 'SAMBATH AI MUSIC MEMBER',
  body text not null check (char_length(trim(body)) between 1 and 5000),
  visibility text not null default 'public' check (visibility in ('public','private')),
  song_task_id text,
  like_count integer not null default 0 check (like_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
create index if not exists community_posts_feed_idx
  on public.community_posts (created_at desc) where deleted_at is null;
create index if not exists community_posts_owner_idx
  on public.community_posts (user_id, created_at desc) where deleted_at is null;

create table if not exists public.community_post_likes (
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists community_post_likes_user_idx
  on public.community_post_likes (user_id, created_at desc);

create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_display_name text not null default 'SAMBATH AI MUSIC MEMBER',
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
create index if not exists community_comments_post_idx
  on public.community_comments (post_id, created_at asc) where deleted_at is null;

create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid references public.community_posts(id) on delete cascade,
  comment_id uuid references public.community_comments(id) on delete cascade,
  reason text not null check (reason in ('spam','harassment','hate','sexual','violence','copyright','other')),
  details text not null default '' check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  created_at timestamptz not null default now(),
  constraint community_report_target_check check (
    (post_id is not null and comment_id is null) or
    (post_id is null and comment_id is not null)
  )
);
create index if not exists community_reports_status_idx
  on public.community_reports (status, created_at desc);

-- Private account blocks: blocked users' public content is hidden from the blocker.
create table if not exists public.community_user_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_user_id),
  constraint community_no_self_block check (blocker_id <> blocked_user_id)
);

alter table public.community_posts enable row level security;
alter table public.community_post_likes enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reports enable row level security;
alter table public.community_user_blocks enable row level security;

-- No direct client writes/reads: all access goes through authenticated backend APIs.
revoke all on public.community_posts, public.community_post_likes,
  public.community_comments, public.community_reports, public.community_user_blocks
  from anon, authenticated;
grant all on public.community_posts, public.community_post_likes,
  public.community_comments, public.community_reports, public.community_user_blocks
  to service_role;

comment on table public.community_posts is 'Community posts; backend validates ownership and visibility.';
comment on table public.community_reports is 'User-submitted moderation reports; owner/admin review required.';
