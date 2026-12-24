"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateBusinessResult,
  calculateCreditSale,
  calculateHeartMuLaCost,
  calculatePilotBudget,
  calculateTokenCost
} = require("../lib/automatic-accounting");

test("calculates OpenAI token cost from configured per-million rates", () => {
  const result = calculateTokenCost({
    inputTokens: 3000,
    outputTokens: 1500,
    inputUsdPerMillion: 0.1,
    outputUsdPerMillion: 0.5
  });
  assert.equal(result.total_tokens, 4500);
  assert.equal(result.total_cost_usd, 0.00105);
});

test("does not invent HeartMuLa USD price when account rate is unknown", () => {
  const result = calculateHeartMuLaCost({ credits: 10 });
  assert.equal(result.cost_usd, null);
  assert.equal(result.requires_verified_account_pricing, true);
});

test("calculates HeartMuLa USD cost only when a verified rate is supplied", () => {
  const result = calculateHeartMuLaCost({ credits: 10, usdPerCredit: 0.008, costBasis: "provider_invoice" });
  assert.equal(result.cost_usd, 0.08);
  assert.equal(result.cost_basis, "provider_invoice");
});

test("calculates credit unit price and gross profit automatically", () => {
  const sale = calculateCreditSale({ credits: 100, priceUsd: 5 });
  assert.equal(sale.price_per_credit_usd, 0.05);
  const business = calculateBusinessResult({ revenueUsd: 5, costsUsd: 0.08 });
  assert.equal(business.gross_profit_usd, 4.92);
  assert.equal(business.margin_percent, 98.4);
});

test("pilot budget accounts for settled and reserved spend before allowing a new reservation", () => {
  assert.equal(calculatePilotBudget({ limitUsd: 5, settledUsd: 3, reservedUsd: 1.5 }).remaining_usd, 0.5);
  assert.equal(calculatePilotBudget({ limitUsd: 5, settledUsd: 4.8, reservedUsd: 0.2 }).allowed_to_reserve, false);
  assert.equal(calculatePilotBudget({ limitUsd: 5, settledUsd: 5.1 }).over_limit, true);
});

test("rejects invalid token rates, fractional provider credits and negative values", () => {
  assert.throws(() => calculateTokenCost({ inputUsdPerMillion: -1, outputUsdPerMillion: 1 }), /non-negative/);
  assert.throws(() => calculateHeartMuLaCost({ credits: 2.5 }), /whole number/);
  assert.throws(() => calculateCreditSale({ credits: -1, priceUsd: 2 }), /non-negative/);
});
