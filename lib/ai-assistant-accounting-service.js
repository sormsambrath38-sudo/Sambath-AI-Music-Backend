"use strict";

const crypto = require("crypto");
const { calculateTokenCost, calculatePilotBudget } = require("./automatic-accounting");

function requiredRpcClient(client) {
  if (!client || typeof client.rpc !== "function") {
    throw new TypeError("A Supabase service-role client is required.");
  }
  return client;
}

function assistantCostRates(env = process.env) {
  const inputUsdPerMillion = Number(env.AI_ASSISTANT_INPUT_USD_PER_MILLION);
  const outputUsdPerMillion = Number(env.AI_ASSISTANT_OUTPUT_USD_PER_MILLION);
  if (!Number.isFinite(inputUsdPerMillion) || inputUsdPerMillion < 0 ||
      !Number.isFinite(outputUsdPerMillion) || outputUsdPerMillion < 0) {
    throw new Error("AI assistant token rates are not configured.");
  }
  return { inputUsdPerMillion, outputUsdPerMillion };
}

function pilotBudgetConfig(env = process.env) {
  const limitUsd = Number(env.AI_ASSISTANT_BUDGET_LIMIT_USD || 5);
  const reserveUsd = Number(env.AI_ASSISTANT_MAX_RESERVATION_USD || 0.02);
  if (!Number.isFinite(limitUsd) || limitUsd <= 0 ||
      !Number.isFinite(reserveUsd) || reserveUsd <= 0 || reserveUsd > limitUsd) {
    throw new Error("AI assistant pilot budget configuration is invalid.");
  }
  return { limitUsd, reserveUsd };
}

async function reserveAssistantBudget(client, input, env = process.env) {
  requiredRpcClient(client);
  const { limitUsd, reserveUsd } = pilotBudgetConfig(env);
  const periodKey = input.periodKey || env.AI_ASSISTANT_BUDGET_PERIOD_KEY || "pilot-lifetime";
  const operationId = input.operationId || crypto.randomUUID();
  const { data, error } = await client.rpc("reserve_ai_assistant_budget", {
    p_period_key: periodKey,
    p_user_id: input.userId,
    p_operation_id: operationId,
    p_limit_usd: limitUsd,
    p_reserve_usd: reserveUsd
  });
  if (error) throw new Error("Unable to reserve AI assistant pilot budget.", { cause: error });
  if (!data?.allowed) {
    const error = new Error("AI assistant pilot budget limit reached.");
    error.code = "AI_ASSISTANT_BUDGET_LIMIT_REACHED";
    throw error;
  }
  return { operationId, periodKey, reservedUsd: reserveUsd, duplicate: Boolean(data.duplicate) };
}

async function settleAssistantBudget(client, reservation, input, env = process.env) {
  requiredRpcClient(client);
  const rates = assistantCostRates(env);
  const cost = calculateTokenCost({
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    inputUsdPerMillion: rates.inputUsdPerMillion,
    outputUsdPerMillion: rates.outputUsdPerMillion
  });
  const { data, error } = await client.rpc("settle_ai_assistant_budget", {
    p_operation_id: reservation.operationId,
    p_actual_cost_usd: cost.total_cost_usd,
    p_input_cost_usd: cost.input_cost_usd,
    p_output_cost_usd: cost.output_cost_usd,
    p_model: input.model,
    p_action: input.action,
    p_input_tokens: cost.input_tokens,
    p_output_tokens: cost.output_tokens,
    p_cost_basis: "configured_token_rates"
  });
  if (error) throw new Error("Unable to settle AI assistant usage.", { cause: error });
  return { ...cost, settlement: data };
}

async function releaseAssistantBudget(client, reservation) {
  requiredRpcClient(client);
  const { data, error } = await client.rpc("release_ai_assistant_budget", {
    p_operation_id: reservation.operationId
  });
  if (error) throw new Error("Unable to release AI assistant budget reservation.", { cause: error });
  return data;
}

module.exports = {
  assistantCostRates,
  calculatePilotBudget,
  pilotBudgetConfig,
  releaseAssistantBudget,
  reserveAssistantBudget,
  settleAssistantBudget
};
