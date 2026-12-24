# HeartMuLa generation integration (Draft)

This branch wires the official HeartMuLa vocal-song API into the existing SAMBATH backend. It remains disabled until the owner supplies/configures the API key, explicitly enables the provider, configures the SAMBATH generation Credit rule, and approves the draft migration.

## Runtime configuration (Render only; never put secrets in frontend or GitHub)
- `HEARTMULA_API_KEY`: secret Bearer API key.
- `HEARTMULA_ENABLED`: set to `true` only after owner approval.
- `HEARTMULA_API_BASE_URL`: optional; defaults to `https://api.heartmula.com`.
- `HEARTMULA_API_TIMEOUT_MS`: optional; defaults to 30000, max 90000.

The backend first checks `GET /v1/me` (free account/readiness check) and requires `data.api_available === true`. It then checks the enabled `generation` row in `credit_cost_rules` and atomically reserves SAMBATH Credits before submitting the provider task.

## Generation lifecycle
1. Validate vocal-only request, rights confirmation, duration (10–360 seconds if supplied), and UUID Idempotency-Key.
2. Compute a stable request fingerprint.
3. Reserve SAMBATH Credits using `reserve_user_credits` with `reference_type=music_generation` and `reference_id=fingerprint`.
4. Read the reservation back and verify user, credit type, key, reference type, and fingerprint. This additional check is required because the existing RPC's duplicate path checks only credit type.
5. Persist `generation_requests`, submit `POST /v1/generate` with the same Idempotency-Key, persist provider task mapping, create the music job with the existing provider metadata RPC, then settle SAMBATH Credits.
6. Poll `GET /v1/tasks/{id}`. On success download the MP3 from `GET /v1/tasks/{id}/content`, validate the MP3 signature and 50 MB cap, then save to the private `music-audio` bucket.
7. On a confirmed failed task, refund the settled SAMBATH reservation. Ambiguous network/timeout outcomes remain held for reconciliation and are never blindly resubmitted.

## Database prerequisite
The current production `generation_requests.reservation_id` foreign key points to legacy `credit_transactions(reservation_id)`, while the modern reserve/settle/refund RPCs use `credit_reservations(id)`. The included migration changes this FK and aborts if it finds references that cannot be resolved in the modern wallet table.

Read-only audit at drafting time found zero rows in `generation_requests`, `credit_reservations`, and `credit_transactions`. This is not permission to apply the migration. It is a reviewed draft only.

## SAMBATH Credits vs HeartMuLa API credits
These are separate balances. The HeartMuLa docs currently describe 10 provider credits per generated task, but actual API access and account balance must be read from `GET /v1/me`; do not infer a USD rate or convert provider credits into SAMBATH Credits. Configure the SAMBATH cost separately in `credit_cost_rules`.

## Explicitly not done
- No production migration applied.
- No Render environment variables or secrets changed.
- No HeartMuLa API key used; no live provider request or paid song generated.
- No deploy or merge.
- No Suno integration or ACE-Step generation.
