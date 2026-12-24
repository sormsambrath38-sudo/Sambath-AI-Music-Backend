-- Draft only: align generation_requests with the modern Credit Wallet reservation ledger.
-- Do not apply to production without explicit owner approval.
-- Abort if any existing generation request references a reservation absent from the new wallet.
do $$
begin
 if exists(select 1 from public.generation_requests gr left join public.credit_reservations cr on cr.id=gr.reservation_id where gr.reservation_id is not null and cr.id is null) then
  raise exception 'Cannot switch reservation FK: legacy or orphaned references exist.';
 end if;
end $$;
alter table public.generation_requests drop constraint if exists generation_requests_reservation_id_fkey;
alter table public.generation_requests add constraint generation_requests_reservation_id_fkey foreign key(reservation_id) references public.credit_reservations(id) on delete restrict;
comment on constraint generation_requests_reservation_id_fkey on public.generation_requests is 'Generation requests use the modern Credit Wallet reservation ledger.';
