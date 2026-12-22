# Generation Telemetry Adapter

This change adds validated payload builders for the existing `public.ai_generation_usage_events` table. It does not yet write to Supabase or change the generation route.

## Verified table contract

The current table already contains one unique `task_id`, user/provider/model identifiers, requested duration, inference steps, thinking flag, status, request/provider timestamps, backend elapsed time, optional provider runtime, and optional allocated cost with a constrained source.

## Accounting rules

- Record a row only after the provider returns a task ID and the local music job has been saved successfully.
- Use `request_started_at` and `provider_accepted_at` for request timing.
- On terminal status, compute `total_elapsed_seconds` from backend-observed timestamps. This is not GPU runtime.
- Leave `provider_runtime_seconds` null unless the provider supplies a documented runtime metric.
- Leave `actual_allocated_cost_usd` and `cost_source` null until reconciled from provider invoice/usage or a documented allocation method.
- Do not infer cost from elapsed time, requested audio duration, model name, or credits charged to the user.
- Upsert by the unique task ID so polling/retries cannot create duplicate usage rows.
- Only `completed` and `failed` are terminal states in the current table contract.

## Integration plan

1. In the generation route, capture request start time before the provider call.
2. After the provider accepts and the database transaction saves the music job, upsert the accepted payload.
3. In the job status route, update the same row when the provider reports completed/failed; retain the original request start timestamp.
4. Add an Admin-only finance endpoint that reads telemetry and reports known values separately from unknown costs.
5. Keep service-role writes in the backend only. Do not grant client write access to telemetry.

## Scope and safety

- No SQL migration is included because the existing table supports this payload shape.
- No production database writes, RLS changes, provider calls, secrets, billing, Render configuration, merge, or deployment are performed.
- The helper is a tested payload builder only. It is not yet connected to the live generation route.
