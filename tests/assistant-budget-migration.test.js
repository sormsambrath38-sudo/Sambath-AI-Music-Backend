"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const sql = fs.readFileSync(
  "supabase/migrations/20261224170000_harden_ai_assistant_budget_idempotency.sql",
  "utf8"
);

test("assistant budget retries must match the original user, period and reservation", () => {
  assert.match(sql, /v_existing\.user_id <> p_user_id/);
  assert.match(sql, /v_existing\.period_key <> p_period_key/);
  assert.match(sql, /v_existing\.reserved_usd <> p_reserve_usd/);
  assert.match(sql, /Assistant budget operation idempotency conflict/);
});

test("assistant budget settlement rejects null and invalid token counts", () => {
  assert.match(sql, /p_input_tokens is null or p_input_tokens < 0/);
  assert.match(sql, /p_output_tokens is null or p_output_tokens < 0/);
  assert.match(sql, /p_input_tokens::bigint \+ p_output_tokens::bigint > 2147483647/);
});

test("assistant budget RPCs remain service-role-only", () => {
  assert.match(sql, /revoke all on function public\.reserve_ai_assistant_budget[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.reserve_ai_assistant_budget[\s\S]*to service_role/);
  assert.match(sql, /grant execute on function public\.settle_ai_assistant_budget[\s\S]*to service_role/);
});

test("migration reports actual over-budget settlement instead of hiding it", () => {
  assert.match(sql, /'over_budget'/);
});

test("assistant budget settlement retries must match the original usage event", () => {
  assert.match(sql, /v_existing_event\\.input_tokens <> p_input_tokens/);
  assert.match(sql, /v_existing_event\\.output_tokens <> p_output_tokens/);
  assert.match(sql, /v_existing_event\\.total_cost_usd <> round\\(p_actual_cost_usd, 8\\)/);
  assert.match(sql, /v_existing_event\\.input_cost_usd <> round\\(p_input_cost_usd, 8\\)/);
  assert.match(sql, /v_existing_event\\.output_cost_usd <> round\\(p_output_cost_usd, 8\\)/);
  assert.match(sql, /Assistant budget settlement idempotency conflict/);
});

test("assistant budget reservations serialize the same operation ID globally", () => {
  assert.match(sql, /pg_advisory_xact_lock\\(hashtextextended\\(p_operation_id::text, 0\\)\\)/);
});
