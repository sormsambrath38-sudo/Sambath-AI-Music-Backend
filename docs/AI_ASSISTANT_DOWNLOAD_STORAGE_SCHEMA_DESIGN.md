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


## Focused Supabase schema audit (2026-12-22)

A read-only inspection of the current project's public schema confirmed the following implementation facts:

- A focused table-name search for names containing `assistant`, `download`, `storage` or `usage` returned only `ai_generation_usage_events`. This is evidence that no obviously named assistant/download/storage event table exists; it is not proof that no differently named equivalent exists.
- `ai_generation_usage_events` has a unique `task_id`, required `user_id`, `provider`, `model`, `status` and `request_started_at`; optional requested duration, inference steps, thinking, provider acceptance/completion timestamps, backend elapsed seconds, provider runtime, allocated USD cost, cost source and cost note.
- Its status constraint permits only `accepted`, `processing`, `completed` and `failed`. Cost source is constrained to `provider_invoice`, `period_allocation` or `benchmark_estimate`. Provider runtime and allocated cost must be non-negative when present.
- `music_assets` already records task/user ownership, bucket name, object path, MIME type and optional file size. `song_artworks` similarly records task/user, bucket, object path, MIME type, file size and primary-artwork state.
- `user_song_library` records ownership and library interactions, including favorites, last played time, play count and archive time. It is not a verified download-event ledger.
- `generation_requests` already provides per-user idempotency keys, request hashes, reservation/provider task references, lifecycle status and retry metadata. `music_job_provider_tasks` maps local task IDs to provider task IDs and reservation IDs.
- `user_credit_wallets` separates plan and purchased balances and reserved balances by credit type. `credit_ledger` records plan/purchased deltas, source, reference and idempotency key. These are customer-credit records, not provider-cost records.

Implementation consequence: reuse the existing generation telemetry and asset tables. A separate assistant-usage event table and a separate verified-download event table remain candidates only after call-site and provider-contract review. Do not treat a signed URL issuance or a library play as a completed download. Storage inventory snapshots should reference existing assets and must not duplicate asset metadata as a second source of truth.


## Frontend-to-backend assistant contract audit (2026-12-22)

A read-only inspection of the current frontend `index.html` confirmed that `callSambathAI()` sends an authenticated bearer token to `POST /api/v1/assistant` and expects `{ ok: true, answer: string }`. The request fields include:

- `action`, `story`, `lyrics`, `song_description`, `language`, `singing_language`
- `tempo`, `structure`, `mood`, `music_style`, `vocal`, `instruments`, `goal`, `title`

The seven action identifiers in the UI match the backend allow-list: `lyrics_guide`, `generate_lyrics`, `review_lyrics`, `hook_improvement`, `vocal_direction`, `generate_description`, and `companion`.

The current response contract returns only the answer and does not persist provider token usage. For future usage accounting, the backend should read provider-reported usage metadata server-side (for example, prompt/input tokens, completion/output tokens, and cached input tokens when the provider documents them), validate each as a non-negative integer, and write it to a dedicated server-only usage event. Do not send the provider API key or raw provider response to the browser. Do not treat missing usage metadata as zero.

The frontend request currently contains creative text (story and lyrics). Finance telemetry must store identifiers and measured usage only by default; it must not copy prompts, stories, lyrics, song descriptions, access tokens, or provider credentials into the usage ledger.

## Generation telemetry constraints and access audit (2026-12-22)

A focused read-only inspection of `ai_generation_usage_events` confirmed:

- `model` is NOT NULL in the live table. Accepted-event builders must always provide a non-empty model identifier; do not send NULL when provider model metadata is unavailable (use the configured model identifier).
- `task_id` has a unique index; `user_id` references `auth.users(id)` with cascade delete.
- Status check permits `accepted`, `processing`, `completed`, and `failed`; duration is limited to 1–600 seconds when present; inference steps must be positive when present.
- Indexes exist for model/created time, status/created time, and user/created time.
- RLS is enabled and the inspected table currently has no policies in `pg_policies`. This is a deny-by-default posture for ordinary client roles; backend service-role access remains the intended write/read path. Do not add client policies as part of assistant telemetry.
- The similarly named `ai_generation_usage` table was not present in the inspected public schema; the only matching table in the targeted column inspection was `ai_generation_usage_events`.

These findings do not establish whether provider-specific assistant usage metadata is available. The configured provider's response contract must be confirmed before implementing token ingestion. If token metadata is absent, retain NULL and expose an explicit unknown/unreported count.
