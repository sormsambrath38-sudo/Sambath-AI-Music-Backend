# Monthly Membership Plan Credit Grants — Database Contract

Status: design specification only. This document does not authorize applying a migration to Supabase, changing production data, enabling live payments, merging, or deploying.

## Confirmed product rules

- Monthly Membership Plan Credits are issued one cycle at a time.
- A 3-month term has three monthly grant cycles; a 6-month term has six; a yearly term has twelve.
- Unused Plan Credits expire at the end of their own cycle.
- Purchased Credits do not expire as a result of a Plan Credit cycle ending.
- Plan Credits are consumed before Purchased Credits.
- Reservations must retain the exact grant-lot origin of each reserved Plan Credit.
- A pending reservation may outlive a grant's expiry. Its reserved amount must remain held until the reservation is settled or released.
- If a confirmed generation/service failure is refunded after its original Plan grant expired, that expired portion is compensated as Purchased Credits. Unexpired Plan allocations return to their original grant. Purchased allocations return to Purchased Credits.
- All grant, reserve, settle, release, expiry, and refund operations must be idempotent and transactional.

## Required source-of-truth model

### `plan_credit_grants`

One row per user, subscription, cycle, and credit type.

Required fields:
- `id uuid primary key`
- `user_id uuid not null references auth.users(id)`
- `subscription_id uuid not null references user_subscriptions(id)`
- `credit_type text not null`
- `cycle_number integer not null check (cycle_number > 0)`
- `granted_credits integer not null check (granted_credits >= 0)`
- `remaining_credits integer not null check (remaining_credits >= 0)`
- `reserved_credits integer not null default 0 check (reserved_credits >= 0)`
- `granted_at timestamptz not null`
- `expires_at timestamptz not null`
- `status text not null` (active, expired, exhausted)
- `idempotency_key text not null unique`
- created/updated timestamps

Invariants:
- `remaining_credits <= granted_credits`
- `reserved_credits <= remaining_credits`
- Spendable amount is `remaining_credits - reserved_credits`.
- Expiry only removes the spendable amount. Reserved credits are retained until their reservation closes.
- No client role may directly insert or update grant rows.

### `credit_reservation_allocations`

One row per reservation allocation, preserving source grant identity.

Required fields:
- `id uuid primary key`
- `reservation_id uuid not null references credit_reservations(id)`
- `grant_id uuid not null references plan_credit_grants(id)`
- `credits integer not null check (credits > 0)`
- created timestamp

A unique key on (reservation_id, grant_id) is appropriate if each reservation aggregates at most one allocation per grant. Allocation rows must be immutable after reservation creation except for an explicitly modeled lifecycle state if partial settlement is supported.

Purchased allocations remain represented by the existing reservation's `purchased_credits` amount; no Purchased Credit grant lot is needed for this feature.

## Required transactional RPC behavior

### Reserve

- Lock the wallet and eligible grant rows in a consistent order.
- Select only active, unexpired grants with spendable balance.
- Allocate Plan Credits FIFO by earliest `expires_at`.
- Use Purchased Credits only for the remaining shortfall.
- Fail atomically if total available balance is insufficient.
- Insert allocation rows and reservation row in the same transaction.
- Keep wallet aggregate balances synchronized with grant totals.

### Settle

- Lock reservation and allocation/grant rows.
- Deduct each grant's exact reserved allocation from both remaining and reserved amounts.
- Deduct the reservation's Purchased allocation from Purchased wallet balances.
- Insert usage ledger entries idempotently.
- Mark reservation settled atomically.

### Release

- Lock reservation and allocations.
- For each allocation, release the reserved hold.
- If the source grant is still valid, the released amount becomes spendable again.
- If the grant expired while the job was pending, released credits are expired, not restored as spendable Plan Credits.
- Release Purchased reservations back to Purchased balance.
- Mark reservation released atomically.

### Expiry

- Process grants where `expires_at <= now()` and status is not expired.
- Expire only `remaining_credits - reserved_credits`.
- Preserve outstanding reserved amounts for open reservations.
- Write an expiry ledger entry only for the amount actually expired.
- Never mutate Purchased balances.
- Mark grant expired even when reserved credits remain, so no new reservations can draw from it.

### Refund

- Refund only a settled reservation and only once.
- Return Purchased allocation to Purchased Credits.
- For each Plan allocation:
  - if original grant has not expired and subscription entitlement is still valid, restore it to that same grant;
  - otherwise credit the same amount to Purchased Credits.
- Insert ledger entries with stable idempotency keys derived from reservation and allocation.
- Mark reservation refunded atomically.
- Do not recreate an expired Plan grant or extend its expiry.

## Legacy wallet cutover — mandatory unresolved item

The live wallet contains existing aggregate Plan and Purchased balances. The original wallet migration file is missing from the GitHub branch, so the exact historical semantics and constraints cannot be verified from repository source.

Before any migration is authored or applied:
1. Recover the exact original wallet migration from Git history, backup, or the project migration archive.
2. Reconcile the live table and RPC definitions with that migration.
3. Decide and test a non-lossy conversion of existing Plan balances into a clearly labeled legacy grant, preserving the user's current available balance and any reserved balance.
4. Ensure conversion is idempotent and cannot duplicate credits if rerun.
5. Compare aggregate wallet balances to the grant ledger before enabling the new reserve RPC.

Do not infer historical grants from current balance alone. Do not reset, overwrite, or silently seed any wallet.

## Security and verification requirements

- RPCs must use explicit schema-qualified object names and a hardened search path.
- Revoke execution from PUBLIC, anon, and authenticated unless a specific authenticated caller path is deliberately designed and checked.
- Prefer service-role-only execution for internal membership grant jobs.
- Enable RLS on new public tables and expose no direct client write policies.
- Verify user ownership inside every RPC; never trust a user_id supplied by the client.
- Add database integration tests for concurrent reserve attempts, retry/idempotency, partial multi-grant allocation, expiry with outstanding reservations, release after expiry, settle after expiry, refund before/after expiry, split refunds, and legacy cutover.
- Run Supabase security advisors and compare all wallet aggregates before enabling this implementation.

## Current implementation boundary

The JavaScript schedule and policy helper modules are pure planning/test code. They do not write balances and are not yet wired to database RPCs. No migration is included until the missing historical wallet migration and legacy balance semantics are recovered.
