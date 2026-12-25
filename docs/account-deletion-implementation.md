# Account deletion implementation notes

## Scope of this branch
This branch adds a testable orchestration service only. It is deliberately not mounted to an HTTP route and does not change the database, production services, or user accounts.

## Guardrails
- Requires the authenticated user ID to be supplied by a future server-side route, never by a client-provided target ID.
- Refuses admin-role accounts.
- Requires the exact confirmation phrase.
- Refuses deletion when rows exist in `generation_requests` or `admin_financial_entries`, because the live schema has RESTRICT foreign keys and those records must not be silently erased or reassigned.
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
