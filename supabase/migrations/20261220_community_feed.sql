-- SAMBATH AI MUSIC — Community Feed
-- Apply this migration in Supabase SQL Editor before deploying the backend update.

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  author_display_name text not null default 'SAMBATH AI MUSIC MEMBER',
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists community_posts_visibility_created_idx
  on public.community_posts (visibility, created_at desc);
create index if not exists community_posts_user_created_idx
  on public.community_posts (user_id, created_at desc);

create table if not exists public.community_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint community_likes_post_user_unique unique (post_id, user_id)
);
create index if not exists community_likes_post_idx
  on public.community_likes (post_id);

create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_display_name text not null default 'SAMBATH AI MUSIC MEMBER',
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists community_comments_post_created_idx
  on public.community_comments (post_id, created_at asc);
create index if not exists community_comments_user_idx
  on public.community_comments (user_id);

create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  reporter_user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('spam', 'harassment', 'hate', 'sexual', 'violence', 'copyright', 'other')),
  status text not null default 'pending' check (status in ('pending', 'reviewed', 'dismissed', 'actioned')),
  created_at timestamptz not null default now(),
  constraint community_reports_post_reporter_unique unique (post_id, reporter_user_id)
);
create index if not exists community_reports_status_created_idx
  on public.community_reports (status, created_at desc);

-- The backend uses the server-side Supabase secret key after validating the
-- caller's Supabase access token. Keep direct client access blocked until
-- explicit user-facing RLS policies and moderation workflows are implemented.
alter table public.community_posts enable row level security;
alter table public.community_likes enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reports enable row level security;

revoke all on public.community_posts from anon, authenticated;
revoke all on public.community_likes from anon, authenticated;
revoke all on public.community_comments from anon, authenticated;
revoke all on public.community_reports from anon, authenticated;

grant all on public.community_posts to service_role;
grant all on public.community_likes to service_role;
grant all on public.community_comments to service_role;
grant all on public.community_reports to service_role;
