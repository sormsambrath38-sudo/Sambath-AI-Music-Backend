"use strict";

function finiteNonNegative(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new TypeError(field + " must be a finite non-negative number.");
  return number;
}

function roundUsd(value) {
  return Math.round((value + Number.EPSILON) * 1e8) / 1e8;
}

function calculateTokenCost(input = {}) {
  const inputTokens = finiteNonNegative(input.inputTokens ?? 0, "inputTokens");
  const outputTokens = finiteNonNegative(input.outputTokens ?? 0, "outputTokens");
  const inputUsdPerMillion = finiteNonNegative(input.inputUsdPerMillion, "inputUsdPerMillion");
  const outputUsdPerMillion = finiteNonNegative(input.outputUsdPerMillion, "outputUsdPerMillion");
  const inputCostUsd = inputTokens * inputUsdPerMillion / 1_000_000;
  const outputCostUsd = outputTokens * outputUsdPerMillion / 1_000_000;
  return {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
    input_cost_usd: roundUsd(inputCostUsd),
    output_cost_usd: roundUsd(outputCostUsd),
    total_cost_usd: roundUsd(inputCostUsd + outputCostUsd),
    cost_basis: "configured_token_rates"
  };
}

function calculateHeartMuLaCost(input = {}) {
  const credits = finiteNonNegative(input.credits, "credits");
  if (!Number.isInteger(credits)) throw new TypeError("credits must be a whole number.");
  if (input.usdPerCredit === undefined || input.usdPerCredit === null) {
    return {
      provider_credits: credits,
      cost_usd: null,
      cost_basis: "unpriced_provider_credits",
      requires_verified_account_pricing: true
    };
  }
  const usdPerCredit = finiteNonNegative(input.usdPerCredit, "usdPerCredit");
  return {
    provider_credits: credits,
    cost_usd: roundUsd(credits * usdPerCredit),
    cost_basis: input.costBasis === "provider_invoice" ? "provider_invoice" : "configured_credit_rate",
    requires_verified_account_pricing: false
  };
}

function calculateBusinessResult(input = {}) {
  const revenueUsd = finiteNonNegative(input.revenueUsd ?? 0, "revenueUsd");
  const costsUsd = finiteNonNegative(input.costsUsd ?? 0, "costsUsd");
  const profitUsd = roundUsd(revenueUsd - costsUsd);
  return {
    revenue_usd: roundUsd(revenueUsd),
    costs_usd: roundUsd(costsUsd),
    gross_profit_usd: profitUsd,
    margin_percent: revenueUsd > 0 ? roundUsd((profitUsd / revenueUsd) * 100) : null
  };
}

function calculateCreditSale(input = {}) {
  const credits = finiteNonNegative(input.credits, "credits");
  const priceUsd = finiteNonNegative(input.priceUsd, "priceUsd");
  if (!Number.isInteger(credits) || credits < 1) throw new TypeError("credits must be a positive whole number.");
  return {
    credits,
    sale_price_usd: roundUsd(priceUsd),
    price_per_credit_usd: roundUsd(priceUsd / credits)
  };
}

function calculatePilotBudget(input = {}) {
  const limitUsd = finiteNonNegative(input.limitUsd, "limitUsd");
  const settledUsd = finiteNonNegative(input.settledUsd ?? 0, "settledUsd");
  const reservedUsd = finiteNonNegative(input.reservedUsd ?? 0, "reservedUsd");
  const remainingUsd = roundUsd(Math.max(0, limitUsd - settledUsd - reservedUsd));
  return {
    limit_usd: roundUsd(limitUsd),
    settled_usd: roundUsd(settledUsd),
    reserved_usd: roundUsd(reservedUsd),
    remaining_usd: remainingUsd,
    allowed_to_reserve: remainingUsd > 0,
    over_limit: settledUsd + reservedUsd > limitUsd
  };
}

module.exports = {
  calculateBusinessResult,
  calculateCreditSale,
  calculateHeartMuLaCost,
  calculatePilotBudget,
  calculateTokenCost
};
