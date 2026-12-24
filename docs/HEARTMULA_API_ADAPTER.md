# HeartMuLa API adapter foundation

This change adds a provider-isolated REST client and deterministic tests. It does **not** enable paid music generation or change the live database.

## Configuration (when owner-approved)

- `HEARTMULA_API_KEY`: secret Bearer token.
- Optional `HEARTMULA_API_BASE_URL`: defaults to `https://api.heartmula.com`.
- Optional `HEARTMULA_API_TIMEOUT_MS`: defaults to 30000 (maximum 90000).

## Supported API operations

- `GET /v1/me` account / plan / API availability / credits check.
- `POST /v1/generate` vocal generation with a mandatory `Idempotency-Key`.
- `GET /v1/tasks/{id}` task polling.
- `GET /v1/tasks/{id}/content?format=mp3` audio download.

The adapter intentionally requires lyrics and style and does not expose instrumental generation. It returns provider JSON for task status handling and a Buffer for audio content. It never logs or forwards the API key or provider error body.

## Important integration boundary

This is a client foundation only. A follow-up server integration must:
1. Validate owner-approved provider readiness and rights confirmation.
2. Reserve user credits atomically before starting the provider task.
3. Persist provider name and provider task ID without changing existing task ownership.
4. Settle or release credits exactly once on terminal status.
5. Download successful audio into the existing private Storage workflow.
6. Add provider-aware job polling and readiness to `/health`.
7. Keep generation disabled until the required database migration is reviewed and applied.

The HeartMuLa account's actual API availability and credit balance must be checked with `GET /v1/me` after the owner supplies a key. Pricing / API credit entitlements must not be assumed from website subscription details.

## Tests

Run `npm test`. All tests use a mocked fetch implementation; they make no network requests and consume no provider credits.
