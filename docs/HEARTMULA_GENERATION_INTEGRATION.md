# HeartMuLa generation integration (Draft)

This branch wires the official HeartMuLa vocal-song API into the existing SAMBATH backend. It remains disabled until the owner supplies/configures the API key, explicitly enables the provider, and separately approves/applies the draft database migrations.

## Runtime configuration (Render only; never put secrets in frontend or GitHub)
- `HEARTMULA_API_KEY`: secret Bearer API key.
- `HEARTMULA_ENABLED`: set to `true` only after owner approval.
- `HEARTMULA_API_BASE_URL`: optional; defaults to `https://api.heartmula.com`.
- `HEARTMULA_API_TIMEOUT_MS`: optional; defaults to 30000, max 90000.

The backend first checks `GET /v1/me` (free account/readiness check) and requires `data.api_available === true`. It then checks the enabled `generation` row in `credit_cost_rules` and atomically reserves SAMBATH Credits before submitting the provider task.

## Approved pilot price
- **10 SAMBATH Credits per generated song**.
- This is the SAMBATH user-wallet price only. It is not a USD price and is not the same as HeartMuLa provider credits.
- Draft migration: `20261224140000_heartmula_pilot_generation_credit_cost.sql` configures `credit_cost_rules.generation` to 10 and enables that rule.
- The migration is only committed to this Draft PR; it has **not** been applied to the live Supabase database. Applying it changes the shared `generation` credit rule, so review the impact on every generation provider before applying.

## Generation lifecycle
1. Validate vocal-only request, rights confirmation, duration (10–360 seconds if supplied), and UUID Idempotency-Key.
2. Compute a stable request fingerprint.
3. Reserve SAMBATH Credits using `reserve_user_credits` with `reference_type=music_generation` and `reference_id=fingerprint`.
4. Read the reservation back and verify user, credit type, key, reference type, and fingerprint. This additional check is required because the existing RPC's duplicate path checks only credit type.
5. Persist `generation_requests`, submit `POST /v1/generate` with the same Idempotency-Key, persist provider task mapping, create the music job with the existing provider metadata RPC, then settle SAMBATH Credits.
6. Poll `GET /v1/tasks/{id}`. On success download the MP3 from `GET /v1/tasks/{id}/content`, validate the MP3 signature and 50 MB cap, then save to the private `music-audio` bucket.
7. On a confirmed failed task, refund the settled SAMBATH reservation. Ambiguous network/timeout outcomes remain held for reconciliation and are never blindly resubmitted.

## Database prerequisites
The current production `generation_requests.reservation_id` foreign key points to legacy `credit_transactions(reservation_id)`, while the modern reserve/settle/refund RPCs use `credit_reservations(id)`. The included migration `20261224130000_generation_requests_credit_reservation_fk.sql` changes this FK and aborts if it finds references that cannot be resolved in the modern wallet table.

Read-only audit at drafting time found zero rows in `generation_requests`, `credit_reservations`, and `credit_transactions`. This is not permission to apply either migration.

## SAMBATH Credits vs HeartMuLa API credits
These are separate balances. The HeartMuLa docs currently describe 10 provider credits per generated task, but actual API access and account balance must be read from `GET /v1/me`; do not infer a USD rate or convert provider credits into SAMBATH Credits. The approved SAMBATH pilot price is independently set to 10 SAMBATH Credits per song.

## Explicitly not done
- Neither production database migration applied.
- No Render environment variables or secrets changed.
- No HeartMuLa API key used; no live provider request or paid song generated.
- No deploy or merge.
- No Suno integration or ACE-Step generation.
- Automatic reconciliation for `recovery_required` requests remains future work before production use.
