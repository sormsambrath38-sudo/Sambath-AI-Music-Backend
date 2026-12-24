# Automatic accounting engine

This module provides pure, deterministic calculations for server-side automation. It is designed to be called by request handlers and job lifecycle events, not by manual dashboard buttons.

## Automatic calculations
- OpenAI assistant token cost from actual input/output token counts and configured per-million-token rates.
- HeartMuLa provider credits and USD cost only when the account's verified USD-per-credit rate is supplied.
- User credit sale price per credit.
- Revenue, direct cost, gross profit and gross margin.
- Pilot budget remaining after both settled spend and outstanding reservations.

## Configuration and accounting rules
- Never hardcode an assumed HeartMuLa USD price. API credits may be billed separately from website plan credits; obtain the real account/invoice rate first.
- Token rates must be configured for the exact model and billing mode actually used. If provider usage metadata is missing, mark the event as estimated/unpriced rather than inventing token counts.
- Store monetary values as numeric decimal columns in the database; use atomic database reservations for budget enforcement across multiple Render instances.
- The $5 OpenAI pilot limit must count settled usage plus outstanding reservations. Release reservations on confirmed failures and reconcile actual usage after responses.
- A platform spend limit alone is not an instantaneous strict cap. A database-side atomic guard is required before each API call.
- This module is calculation logic only. It does not write to the database, call external APIs, change user credits, or enforce a cross-instance budget on its own.

## Event-driven wiring required
1. After every successful assistant response, capture provider usage metadata and calculate cost.
2. Persist the usage event and settle the reserved pilot amount.
3. Before each assistant call, atomically reserve the maximum permitted request budget.
4. On provider error/timeout, reconcile or release the reservation safely.
5. On HeartMuLa task acceptance/completion/failure, reserve, settle, or refund wallet credits exactly once.
6. Recompute dashboard totals from persisted events; no manual calculation action is needed.

Run tests with `npm test`. Tests use no network and incur no charges.

## Backend environment variables for the OpenAI pilot

Configure these only after the migration is reviewed and applied by the owner:

- `AI_ASSISTANT_INPUT_USD_PER_MILLION`: exact current model input token price.
- `AI_ASSISTANT_OUTPUT_USD_PER_MILLION`: exact current model output token price.
- `AI_ASSISTANT_BUDGET_LIMIT_USD`: set to `5` for the approved pilot cap.
- `AI_ASSISTANT_MAX_RESERVATION_USD`: conservative per-request reservation, default `0.02`.
- `AI_ASSISTANT_BUDGET_PERIOD_KEY`: stable pilot identifier, default `pilot-lifetime`; do not rotate it to reset the cap.

The assistant endpoint now reserves budget before contacting OpenAI, requires configured token prices, settles from returned usage metadata, and releases reservations on provider errors. If the provider succeeds but usage metadata or settlement is unavailable, the reservation is intentionally retained and the response is marked `usage_pending`; this avoids falsely releasing potentially spent funds. Admin reporting is available from `GET /api/v1/admin/finance/assistant-usage`.

Important: the database migration must be applied before the endpoint can operate. Configure the token rates for the exact model and billing tier verified in the OpenAI Platform. The provider's own spend limit is a second layer and may not enforce instantaneously. The atomic database reservation guard is the application-side control, but any unknown or missing usage metadata still needs reconciliation before the pilot is treated as fully accounted for.
