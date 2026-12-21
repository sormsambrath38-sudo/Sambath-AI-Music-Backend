-- Backend uses the Supabase service role to enforce authorization in API routes.
-- These three read-only tables were missing SELECT privileges for service_role.
-- Grant only the read permission needed by the existing account APIs.
GRANT SELECT ON TABLE
  public.user_credit_wallets,
  public.user_subscriptions,
  public.subscription_plans
TO service_role;
