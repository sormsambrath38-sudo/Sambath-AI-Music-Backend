-- SAMBATH AI MUSIC — READ-ONLY Supabase preflight
-- Safe to run in Supabase SQL Editor. SELECT statements only; no schema/data changes.
-- Review output before applying any migration.

-- 1) Confirm project context (do not expose secrets).
select current_database() as database_name, current_user as database_role, now() as checked_at;

-- 2) Existing application tables and columns relevant to the pending migrations.
select table_schema, table_name, ordinal_position, column_name, data_type,
       is_nullable, column_default
from information_schema.columns
where table_schema in ('public','storage')
  and table_name in (
    'profiles','music_jobs','music_assets','song_metadata',
    'subscription_plans','user_subscriptions','payment_transactions',
    'credit_wallets','credit_transactions','user_credit_wallets','credit_ledger','credit_cost_rules','credit_reservations','ai_generation_usage_events',
    'music_job_provider_tasks','song_lyric_timings',
    'community_posts','community_comments','community_reports',
    'community_user_blocks','objects','buckets'
  )
order by table_schema, table_name, ordinal_position;

-- 3) Constraints and indexes on the core tables. This helps verify FK types,
-- uniqueness (especially music_jobs.task_id), and existing migration objects.
select n.nspname as schema_name, t.relname as table_name,
       c.conname as constraint_name, c.contype as constraint_type,
       pg_get_constraintdef(c.oid, true) as definition
from pg_constraint c
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
where n.nspname in ('public','storage')
  and t.relname in (
    'profiles','music_jobs','music_assets','song_metadata',
    'subscription_plans','user_subscriptions','payment_transactions',
    'credit_wallets','credit_transactions','user_credit_wallets','credit_ledger','credit_cost_rules','credit_reservations','ai_generation_usage_events',
    'music_job_provider_tasks','song_lyric_timings'
  )
order by n.nspname, t.relname, c.conname;

-- 4) Existing RLS policies for relevant tables.
select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_policies
where schemaname in ('public','storage')
  and tablename in (
    'profiles','music_jobs','music_assets','song_metadata',
    'subscription_plans','user_subscriptions','payment_transactions',
    'credit_wallets','credit_transactions','user_credit_wallets','credit_ledger','credit_cost_rules','credit_reservations','ai_generation_usage_events',
    'music_job_provider_tasks','song_lyric_timings',
    'community_posts','community_comments','community_reports',
    'community_user_blocks','objects'
  )
order by schemaname, tablename, policyname;

-- 5) Confirm the deployed RPC signature and security attributes.
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as identity_arguments,
       pg_get_function_result(p.oid) as result_type,
       p.prosecdef as security_definer,
       pg_get_userbyid(p.proowner) as owner
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_music_job_with_metadata','is_admin','handle_new_user','reserve_user_credits','settle_user_credit_reservation','release_user_credit_reservation','refund_user_credit_reservation')
order by p.proname, identity_arguments;

-- 6) Existing Storage buckets and policies (bucket visibility matters).
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('music-audio','account-media')
order by id;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by policyname;

-- 7) Existing triggers on relevant application tables.
select event_object_schema, event_object_table, trigger_name,
       event_manipulation, action_timing, action_statement
from information_schema.triggers
where event_object_schema = 'public'
  and event_object_table in ('profiles','music_jobs','music_assets','song_metadata')
order by event_object_table, trigger_name;
