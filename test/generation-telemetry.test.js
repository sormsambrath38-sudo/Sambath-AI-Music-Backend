"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAcceptedTelemetry, buildTerminalTelemetry } = require("../lib/generation-telemetry");

test("builds accepted telemetry with unknown cost kept null", () => {
  const row = buildAcceptedTelemetry({
    taskId: "provider-task-1",
    userId: "00000000-0000-4000-8000-000000000001",
    provider: "ace_step",
    model: "acestep-v15-turbo",
    requestedDurationSeconds: 180,
    inferenceSteps: 8,
    thinking: true,
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    providerAcceptedAt: "2026-12-22T02:00:04.000Z"
  });
  assert.equal(row.status, "accepted");
  assert.equal(row.total_elapsed_seconds, null);
  assert.equal(row.provider_runtime_seconds, null);
  assert.equal(row.actual_allocated_cost_usd, null);
  assert.equal(row.cost_source, null);
});

test("builds terminal telemetry using backend elapsed time only", () => {
  const row = buildTerminalTelemetry({
    status: "completed",
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    completedAt: "2026-12-22T02:02:30.000Z"
  });
  assert.equal(row.status, "completed");
  assert.equal(row.total_elapsed_seconds, 150);
  assert.equal(Object.hasOwn(row, "provider_runtime_seconds"), false);
  assert.equal(Object.hasOwn(row, "actual_allocated_cost_usd"), false);
  assert.equal(Object.hasOwn(row, "cost_source"), false);
  assert.equal(Object.hasOwn(row, "cost_note"), false);
});

test("accepts provider runtime and invoice cost only when explicitly supplied", () => {
  const row = buildTerminalTelemetry({
    status: "failed",
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    completedAt: "2026-12-22T02:00:20.000Z",
    providerRuntimeSeconds: 12.5,
    actualAllocatedCostUsd: 0.035,
    costSource: "provider_invoice",
    costNote: "Provider invoice line item"
  });
  assert.equal(row.provider_runtime_seconds, 12.5);
  assert.equal(row.actual_allocated_cost_usd, 0.035);
  assert.equal(row.cost_source, "provider_invoice");
});

test("routine polling omits cost fields so reconciled values are preserved", () => {
  const row = buildTerminalTelemetry({
    status: "completed",
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    completedAt: "2026-12-22T02:02:30.000Z"
  });
  assert.equal(Object.hasOwn(row, "actual_allocated_cost_usd"), false);
  assert.equal(Object.hasOwn(row, "cost_source"), false);
});

test("rejects invalid task data and timestamps", () => {
  assert.throws(() => buildAcceptedTelemetry({ taskId: "", userId: "u", requestStartedAt: "bad", providerAcceptedAt: "bad" }), /taskId/);
  assert.throws(() => buildTerminalTelemetry({ status: "processing", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T02:01:00Z" }), /completed or failed/);
  assert.throws(() => buildTerminalTelemetry({ status: "completed", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T01:59:00Z" }), /before/);
});

test("requires a documented cost source and never accepts guessed negatives", () => {
  const base = { status: "completed", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T02:01:00Z" };
  assert.throws(() => buildTerminalTelemetry({ ...base, actualAllocatedCostUsd: 0.1 }), /costSource is required/);
  assert.throws(() => buildTerminalTelemetry({ ...base, costSource: "provider_invoice" }), /actualAllocatedCostUsd is required/);
  assert.throws(() => buildTerminalTelemetry({ ...base, providerRuntimeSeconds: -1 }), /non-negative/);
});
