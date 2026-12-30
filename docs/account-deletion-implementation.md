# Account deletion implementation notes

## Scope of this branch
This branch adds a testable orchestration service only. It is deliberately not mounted to an HTTP route and does not change the database, production services, or user accounts.

## Guardrails
- Requires the authenticated user ID to be supplied by a future server-side route, never by a client-provided target ID.
- Refuses admin-role accounts.
- Requires the exact confirmation phrase.
- Refuses deletion when rows exist in `generation_requests` or `admin_financial_entries`, because the live schema has RESTRICT foreign keys and those records must not be silently erased or reassigned.
- Refuses deletion when the user owns Community comments or posts until threaded-comment retention, shared replies, and post-media cleanup are explicitly designed.
- Refuses deletion when `song_artworks` rows exist because the referenced artwork bucket and object ownership lifecycle have not yet been verified.
- Inventories and removes files only from the currently verified buckets: `account-media` and `music-audio`.
- Calls Auth hard deletion only after known storage cleanup succeeds.
- Returns a failure result if Auth deletion fails; known storage objects may already have been removed in that partial-failure case.

## Not yet launch-ready
Before mounting a route or enabling this flow, separately verify:
1. Every Storage bucket and object ownership path, including any future artwork bucket.
2. Whether Storage objects can be owned by the user outside the two verified buckets.
3. A recent-authentication / confirmation UX and safe handling of outstanding JWTs.
4. Legal/accounting retention requirements and a policy for RESTRICT-linked records.
5. A test project with representative accounts and files.
6. Frontend account deletion UI, email/support fallback, privacy policy, and Play Console URL alignment.

## Tests
Run `npm test`. Tests use Node's built-in test runner and mocked Supabase methods; they do not connect to Supabase or call a paid provider.

## Read-only Supabase Phase 3 findings (2026-12-25)

Project inspected: `ogmbgoqukzingsmeuwjb`. No SQL writes or policy changes were made.

### Storage inventory and policies
- Verified buckets: `account-media` (public) and `music-audio` (private).
- Inventory at audit time: 5 objects in `account-media`, 7 in `music-audio`.
- `account-media` has public SELECT plus authenticated owner-scoped INSERT, UPDATE, and DELETE policies based on the first folder segment matching `auth.uid()`.
- No Storage object policies were returned for `music-audio`; current access is expected to be server/service-role mediated. Verify this against the actual deployed access paths before rollout.
- Existing object paths show user-ID-prefixed folders in both buckets, plus a top-level `community` folder in `music-audio`. The deletion service must not delete that shared folder.

### Database RLS
- All 28 inspected public tables have RLS enabled.
- The policy query returned 8 policies across `credit_ledger`, `music_jobs`, `payment_transactions`, `profiles`, `subscription_plans`, `user_credit_wallets`, and `user_subscriptions`.
- Supabase Security Advisor reported 21 public tables with RLS enabled but no policies. This may be intentional for service-role-only tables, but must be checked against table grants and every client access path. Do not add broad authenticated policies just to silence the warning.

### Security Advisor findings
- `public.is_admin()` is SECURITY DEFINER and executable by the authenticated role; review whether direct RPC execution is necessary. Do not change it until its full call graph and intended access are verified.
- Leaked-password protection is disabled; owner should review enabling it in Supabase Auth settings.
- These are audit findings only; no settings, grants, policies, or functions were changed.

### Foreign-key deletion blockers
- `generation_requests.user_id` references `auth.users(id)` with ON DELETE RESTRICT.
- `admin_financial_entries.created_by` references `auth.users(id)` with ON DELETE RESTRICT.
- A separate self-referential RESTRICT constraint exists on `community_comments.parent_comment_id, post_id`; its impact on user-owned comment cleanup must be considered in any future deletion plan.

### Community and artwork dependency hardening
- Read-only schema inspection confirmed a self-referential `community_comments` foreign key with `ON DELETE RESTRICT`, in addition to the post relationship. Deleting a parent comment can therefore be blocked by replies, including replies owned by other users.
- The service now fails closed when the account owns any `community_comments` or `community_posts` rows. This intentionally preserves discussions and their media until a reviewed retention/deletion strategy exists.
- The service also refuses deletion when `song_artworks` rows exist. The artwork metadata references a Storage bucket/path that is not yet part of the verified deletion inventory.
- These checks are conservative safeguards, not a final content-retention policy. No production data was changed.

### Additional security hardening in PR #56
- The deletion service now reads the role directly from `profiles` using the service client. It does not trust a role value passed by a caller.
- It fails closed if the profile cannot be verified and refuses Admin deletion based on the stored role.
- Added mocked tests for caller-role spoofing and profile lookup failure.
- The existing server authentication middleware resolves `req.user.id` and role from the verified bearer token plus the `profiles` row. A future route must pass only `req.user.id` to the service and must not accept a target user ID from request JSON.
