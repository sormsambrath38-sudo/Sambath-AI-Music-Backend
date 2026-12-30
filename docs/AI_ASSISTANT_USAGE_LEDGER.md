# AI Assistant Usage Ledger — Draft Migration

Status: draft proposal only. This migration has NOT been applied to Supabase.

## Purpose
Create a server-only append-only ledger for measured AI Assistant usage. This is separate from music-generation telemetry, customer credit balances, subscription revenue and download/storage events.

## Event fields
- Unique `request_id` for idempotent ingestion.
- Authenticated `user_id`, one of the seven existing assistant feature identifiers, provider and exact configured model.
- Lifecycle status: received, succeeded, failed, timed_out or cancelled.
- Nullable non-negative input, output and cached-input token counts.
- Nullable measured server latency in milliseconds.
- Nullable provider cost amount, ISO 4217 currency and documented cost source.
- Start, completion and creation timestamps.

## Privacy and accounting rules
- Do not store prompt text, stories, lyrics, song descriptions, access tokens, API keys or raw provider responses.
- Token counts remain NULL when provider usage metadata is absent or undocumented; never convert missing values to zero.
- Provider cost remains NULL until a provider response, invoice or documented allocation supports it. Benchmark estimates must be visibly labelled.
- Currency is retained with its amount; do not silently convert to USD.
- The table has RLS enabled and no client policies. Only the backend service-role path is granted table privileges.
- The unique request ID prevents duplicate usage events.

## Integration gate
This migration does not yet instrument `POST /api/v1/assistant`. The current assistant provider adapter must first be reviewed against the selected provider's documented usage response. The owner has not selected or configured a paid provider. A follow-up implementation must parse only documented token/cost fields, validate them server-side, and record terminal status in a failure-safe way.

## Rollout
1. Review this migration and exact provider contract.
2. Run it only in an approved non-production environment first.
3. Add backend event ingestion and Admin-only reporting in a separate reviewed change.
4. Test idempotency, provider errors, missing usage metadata, privacy and RLS.
5. Obtain explicit owner approval before applying to production.

No production SQL, provider calls, secrets, paid services, Render configuration, merge or deployment are included.
