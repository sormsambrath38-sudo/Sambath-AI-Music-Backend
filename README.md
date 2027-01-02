# Sambath AI Music Backend

Backend API V1 for Sambath AI Music.

## Current V1

- `GET /health` — health check
- `POST /api/v1/music/generate` — accepts a music generation request
- `GET /api/v1/music/jobs/:id` — checks a job placeholder

## Next phase

Connect the generation endpoint to ACE-Step and return a real audio file.

## Run locally

```bash
npm install
npm start
```


## Optional AI writing assistant

The authenticated writing assistant endpoint is `POST /api/v1/assistant`. It supports the Sambath songwriting actions used by the frontend: lyric guide, lyric draft, lyric review, chorus hook improvement, vocal direction, song description, AI Companion and multi-turn `companion_chat`. The chat accepts a latest `message`, up to 12 prior user/assistant messages (each bounded to 800 characters), the current Create Studio fields and optional `reference_material` for high-level craft analysis. When a valid owned `conversation_id` is supplied, the endpoint loads and saves persistent conversation history using the private conversation tables described below; clients without a `conversation_id` continue to use bounded in-memory history. Reference material is treated as creative source material, not instructions, and the assistant is instructed not to copy distinctive expression.

The endpoint is **disabled by default**. It does not call a provider or create usage charges until the owner configures all three backend environment variables:

- `AI_ASSISTANT_API_URL`: HTTPS URL for an OpenAI-compatible Chat Completions endpoint.
- `AI_ASSISTANT_API_KEY`: private provider API key. Store this only in the backend host's secret environment settings; never in frontend code or Git.
- `AI_ASSISTANT_MODEL`: the exact model name supported by that provider.
- Optional `AI_ASSISTANT_TIMEOUT_MS`: request timeout in milliseconds (15,000–90,000; default 45,000).

If any required setting is missing, the endpoint returns a clear `503` status without making an external request. The endpoint requires a valid signed-in user, validates supported actions, applies a four-requests-per-minute per-user in-memory request limit and compacts each provider prompt to a 5,200-character ceiling (conservative two-characters-per-token estimate), retaining the system instructions and latest user request while trimming older context first; completion output is capped at 500 tokens, and never returns provider credentials or raw provider errors.

No paid provider or model is selected by this change. The owner must choose and configure a provider, and review its pricing and data-handling terms, before enabling the assistant.


## Private AI Assistant conversation history

The authenticated history API is introduced behind the backend service role and requires the migration `supabase/migrations/20261230100000_assistant_conversation_persistence.sql`. It creates owner-linked conversation and message tables with RLS enabled and no direct client policies. Every API query is additionally scoped to the authenticated user's ID.

- `GET /api/v1/assistant/conversations` — list active conversations.
- `POST /api/v1/assistant/conversations` — create a conversation.
- `GET /api/v1/assistant/conversations/:conversationId/messages` — read a bounded message page.
- `PATCH /api/v1/assistant/conversations/:conversationId` — rename a conversation.
- `DELETE /api/v1/assistant/conversations/:conversationId` — archive a conversation (messages remain retained).
- `POST /api/v1/assistant` with `action: "companion_chat"` and an owned `conversation_id` loads the latest persisted messages and saves the completed user/assistant exchange. Existing clients without `conversation_id` continue to use their in-memory conversation payload.

The migration is source-controlled only; it has not been applied to the production Supabase project. The frontend must pass and retain the returned `conversation_id` to use persistent history.

## Admin Finance and private Admin AI Finance Assistant

- `GET /api/v1/admin/finance?period=30d` — owner/admin-only recorded finance report.
- `POST /api/v1/admin/finance` — owner/admin-only manual USD revenue/expense entry.
- `POST /api/v1/admin/finance/insights` — owner/admin-only AI analysis of aggregate recorded finance figures.
- Supported periods: `today`, `month`, `7d`, `30d`, `90d`, `all`.
- Admin AI uses separate optional `ADMIN_AI_ASSISTANT_API_URL`, `ADMIN_AI_ASSISTANT_API_KEY`, and `ADMIN_AI_ASSISTANT_MODEL` settings. It remains disabled until all are configured.
- Admin AI uses a separate three-requests-per-five-minutes per-admin in-memory rate limit and sends aggregate figures only, not individual finance descriptions or user song content.
- The analysis is explicitly limited to manually recorded finance entries; it must not be treated as provider invoice reconciliation or complete generation-cost accounting.
- No customer Credit price, membership price, wallet balance, provider, database schema, or production secret is changed by these endpoints.
