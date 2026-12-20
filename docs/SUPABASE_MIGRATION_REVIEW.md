# Supabase migration review and safe rollout — SAMBATH AI MUSIC

**Status: reviewed for source-level issues only. Not applied to Supabase.**

## Required preflight

The GitHub repository does not contain a complete authoritative snapshot of the currently deployed Supabase schema. Before applying anything, compare the target project with these existing objects and the deployed backend:
- `profiles`, `music_jobs`, `music_assets`, and the `create_music_job_with_metadata` RPC.
- Existing subscription tables, constraints, triggers, and RLS policies.
- Existing Storage buckets and policies, especially `music-audio` and `account-media`.
- Extensions and existing policies with the same names.

Do not run the full set blindly. `CREATE TABLE IF NOT EXISTS` does not reconcile an existing table whose columns or constraints differ.

## Migration order in this branch

1. `20261220110000_subscription_payments.sql` — creates subscription plan, subscription, payment transaction, encrypted PayWay credential and webhook tables.
2. `20261220120000_admin_financial_entries.sql` — manual admin finance ledger.
3. `20261220150000_admin_security_events.sql` — backend-only admin audit events.
4. `20261220180000_music_job_provider_tasks.sql` — private mapping between local SAMBATH job IDs and external provider task IDs.
5. `20261220200000_community_feed.sql` — posts, likes, comments, reports and user blocks.
6. `20261220213000_account_media_storage.sql` — public profile avatar/cover storage bucket and owner-write policies.
7. `20261220230000_credit_wallets_and_plan_allowances.sql` — extends the subscription plan interval constraint and adds separate credit wallets/ledger. It depends on `subscription_plans` from step 1.
8. `20261220235900_ai_generation_usage_metering.sql` — private generation timing telemetry.
9. `20261221090000_atomic_credit_wallet_reservations.sql` — server-only idempotent credit holds, settlement, release and refund RPCs; no credit costs are seeded.
10. `20261221100000_music_job_credit_reservation_link.sql` — adds a nullable reservation reference to each provider-task mapping so a confirmed HeartMuLa failure can refund the exact reservation even if the earlier best-effort reference update failed.

The subscription migration filename was normalized to the standard 14-digit timestamp so it sorts before the credit-wallet migration.

## Source review corrections made

- Renamed the PayWay credential identifier column from `ctid` to `provider_credential_id`; `ctid` is a PostgreSQL system column name and must not be used as an application column.
- Explicitly revoked browser-role access to PayWay credential and webhook tables; only the backend `service_role` should access them.
- Clarified that `account-media` is intentionally **publicly readable** because the Account UI stores avatar and cover URLs using `getPublicUrl`. It must contain only images the user intends to display publicly, never private documents.
- Corrected backend CI triggers so pull requests targeting `main` run `npm run check`.
- Fixed Community Feed input validation so oversized posts/comments/reports are rejected rather than silently truncated or surfaced as database errors.
- Added server-side block/unblock routes, mutual feed hiding, comment-report visibility checks, profile display-name use, and admin moderation queue/status routes.

## Important capabilities still not production-ready

- HeartMuLa generation, task polling and private MP3 persistence are implemented in the source branch as the intended provider path. The new reservation-link migration must be applied before deploying the matching backend change. This is not production-verified: it requires the provider-task mapping migration, a valid HeartMuLa API plan/key, a read-only account check, and one owner-approved real generation test. Each HeartMuLa song uses 10 credits from the connected HeartMuLa account; failed tasks are subject to the provider's refund rules.
- ABA PayWay is only a readiness/status foundation. Checkout and recurring billing are intentionally disabled; no payment route activates subscriptions or adds credits.
- Credit wallet includes server-only atomic reserve/settle/release/refund RPCs. HeartMuLa generation now reserves the owner-configured generation cost before provider submission, settles after confirmed provider acceptance, releases definite 4xx rejections, and attempts an idempotent refund after confirmed provider failure using the durable provider-task reservation link. Ambiguous provider/network outcomes retain the hold for safe reconciliation. Owner APIs configure service costs; the Account UI displays balances and exposes Owner cost controls. There are no seeded costs or plan allowances. Monthly allowance issuance, paid top-ups, admin balance adjustments, and end-to-end DB/provider tests remain outstanding. Do not launch paid plans until these are complete.
- Community block and moderation endpoints require the Community migration to exist. The UI must be deployed only together with the matching backend release.
- Admin MFA enforcement is controlled by `ADMIN_REQUIRE_MFA`; verify the owner account's AAL2 enrollment before enabling it in Render, or the admin may be locked out.

## Safe rollout sequence

1. Export/record the current Supabase schema and confirm the project URL/region.
2. Run a read-only preflight comparing every table, column, constraint, index, policy and Storage bucket above.
3. Produce a project-specific migration plan containing only missing or compatible changes.
4. Review and approve the SQL separately.
5. Apply migrations manually in Supabase only after separate approval.
6. Run database-level tests with a non-owner test account, including cross-user isolation and RLS checks.
7. Deploy the backend to Render only after the matching migrations are confirmed applied and after separate deployment approval.
8. Test authentication, generation, private audio storage, Community Feed, reports/blocks, admin audit and account isolation.
9. Keep PayWay checkout and paid credit deductions disabled until provider sandbox tests, pricing and refund rules are approved.

**No migration, Render deployment, payment, credit deduction or GPU start is authorized by this document.**
