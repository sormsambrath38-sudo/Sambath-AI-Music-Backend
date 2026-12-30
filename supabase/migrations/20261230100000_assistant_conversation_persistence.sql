-- Persist private AI Assistant conversations and messages.
-- Backend service role performs all access; RLS intentionally has no client policies.
create table if not exists public.assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assistant_conversations_title_length check (char_length(title) between 1 and 120),
  constraint assistant_conversations_id_user_unique unique (id, user_id)
);

create index if not exists assistant_conversations_user_updated_idx
  on public.assistant_conversations (user_id, updated_at desc)
  where archived_at is null;

create table if not exists public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 20000),
  request_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint assistant_messages_request_role_unique unique (conversation_id, request_id, role),
  constraint assistant_messages_conversation_owner_fk
    foreign key (conversation_id, user_id)
    references public.assistant_conversations(id, user_id) on delete cascade
);

create index if not exists assistant_messages_conversation_created_idx
  on public.assistant_messages (conversation_id, created_at asc, id asc);
create index if not exists assistant_messages_user_created_idx
  on public.assistant_messages (user_id, created_at desc);

alter table public.assistant_conversations enable row level security;
alter table public.assistant_messages enable row level security;

comment on table public.assistant_conversations is
  'Private SAMBATH AI MUSIC assistant conversation metadata. Accessed only by authenticated backend service role.';
comment on table public.assistant_messages is
  'Private SAMBATH AI MUSIC assistant message history. Accessed only by authenticated backend service role.';
