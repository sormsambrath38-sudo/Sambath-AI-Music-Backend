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

The authenticated writing assistant endpoint is `POST /api/v1/assistant`. It supports the Sambath songwriting actions used by the frontend: lyric guide, lyric draft, lyric review, chorus hook improvement, vocal direction, song description and AI Companion.

The endpoint is **disabled by default**. It does not call a provider or create usage charges until the owner configures all three backend environment variables:

- `AI_ASSISTANT_API_URL`: HTTPS URL for an OpenAI-compatible Chat Completions endpoint.
- `AI_ASSISTANT_API_KEY`: private provider API key. Store this only in the backend host's secret environment settings; never in frontend code or Git.
- `AI_ASSISTANT_MODEL`: the exact model name supported by that provider.
- Optional `AI_ASSISTANT_TIMEOUT_MS`: request timeout in milliseconds (15,000–90,000; default 45,000).

If any required setting is missing, the endpoint returns a clear `503` status without making an external request. The endpoint requires a valid signed-in user, validates supported actions, applies a per-user in-memory request limit, and never returns provider credentials or raw provider errors.

No paid provider or model is selected by this change. The owner must choose and configure a provider, and review its pricing and data-handling terms, before enabling the assistant.


## Admin Finance and private Admin AI Finance Assistant

- `GET /api/v1/admin/finance?period=30d` — owner/admin-only recorded finance report.
- `POST /api/v1/admin/finance` — owner/admin-only manual USD revenue/expense entry.
- `POST /api/v1/admin/finance/insights` — owner/admin-only AI analysis of aggregate recorded finance figures.
- Supported periods: `today`, `month`, `7d`, `30d`, `90d`, `all`.
- Admin AI uses the same `AI_ASSISTANT_API_URL`, `AI_ASSISTANT_API_KEY`, and `AI_ASSISTANT_MODEL` settings as the writing assistant; no separate Admin provider credentials are required.
- User and Admin requests share one atomic pilot budget and one usage ledger. The default pilot limit is USD 5 (`AI_ASSISTANT_BUDGET_LIMIT_USD`) with a per-request reservation of USD 0.02 (`AI_ASSISTANT_MAX_RESERVATION_USD`); token rates must be explicitly configured with `AI_ASSISTANT_INPUT_USD_PER_MILLION` and `AI_ASSISTANT_OUTPUT_USD_PER_MILLION`.
- Admin AI keeps a separate three-requests-per-five-minutes per-admin in-memory rate limit and sends aggregate figures only, not individual finance descriptions or user song content.
- The analysis is explicitly limited to manually recorded finance entries; it must not be treated as provider invoice reconciliation or complete generation-cost accounting.
- No customer Credit price, membership price, wallet balance, provider, database schema, or production secret is changed by these endpoints.
