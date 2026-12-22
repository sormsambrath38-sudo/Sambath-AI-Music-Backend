# AI Finance Metering Foundation

This change adds a deterministic, provider-neutral cost calculator and unit tests.

## Safety and accounting rules

- No provider prices are hard-coded. Rates must come from verified account invoices, usage reports, or owner-approved configuration.
- Missing usage or rates remain `null` (unknown), never zero. A total is reported only when every cost component is known; unknown costs are counted separately.
- Usage and cost are separated. Record real LLM tokens, music-provider credits, GPU seconds, storage and egress per task.
- Failed tasks and retries must remain visible in the ledger. This calculator does not assume a refund or a retry cost; record the actual provider/GPU usage and refund as separate ledger facts.
- Price suggestions are math only. No customer plan, credit balance, or public price is changed.
- Currency is USD in this first version; convert source invoices using a recorded FX rate before supplying USD rates.
- This is not yet connected to Supabase, the generation endpoint, billing, or Owner Center. Integration requires a separate schema and data-flow review.

## Use

```js
const { calculateJobCost, priceForGrossMargin, summarizeJobs } =
  require("./lib/finance-cost-calculator");

const cost = calculateJobCost(
  { llmInputTokens: 1200, llmOutputTokens: 300, musicProviderCredits: 10 },
  { llmInputUsdPerMillionTokens: 0.10, llmOutputUsdPerMillionTokens: 0.50,
    musicProviderUsdPerCredit: 0.01 }
);
```

Do not copy the example rates into production. They are illustrative only.
