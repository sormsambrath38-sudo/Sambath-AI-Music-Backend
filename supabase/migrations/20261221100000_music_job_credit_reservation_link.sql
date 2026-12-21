-- SAMBATH AI MUSIC — durable link from a provider job to its credit reservation.
-- This lets a confirmed provider failure refund the exact reservation even if
-- the best-effort reference_type/reference_id update failed.
-- Additive migration: review against live schema before applying.

begin;

alter table public.music_job_provider_tasks
  add column if not exists reservation_id uuid
  references public.credit_reservations(id) on delete set null;

create index if not exists music_job_provider_tasks_reservation_idx
  on public.music_job_provider_tasks(reservation_id)
  where reservation_id is not null;

comment on column public.music_job_provider_tasks.reservation_id is
  'Exact SAMBATH credit reservation associated with this accepted generation job; used for idempotent failure refunds.';

commit;
