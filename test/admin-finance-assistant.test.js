"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveFinancePeriod, summarizeFinanceEntries, buildFinanceInsightMessages } = require("../lib/admin-finance-assistant");

test("resolves all-time period without a date filter", () => {
  assert.deepEqual(resolveFinancePeriod("all"), { start: null, end: null });
});

test("resolves UTC today and month boundaries", () => {
  const now = new Date("2026-12-22T07:00:00.000Z");
  assert.deepEqual(resolveFinancePeriod("today", now), {
    start: "2026-12-22T00:00:00.000Z",
    end: "2026-12-22T07:00:00.000Z"
  });
  assert.deepEqual(resolveFinancePeriod("month", now), {
    start: "2026-12-01T00:00:00.000Z",
    end: "2026-12-22T07:00:00.000Z"
  });
});

test("rejects unsupported reporting periods", () => {
  assert.throws(() => resolveFinancePeriod("year"), /Unsupported finance period/);
});

test("summarizes revenue and expenses without treating unknown values as profit", () => {
  const result = summarizeFinanceEntries([
    { entry_type: "revenue", amount_usd: "25.50" },
    { entry_type: "expense", amount_usd: 7.25 },
    { entry_type: "unknown", amount_usd: 99 },
    { entry_type: "expense", amount_usd: null }
  ]);
  assert.deepEqual(result, {
    recordedRevenueUsd: 25.5,
    recordedExpensesUsd: 7.25,
    recordedNetUsd: 18.25,
    recordsAnalyzed: 4
  });
});

test("rejects non-array finance data", () => {
  assert.throws(() => summarizeFinanceEntries({}), /entries must be an array/);
});

test("Admin AI prompt clearly limits analysis to recorded data and blocks privileged actions", () => {
  const messages = buildFinanceInsightMessages({
    recordedRevenueUsd: 10,
    recordedExpensesUsd: 4,
    recordedNetUsd: 6,
    recordsAnalyzed: 2
  }, "30d", 2, false);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /never invent provider prices/);
  assert.match(messages[0].content, /never change credits/);
  assert.match(messages[1].content, /unrecorded generation costs/);
});
