# AI Assistant, Download and Storage Usage Schema Design

Status: design proposal only. No migration or production database change is included.

## Goals
Provide auditable usage and cost reporting for AI Assistant requests, music generation, downloads and stored media. Separate measured charges, allocated costs, estimates and unknown values. Never infer GPU cost from elapsed time or provider charges from user credits.

## Existing capabilities observed
The current project already contains:
- `ai_generation_usage_events`: generation task/provider/model, requested duration, status, request/provider timestamps, backend elapsed time, optional provider runtime and allocated cost.
- `music_assets`, `song_artworks`, `user_song_library`: existing asset, artwork and library records.
- `credit_transactions`, `user_credit_wallets`, `credit_ledger`, `credit_reservations`: customer credit accounting.
- `credit_cost_rules`: credit conversion rules by credit type.
- `generation_requests`, `music_job_provider_tasks`: request idempotency and provider task mapping.

Keep `ai_generation_usage_events` as the generation telemetry source. Do not create duplicate generation telemetry.

## A. AI Assistant usage
If the complete schema audit confirms there is no equivalent table, consider an append-only usage event table with:
- UUID id; unique request_id idempotency key; authenticated user_id.
- feature (chat, lyrics, song_description, song_doctor); provider; exact model identifier.
- status (received, succeeded, failed, timed_out, cancelled).
- input_tokens, output_tokens, cached_input_tokens as nullable non-negative integers from provider metadata.
- latency_ms as measured server-side elapsed time, not provider compute time.
- provider_cost_amount and provider_cost_currency, nullable unless supplied by verified provider response/invoice.
- cost_source (provider_response, provider_invoice, period_allocation, benchmark_estimate).
- started_at, completed_at, created_at.
- tightly allow-listed non-secret metadata.

Do not store prompt bodies, full lyrics, access tokens, API keys or personal data in finance telemetry by default. Never invent token counts or costs; unknown values remain NULL.

## B. Download and delivery usage
Use existing `music_assets` as canonical asset references. If no current event table captures delivery, consider an append-only event table with:
- UUID id; unique request_id; user_id; asset_id reference.
- delivery_type (signed_url, direct_download, share_copy).
- status (requested, delivered, failed, expired).
- file_size_bytes and egress_bytes as nullable measured values.
- provider and region where known; requested_at, completed_at, created_at.

Issuing a signed URL is not proof of download. Count completed downloads only when delivery is verifiably observed. Do not equate file size with actual egress when delivery can be partial or cached.

## C. Storage inventory and cost allocation
Prefer periodic snapshots, not a row for every read. Candidate fields:
- UUID id; asset_id reference where available.
- bucket and object_key_hash (avoid exposing private object URLs).
- measured file_size_bytes; storage_class and region where provider-reported.
- observed_at; retention_state (active, archived, pending_delete, deleted).
- provider_cost_amount, provider_cost_currency and cost_source only when supported by billing exports or documented allocation.

Storage cost should be allocated from provider billing/export data and measured byte-time where available. File size alone is not a bill. Distinguish object inventory from billed storage.

## Shared accounting conventions
- Preserve original provider currency and amount. Add FX rate, source and conversion timestamp in a finance-allocation layer if USD reporting is needed.
- Use integer bytes and token counts; use decimal/numeric monetary types, not binary floating point.
- Make ingestion idempotent with unique request/provider identifiers.
- Keep raw events append-only where practical; corrections should be explicit adjustment/reconciliation events.
- Separate provider cost from customer credit consumption and subscription revenue.
- RLS: users see only their own permitted summaries; raw provider cost and cross-user reports remain Admin-only.
- Service-role writes remain server-side. No client direct writes to telemetry.
- Apply retention limits to diagnostics; do not store prompts or lyrics in finance telemetry.

## Finance dashboard measures
Show separate totals for measured provider cost, invoice/period allocated cost, benchmark estimates, unknown/unreconciled requests, customer credits consumed, verified downloads, measured egress bytes, stored bytes and billed storage cost (only when billing data exists). Show coverage counts and reporting period. Never convert unknown costs to zero or label estimates as actual.

## Rollout gates
1. Inspect the complete schema, constraints, indexes, RLS policies and backend call sites for equivalent tracking.
2. Confirm provider token/cost metadata contracts before implementing assistant usage writes.
3. Confirm storage provider billing/egress capabilities before claiming actual delivery or storage costs.
4. Finalize exact names and retention policy; avoid duplicating asset or wallet data.
5. Test idempotency, unknown-cost handling, currency precision, partial downloads and failed requests.
6. Prepare migration and RLS review in a separate PR.
7. Obtain explicit owner approval before applying any production Supabase migration.
8. Deploy only after review and non-production testing.

## Explicitly out of scope
No SQL migration or production SQL execution; no RLS or privilege changes; no provider API calls, keys or paid subscriptions; no credit/plan/wallet changes; no Render changes, merge or deployment; and no assumption that storage provider exposes per-request egress or per-object billing.
