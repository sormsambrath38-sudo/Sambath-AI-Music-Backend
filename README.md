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
