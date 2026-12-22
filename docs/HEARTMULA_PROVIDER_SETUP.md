# HeartMuLa provider configuration

SAMBATH AI MUSIC uses the official HeartMuLa REST API for the current vocal-song provider.

## Server environment

Configure these variables on the private backend service only:

- `HEARTMULA_API_URL`: optional; defaults to `https://api.heartmula.com`.
- `HEARTMULA_API_KEY`: required secret created by the owner from the HeartMuLa API dashboard.

Never add the API key to the frontend, GitHub files, logs, browser storage, or a public build. Do not copy a key into ChatGPT messages.

The official HeartMuLa API requires an eligible paid HeartMuLa plan for API generation. Its own provider credits are separate from SAMBATH AI MUSIC member credits. The SAMBATH backend checks and reserves its own generation credits before sending a request to HeartMuLa.

## Before enabling generation

1. Apply the reviewed provider-aware job RPC migration.
2. Add `HEARTMULA_API_KEY` to the backend Render service using the Render dashboard. Keep it secret.
3. Confirm the HeartMuLa account has API access and provider credits.
4. Owner-configure a generation rule in `credit_cost_rules`.
5. Migrate or otherwise allocate any legacy `profiles.credits` only after the owner confirms how those balances should be classified. This integration does not transfer or modify legacy balances.
6. Verify the member wallet has available generation credits.

If the API key or SAMBATH generation cost rule is missing, the backend refuses to send a paid provider request. Unknown provider acceptance keeps the same idempotency key and reservation for safe recovery. Confirmed provider failures release or refund the SAMBATH reservation.
