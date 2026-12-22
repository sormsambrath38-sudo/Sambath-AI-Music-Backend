# Generation Telemetry Adapter

This change adds validated payload builders and integrates telemetry into the existing generation and job-status routes, plus an Admin-only monthly reporting endpoint. It uses the existing `public.ai_generation_usage_events` table and does not add a migration.

## Verified table contract

The table contains a unique `task_id`, user/provider/model identifiers, requested duration, inference steps, thinking flag, status, request/provider timestamps, backend elapsed time, optional provider runtime, and optional allocated cost with a constrained source.

## Accounting rules

- Record an accepted row only after the provider returns a task ID and the local music job has been saved successfully.
- Use `request_started_at` and `provider_accepted_at` for request timing.
- On terminal status, compute `total_elapsed_seconds` from backend-observed timestamps. This is not GPU runtime.
- Leave `provider_runtime_seconds` null unless the provider supplies a documented runtime metric.
- Leave `actual_allocated_cost_usd` and `cost_source` null until reconciled from provider invoice/usage or a documented allocation method.
- Do not infer cost from elapsed time, requested audio duration, model name, or credits charged to the user.
- Upsert by the unique task ID so polling/retries cannot create duplicate usage rows.
- Only `completed` and `failed` are terminal states in the current table contract.
- The admin endpoint returns at most the 5,000 newest rows; when more rows match, it explicitly marks the summary as truncated and scoped to those returned rows.

## Integration

1. The generation route captures request start time before the provider call.
2. After provider acceptance and successful local job save, the route upserts accepted telemetry.
3. The job-status route finalizes terminal status and backend elapsed time while retaining the original request start timestamp.
4. `GET /api/v1/admin/finance/generation-usage?month=YYYY-MM` is protected by authentication and admin authorization.
5. Telemetry writes remain backend-only through the service-role client.

## Scope and safety

- No SQL migration, production SQL execution, RLS changes, provider calls, secrets, billing changes, Render configuration, merge, or deployment are included.
- Unknown costs remain unknown, not zero. Backend elapsed time is not GPU runtime.

- Terminal finalization is conditional on the row still being `accepted` or `processing` and `completed_at IS NULL`. Repeated or concurrent polling therefore cannot rewrite the first terminal timestamp or elapsed duration.
