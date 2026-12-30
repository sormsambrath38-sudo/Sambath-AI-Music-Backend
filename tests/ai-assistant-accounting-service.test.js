"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assistantCostRates,
  pilotBudgetConfig,
  releaseAssistantBudget,
  reserveAssistantBudget,
  settleAssistantBudget
} = require("../lib/ai-assistant-accounting-service");

function mockClient(handler) {
  return { rpc: async (name, args) => handler(name, args) };
}

const env = {
  AI_ASSISTANT_BUDGET_LIMIT_USD: "5",
  AI_ASSISTANT_MAX_RESERVATION_USD: "0.02",
  AI_ASSISTANT_INPUT_USD_PER_MILLION: "0.1",
  AI_ASSISTANT_OUTPUT_USD_PER_MILLION: "0.5"
};

test("loads explicit token rate and budget configuration", () => {
  assert.deepEqual(assistantCostRates(env), { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.5 });
  assert.deepEqual(pilotBudgetConfig(env), { limitUsd: 5, reserveUsd: 0.02 });
});

test("reserves budget atomically through the Supabase RPC", async () => {
  let call;
  const result = await reserveAssistantBudget(mockClient(async (name, args) => {
    call = { name, args };
    return { data: { allowed: true }, error: null };
  }), { userId: "11111111-1111-4111-8111-111111111111", operationId: "22222222-2222-4222-8222-222222222222", periodKey: "2026-12" }, env);
  assert.equal(call.name, "reserve_ai_assistant_budget");
  assert.equal(call.args.p_reserve_usd, 0.02);
  assert.equal(result.operationId, "22222222-2222-4222-8222-222222222222");
});

test("blocks request when database budget reservation is denied", async () => {
  await assert.rejects(
    reserveAssistantBudget(mockClient(async () => ({ data: { allowed: false }, error: null })),
      { userId: "11111111-1111-4111-8111-111111111111" }, env),
    error => error.code === "AI_ASSISTANT_BUDGET_LIMIT_REACHED"
  );
});

test("settles actual input and output token costs", async () => {
  let call;
  const reservation = { operationId: "22222222-2222-4222-8222-222222222222" };
  const result = await settleAssistantBudget(mockClient(async (name, args) => {
    call = { name, args };
    return { data: { settled: true }, error: null };
  }), reservation, { inputTokens: 3000, outputTokens: 1500, model: "gpt-6-luna", action: "lyrics_guide" }, env);
  assert.equal(call.name, "settle_ai_assistant_budget");
  assert.equal(call.args.p_input_cost_usd, 0.0003);
  assert.equal(call.args.p_output_cost_usd, 0.00075);
  assert.equal(result.total_cost_usd, 0.00105);
});

test("releases reservation after failed provider request", async () => {
  let call;
  const result = await releaseAssistantBudget(mockClient(async (name, args) => {
    call = { name, args };
    return { data: { released: true }, error: null };
  }), { operationId: "22222222-2222-4222-8222-222222222222" });
  assert.equal(call.name, "release_ai_assistant_budget");
  assert.equal(result.released, true);
});

test("does not silently accept missing or invalid price configuration", () => {
  assert.throws(() => assistantCostRates({}), /not configured/);
  assert.throws(() => pilotBudgetConfig({ AI_ASSISTANT_BUDGET_LIMIT_USD: "5", AI_ASSISTANT_MAX_RESERVATION_USD: "9" }), /invalid/);
});

test("preserves duplicate reservation metadata returned by the atomic RPC", async () => {
  const result = await reserveAssistantBudget(mockClient(async (name, args) => {
    assert.equal(name, "reserve_ai_assistant_budget");
    assert.equal(args.p_operation_id, "22222222-2222-4222-8222-222222222222");
    return { data: { allowed: true, duplicate: true, status: "reserved" }, error: null };
  }), { userId: "11111111-1111-4111-8111-111111111111", operationId: "22222222-2222-4222-8222-222222222222" }, env);
  assert.equal(result.duplicate, true);
});

test("surfaces reservation RPC errors without pretending budget was reserved", async () => {
  await assert.rejects(
    reserveAssistantBudget(mockClient(async () => ({ data: null, error: { code: "08006" } })),
      { userId: "11111111-1111-4111-8111-111111111111" }, env),
    /Unable to reserve AI assistant pilot budget/
  );
});

test("surfaces settlement RPC errors for reconciliation", async () => {
  await assert.rejects(
    settleAssistantBudget(mockClient(async () => ({ data: null, error: { code: "08006" } })),
      { operationId: "22222222-2222-4222-8222-222222222222" },
      { inputTokens: 10, outputTokens: 5, model: "gpt-6-luna", action: "companion_chat" }, env),
    /Unable to settle AI assistant usage/
  );
});

test("surfaces release RPC errors instead of reporting a successful release", async () => {
  await assert.rejects(
    releaseAssistantBudget(mockClient(async () => ({ data: null, error: { code: "08006" } })),
      { operationId: "22222222-2222-4222-8222-222222222222" }),
    /Unable to release AI assistant budget reservation/
  );
});

test("passes through duplicate settlement response from the idempotent RPC", async () => {
  const result = await settleAssistantBudget(mockClient(async (name, args) => {
    assert.equal(name, "settle_ai_assistant_budget");
    assert.equal(args.p_operation_id, "22222222-2222-4222-8222-222222222222");
    return { data: { settled: true, duplicate: true, actual_cost_usd: 0.00105 }, error: null };
  }), { operationId: "22222222-2222-4222-8222-222222222222" },
  { inputTokens: 3000, outputTokens: 1500, model: "gpt-6-luna", action: "lyrics_guide" }, env);
  assert.equal(result.settlement.duplicate, true);
});
