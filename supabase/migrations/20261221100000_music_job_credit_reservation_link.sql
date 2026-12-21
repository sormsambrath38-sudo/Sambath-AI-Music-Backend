-- SAMBATH AI MUSIC — durable provider-job to credit-reservation link.
-- Additive and idempotent. Apply only after reviewing the target Supabase schema.
begin;

alter table public.music_job_provider_tasks
  add column if not exists reservation_id uuid
  references public.credit_reservations(id) on delete set null;

create index if not exists music_job_provider_tasks_reservation_idx
  on public.music_job_provider_tasks(reservation_id)
  where reservation_id is not null;

comment on column public.music_job_provider_tasks.reservation_id is
  'Exact SAMBATH credit reservation for this accepted generation job; used for idempotent refunds after confirmed provider failure.';

commit;
