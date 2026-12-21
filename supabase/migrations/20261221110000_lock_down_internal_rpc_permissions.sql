-- SAMBATH AI MUSIC — restrict internal SECURITY DEFINER RPC execution.
-- Trigger functions remain installed and are invoked by PostgreSQL triggers.
-- Song metadata mutations are performed only by the trusted backend service role.
-- is_admin() remains callable by authenticated users because the existing
-- profiles SELECT RLS policy calls it to grant Owner/Admin profile visibility.

begin;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

revoke all on function public.create_song_metadata(text,text,text,text,text,text,integer,boolean)
  from public, anon, authenticated;
revoke all on function public.edit_song_metadata(text,text,text)
  from public, anon, authenticated;
revoke all on function public.restore_song_version(text,integer)
  from public, anon, authenticated;

grant execute on function public.is_admin() to authenticated;

drop policy if exists "users read own subscriptions" on public.user_subscriptions;
create policy "users read own subscriptions"
  on public.user_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "users read own payments" on public.payment_transactions;
create policy "users read own payments"
  on public.payment_transactions for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "users read own credit wallets" on public.user_credit_wallets;
create policy "users read own credit wallets"
  on public.user_credit_wallets for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "users read own credit ledger" on public.credit_ledger;
create policy "users read own credit ledger"
  on public.credit_ledger for select to authenticated
  using ((select auth.uid()) = user_id);

commit;
