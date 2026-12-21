# SAMBATH AI MUSIC — Backend API

Node.js / Express backend for the SAMBATH AI MUSIC platform.

## Current architecture

- Supabase Auth token verification and profile/role lookup.
- HeartMuLa provider integration for lyrics-to-song generation.
- Owner-only provider/account diagnostics.
- Generation job persistence and provider-task mapping.
- Private MP3 storage in the Supabase `music-audio` bucket, with ownership checks and MP3 signature/size validation.
- Credit reservation, settlement, release and idempotent refund RPC integration for music generation.
- Community Feed API, timed-lyrics storage, account/profile media, admin audit and usage telemetry.
- Membership plan and payment schema foundations. Live checkout remains disabled until the merchant account and verified callback flow are configured.

## Runtime requirements

Set these only in the backend hosting environment (for example, Render), never in browser JavaScript or Git:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` — server-only secret key; never expose it to clients.
- `HEARTMULA_API_KEY` — server-side HeartMuLa API credential.
- `PORT` — optional; hosting platform normally supplies this.
- `ADMIN_REQUIRE_MFA=true` — recommended for production owner/admin routes after MFA is configured.

The provider base URL is configured in the server code. The API key must have valid HeartMuLa account access and credits. A successful GitHub App installation does not configure this runtime secret and does not connect ChatGPT directly to the Supabase database.

## Health and HeartMuLa checks

- `GET /health` — service health and boolean configuration indicators; does not reveal secrets.
- `GET /api/v1/music/providers` — authenticated provider configuration status.
- `GET /api/v1/music/heartmula/account` — authenticated server-side HeartMuLa account connectivity/credit check. This endpoint must never return the API key.

## Main API areas

- Authentication and profile.
- Music generation, job polling, private MP3 retrieval and user song history.
- Credit Wallet and owner-configured generation cost.
- Membership plan catalogue.
- Community Feed and account media.
- Timed lyrics and admin operations.

Consult the route definitions in `server.js` for the current request/response contracts. The server is authoritative for user identity, prices, credit amounts, entitlements and payment state.

## Database migrations

SQL migrations are stored in `supabase/migrations/`. Review them in order against the target Supabase project before applying. Do not enable automatic production migration execution merely because the GitHub integration is installed.

Current migration foundations include subscription/payment records, admin security events, provider-task mapping, Community Feed, account media storage, credit wallets/allowances, generation usage metering, timed lyrics and atomic credit reservations.

**Important:** the migration files in GitHub are not proof that they have been applied to the live Supabase project. Confirm the Supabase migration history and actual schema first. Back up production before any approved schema change.

## HeartMuLa integration flow

1. The signed-in user submits lyrics and song settings to the backend.
2. The backend validates the request and checks the owner-configured generation cost.
3. The backend reserves credits before calling HeartMuLa.
4. On confirmed provider acceptance, the backend records the provider task and settles the reservation.
5. Job polling checks provider status. Confirmed failures use the idempotent refund path.
6. Completed MP3 audio is validated and saved to the user's private Supabase Storage location.

Do not put HeartMuLa credentials in the frontend, do not expose provider credentials in API responses, and do not submit duplicate generation requests while a provider task is accepted or its settlement is being reconciled.

## Local validation

```bash
npm install
npm run check
npm start
```

`npm run check` runs Node's syntax check on `server.js`. It does not replace integration tests against a sandbox Supabase project and a test HeartMuLa account.

## Payments

ABA PayWay checkout and recurring billing remain disabled until official merchant credentials, callback registration, server-to-server transaction verification, sandbox tests and approved production settings are available. Never commit payment credentials or ask users to send OTPs, PINs or banking passwords.
