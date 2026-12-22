"use strict";

/**
 * Deterministic, provider-neutral cost calculator.
 * Missing usage/rates remain unknown (null); they are never silently treated as free.
 * Rates must come from verified invoices/account usage. This module never changes
 * customer pricing. All monetary results are USD.
 */
function optionalNonNegative(value, field) {
  if (value === undefined || value === null) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(field + " must be a finite, non-negative number or null");
  }
  return number;
}

function rateCard(input = {}) {
  return {
    llmInputUsdPerMillionTokens: optionalNonNegative(input.llmInputUsdPerMillionTokens, "llmInputUsdPerMillionTokens"),
    llmOutputUsdPerMillionTokens: optionalNonNegative(input.llmOutputUsdPerMillionTokens, "llmOutputUsdPerMillionTokens"),
    musicProviderUsdPerCredit: optionalNonNegative(input.musicProviderUsdPerCredit, "musicProviderUsdPerCredit"),
    gpuUsdPerSecond: optionalNonNegative(input.gpuUsdPerSecond, "gpuUsdPerSecond"),
    storageUsdPerGbMonth: optionalNonNegative(input.storageUsdPerGbMonth, "storageUsdPerGbMonth"),
    egressUsdPerGb: optionalNonNegative(input.egressUsdPerGb, "egressUsdPerGb"),
    fixedUsdPerJob: optionalNonNegative(input.fixedUsdPerJob, "fixedUsdPerJob")
  };
}

function componentCost(usage, rate, multiplier = 1) {
  if (usage === 0) return 0;
  if (usage === null || rate === null) return null;
  return usage * rate * multiplier;
}

function calculateJobCost(usage = {}, configuredRates = {}) {
  const rates = rateCard(configuredRates);
  const measured = {
    inputTokens: optionalNonNegative(usage.llmInputTokens, "llmInputTokens"),
    outputTokens: optionalNonNegative(usage.llmOutputTokens, "llmOutputTokens"),
    providerCredits: optionalNonNegative(usage.musicProviderCredits, "musicProviderCredits"),
    gpuSeconds: optionalNonNegative(usage.gpuSeconds, "gpuSeconds"),
    storageGbMonths: optionalNonNegative(usage.storageGbMonths, "storageGbMonths"),
    egressGb: optionalNonNegative(usage.egressGb, "egressGb"),
    retryCount: optionalNonNegative(usage.retryCount, "retryCount")
  };

  const components = {
    llmInputUsd: componentCost(measured.inputTokens, rates.llmInputUsdPerMillionTokens, 1 / 1_000_000),
    llmOutputUsd: componentCost(measured.outputTokens, rates.llmOutputUsdPerMillionTokens, 1 / 1_000_000),
    musicProviderUsd: componentCost(measured.providerCredits, rates.musicProviderUsdPerCredit),
    gpuUsd: componentCost(measured.gpuSeconds, rates.gpuUsdPerSecond),
    storageUsd: componentCost(measured.storageGbMonths, rates.storageUsdPerGbMonth),
    egressUsd: componentCost(measured.egressGb, rates.egressUsdPerGb),
    fixedUsd: rates.fixedUsdPerJob
  };
  const unknownComponents = Object.entries(components).filter(([, value]) => value === null).map(([key]) => key);
  const totalUsd = unknownComponents.length
    ? null
    : Object.values(components).reduce((sum, amount) => sum + amount, 0);

  return {
    currency: "USD",
    components,
    totalUsd,
    isComplete: unknownComponents.length === 0,
    unknownComponents,
    usage: measured,
    accountingNote: "Unknown usage or rates remain null. Retries are reported separately; include their actual provider/GPU usage in measured usage. No assumed retry charge is added."
  };
}

/** Calculates a price suggestion only. It never writes prices or changes plans. */
function priceForGrossMargin(unitCost, targetGrossMargin) {
  const cost = optionalNonNegative(unitCost, "unitCost");
  const margin = Number(targetGrossMargin);
  if (cost === null) throw new TypeError("unitCost must be known before suggesting a price");
  if (!Number.isFinite(margin) || margin < 0 || margin >= 1) {
    throw new TypeError("targetGrossMargin must be >= 0 and < 1");
  }
  return {
    currency: "USD",
    unitCostUsd: cost,
    targetGrossMargin: margin,
    suggestedPriceUsd: cost === 0 ? 0 : cost / (1 - margin),
    warning: "Calculation only. Review taxes, payment fees, refunds, support, FX and market positioning before approving a public price."
  };
}

function summarizeJobs(jobs = []) {
  if (!Array.isArray(jobs)) throw new TypeError("jobs must be an array");
  const summary = {
    jobs: jobs.length,
    succeeded: 0,
    failed: 0,
    processing: 0,
    unknown: 0,
    knownCostJobs: 0,
    unknownCostJobs: 0,
    knownCostUsd: 0,
    averageKnownCostUsd: 0
  };
  for (const job of jobs) {
    const status = String(job?.status || "unknown").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") summary.succeeded++;
    else if (status === "failed" || status === "cancelled" || status === "canceled") summary.failed++;
    else if (status === "queued" || status === "pending" || status === "processing" || status === "running") summary.processing++;
    else summary.unknown++;
    const cost = optionalNonNegative(job?.costUsd, "job.costUsd");
    if (cost === null) summary.unknownCostJobs++;
    else {
      summary.knownCostJobs++;
      summary.knownCostUsd += cost;
    }
  }
  summary.averageKnownCostUsd = summary.knownCostJobs
    ? summary.knownCostUsd / summary.knownCostJobs
    : null;
  return summary;
}

module.exports = { calculateJobCost, priceForGrossMargin, summarizeJobs };
