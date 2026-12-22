"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateJobCost, priceForGrossMargin, summarizeJobs } = require("../lib/finance-cost-calculator");

function assertClose(actual, expected, epsilon = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`);
}

test("calculates each cost component from explicit measured usage and explicit rates", () => {
  const result = calculateJobCost(
    { llmInputTokens: 500000, llmOutputTokens: 100000, musicProviderCredits: 10, gpuSeconds: 30, storageGbMonths: 0.1, egressGb: 0.2, retryCount: 0 },
    { llmInputUsdPerMillionTokens: 1, llmOutputUsdPerMillionTokens: 2, musicProviderUsdPerCredit: 0.01, gpuUsdPerSecond: 0.001, storageUsdPerGbMonth: 0.1, egressUsdPerGb: 0.05, fixedUsdPerJob: 0.02 }
  );
  assertClose(result.components.llmInputUsd, 0.5);
  assertClose(result.components.llmOutputUsd, 0.2);
  assertClose(result.components.musicProviderUsd, 0.1);
  assertClose(result.components.gpuUsd, 0.03);
  assertClose(result.components.storageUsd, 0.01);
  assertClose(result.components.egressUsd, 0.01);
  assertClose(result.components.fixedUsd, 0.02);
  assertClose(result.totalUsd, 0.87);
  assert.equal(result.isComplete, true);
});

test("missing rates and usage remain unknown instead of being reported as free", () => {
  const result = calculateJobCost({ musicProviderCredits: 10 });
  assert.equal(result.components.musicProviderUsd, null);
  assert.equal(result.components.gpuUsd, null);
  assert.equal(result.totalUsd, null);
  assert.equal(result.isComplete, false);
  assert.ok(result.unknownComponents.includes("musicProviderUsd"));
});

test("explicit zero usage can be costed as zero even when a rate is unknown", () => {
  const result = calculateJobCost({ llmInputTokens: 0 }, {});
  assert.equal(result.components.llmInputUsd, 0);
  assert.equal(result.totalUsd, null);
});

test("rejects invalid usage and rates", () => {
  assert.throws(() => calculateJobCost({ gpuSeconds: -1 }), /non-negative/);
  assert.throws(() => calculateJobCost({}, { gpuUsdPerSecond: "NaN" }), /non-negative/);
  assert.throws(() => calculateJobCost({ llmInputTokens: Infinity }), /non-negative/);
});

test("reports retry count without inventing retry charges", () => {
  const result = calculateJobCost(
    { llmInputTokens: 0, llmOutputTokens: 0, musicProviderCredits: 0, gpuSeconds: 10, storageGbMonths: 0, egressGb: 0, retryCount: 2 },
    { llmInputUsdPerMillionTokens: 0, llmOutputUsdPerMillionTokens: 0, musicProviderUsdPerCredit: 0, gpuUsdPerSecond: 0.01, storageUsdPerGbMonth: 0, egressUsdPerGb: 0, fixedUsdPerJob: 0 }
  );
  assert.equal(result.usage.retryCount, 2);
  assertClose(result.components.gpuUsd, 0.1);
  assertClose(result.totalUsd, 0.1);
  assert.match(result.accountingNote, /actual provider\/GPU usage/);
});

test("calculates target gross margin without changing a price", () => {
  const result = priceForGrossMargin(0.4, 0.6);
  assert.equal(result.suggestedPriceUsd, 1);
  assert.throws(() => priceForGrossMargin(null, 0.6), /unitCost must be known/);
  assert.throws(() => priceForGrossMargin(1, 1), /< 1/);
});

test("summarizes known and unknown job costs separately", () => {
  const result = summarizeJobs([
    { status: "completed", costUsd: 0.4 },
    { status: "failed", costUsd: null },
    { status: "processing", costUsd: 0.2 }
  ]);
  assert.deepEqual(
    { jobs: result.jobs, succeeded: result.succeeded, failed: result.failed, processing: result.processing, knownCostJobs: result.knownCostJobs, unknownCostJobs: result.unknownCostJobs, knownCostUsd: result.knownCostUsd, averageKnownCostUsd: result.averageKnownCostUsd },
    { jobs: 3, succeeded: 1, failed: 1, processing: 1, knownCostJobs: 2, unknownCostJobs: 1, knownCostUsd: 0.6, averageKnownCostUsd: 0.3 }
  );
});

test("summarizes an empty reporting period safely", () => {
  assert.deepEqual(summarizeJobs([]), {
    jobs: 0,
    succeeded: 0,
    failed: 0,
    processing: 0,
    unknown: 0,
    knownCostJobs: 0,
    unknownCostJobs: 0,
    knownCostUsd: 0,
    averageKnownCostUsd: null
  });
});
