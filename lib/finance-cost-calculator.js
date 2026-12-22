"use strict";

/**
 * Deterministic, provider-neutral cost calculator.
 * Rates must be supplied from verified invoices/account usage; this module
 * deliberately contains no default prices and never changes customer pricing.
 * All monetary results are USD unless the caller supplies rates in another
 * single, consistent currency.
 */

function finiteNonNegative(value, field) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(field + " must be a finite, non-negative number");
  }
  return number;
}

function rateCard(input = {}) {
  const rates = {
    llmInputUsdPerMillionTokens: finiteNonNegative(input.llmInputUsdPerMillionTokens, "llmInputUsdPerMillionTokens"),
    llmOutputUsdPerMillionTokens: finiteNonNegative(input.llmOutputUsdPerMillionTokens, "llmOutputUsdPerMillionTokens"),
    musicProviderUsdPerCredit: finiteNonNegative(input.musicProviderUsdPerCredit, "musicProviderUsdPerCredit"),
    gpuUsdPerSecond: finiteNonNegative(input.gpuUsdPerSecond, "gpuUsdPerSecond"),
    storageUsdPerGbMonth: finiteNonNegative(input.storageUsdPerGbMonth, "storageUsdPerGbMonth"),
    egressUsdPerGb: finiteNonNegative(input.egressUsdPerGb, "egressUsdPerGb"),
    fixedUsdPerJob: finiteNonNegative(input.fixedUsdPerJob, "fixedUsdPerJob")
  };
  return rates;
}

function calculateJobCost(usage = {}, configuredRates = {}) {
  const rates = rateCard(configuredRates);
  const inputTokens = finiteNonNegative(usage.llmInputTokens, "llmInputTokens");
  const outputTokens = finiteNonNegative(usage.llmOutputTokens, "llmOutputTokens");
  const providerCredits = finiteNonNegative(usage.musicProviderCredits, "musicProviderCredits");
  const gpuSeconds = finiteNonNegative(usage.gpuSeconds, "gpuSeconds");
  const storageGbMonths = finiteNonNegative(usage.storageGbMonths, "storageGbMonths");
  const egressGb = finiteNonNegative(usage.egressGb, "egressGb");
  const retries = finiteNonNegative(usage.retryCount, "retryCount");

  const components = {
    llmInputUsd: inputTokens / 1_000_000 * rates.llmInputUsdPerMillionTokens,
    llmOutputUsd: outputTokens / 1_000_000 * rates.llmOutputUsdPerMillionTokens,
    musicProviderUsd: providerCredits * rates.musicProviderUsdPerCredit,
    gpuUsd: gpuSeconds * rates.gpuUsdPerSecond,
    storageUsd: storageGbMonths * rates.storageUsdPerGbMonth,
    egressUsd: egressGb * rates.egressUsdPerGb,
    fixedUsd: rates.fixedUsdPerJob
  };
  const totalUsd = Object.values(components).reduce((sum, amount) => sum + amount, 0);

  return {
    currency: "USD",
    components,
    totalUsd,
    usage: { inputTokens, outputTokens, providerCredits, gpuSeconds, storageGbMonths, egressGb, retryCount: retries },
    accountingNote: "Retries are reported separately; include their actual provider/GPU usage in usage totals. No assumed retry charge is added."
  };
}

/**
 * Suggests a selling price only as a calculation. It never writes prices or
 * changes plans. margin is a fraction from 0 (0%) to <1 (100%).
 */
function priceForGrossMargin(unitCost, targetGrossMargin) {
  const cost = finiteNonNegative(unitCost, "unitCost");
  const margin = Number(targetGrossMargin);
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
    totalCostUsd: 0,
    averageCostUsd: 0
  };
  for (const job of jobs) {
    const status = String(job?.status || "unknown").toLowerCase();
    if (status === "completed" || status === "succeeded" || status === "success") summary.succeeded++;
    else if (status === "failed" || status === "cancelled" || status === "canceled") summary.failed++;
    else if (status === "queued" || status === "pending" || status === "processing" || status === "running") summary.processing++;
    else summary.unknown++;
    summary.totalCostUsd += finiteNonNegative(job?.costUsd, "job.costUsd");
  }
  summary.averageCostUsd = summary.jobs ? summary.totalCostUsd / summary.jobs : 0;
  return summary;
}

module.exports = { calculateJobCost, priceForGrossMargin, summarizeJobs };
