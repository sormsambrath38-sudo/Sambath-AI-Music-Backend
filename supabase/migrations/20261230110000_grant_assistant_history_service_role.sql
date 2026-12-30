-- Grant the private AI Assistant history tables to the server-side service role only.
-- RLS remains enabled with no client policies; anon/authenticated remain denied.
grant select, insert, update, delete
  on table public.assistant_conversations, public.assistant_messages
  to service_role;
