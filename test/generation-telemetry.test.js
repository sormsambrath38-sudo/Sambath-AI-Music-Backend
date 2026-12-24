"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildAcceptedTelemetry, buildTerminalTelemetry, persistAcceptedGenerationTelemetry } = require("../lib/generation-telemetry");

test("records accepted provider jobs without guessing cost", () => {
  const row = buildAcceptedTelemetry({
    taskId: "00000000-0000-4000-8000-000000000099",
    providerTaskId: "provider-task-1",
    userId: "00000000-0000-4000-8000-000000000001",
    provider: "heartmula",
    model: "heartmula-v1",
    requestedDurationSeconds: 180,
    inferenceSteps: 8,
    thinking: true,
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    providerAcceptedAt: "2026-12-22T02:00:04.000Z"
  });
  assert.equal(row.status, "accepted");
  assert.equal(row.provider_task_id, "provider-task-1");
  assert.equal(row.requested_duration_seconds, 180);
  assert.equal(row.total_elapsed_seconds, null);
  assert.equal(row.actual_allocated_cost_usd, null);
  assert.equal(row.cost_source, null);
});


test("persists accepted telemetry idempotently by local task ID", async () => {
  let table = null;
  let saved = null;
  let options = null;
  const fakeSupabase = {
    from(name) {
      table = name;
      return {
        async upsert(row, opts) { saved = row; options = opts; return { error: null }; }
      };
    }
  };
  await persistAcceptedGenerationTelemetry(fakeSupabase, {
    taskId: "00000000-0000-4000-8000-000000000099",
    providerTaskId: "provider-task-1",
    userId: "00000000-0000-4000-8000-000000000001",
    provider: "heartmula",
    model: "heartmula-v1",
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    providerAcceptedAt: "2026-12-22T02:00:04.000Z"
  });
  assert.equal(table, "ai_generation_usage_events");
  assert.equal(saved.task_id, "00000000-0000-4000-8000-000000000099");
  assert.deepEqual(options, { onConflict: "task_id", ignoreDuplicates: true });
  assert.equal(saved.actual_allocated_cost_usd, null);
});

test("surfaces telemetry persistence errors for safe caller handling", async () => {
  const fakeSupabase = {
    from() {
      return { async upsert() { return { error: { message: "table missing" } }; } };
    }
  };
  await assert.rejects(() => persistAcceptedGenerationTelemetry(fakeSupabase, {
    taskId: "00000000-0000-4000-8000-000000000099",
    userId: "00000000-0000-4000-8000-000000000001",
    provider: "heartmula",
    requestStartedAt: "2026-12-22T02:00:00Z",
    providerAcceptedAt: "2026-12-22T02:00:04Z"
  }), /table missing/);
});

test("calculates backend elapsed time for terminal jobs only", () => {
  const row = buildTerminalTelemetry({
    status: "completed",
    requestStartedAt: "2026-12-22T02:00:00.000Z",
    completedAt: "2026-12-22T02:02:30.000Z"
  });
  assert.equal(row.status, "completed");
  assert.equal(row.total_elapsed_seconds, 150);
  assert.equal(Object.hasOwn(row, "provider_runtime_seconds"), false);
  assert.equal(Object.hasOwn(row, "actual_allocated_cost_usd"), false);
});

test("accepts explicit provider runtime and invoice-backed cost only", () => {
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

test("routine polling preserves later reconciled cost values", () => {
  const row = buildTerminalTelemetry({
    status: "completed",
    requestStartedAt: "2026-12-22T02:00:00Z",
    completedAt: "2026-12-22T02:02:30Z"
  });
  assert.equal(Object.hasOwn(row, "actual_allocated_cost_usd"), false);
  assert.equal(Object.hasOwn(row, "cost_source"), false);
});

test("rejects invalid task data, timestamps and status", () => {
  assert.throws(() => buildAcceptedTelemetry({ taskId: "", userId: "u", requestStartedAt: "bad", providerAcceptedAt: "bad" }), /taskId/);
  assert.throws(() => buildTerminalTelemetry({ status: "processing", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T02:01:00Z" }), /completed or failed/);
  assert.throws(() => buildTerminalTelemetry({ status: "completed", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T01:59:00Z" }), /before/);
});

test("requires a documented cost source and rejects negative runtime", () => {
  const base = { status: "completed", requestStartedAt: "2026-12-22T02:00:00Z", completedAt: "2026-12-22T02:01:00Z" };
  assert.throws(() => buildTerminalTelemetry({ ...base, actualAllocatedCostUsd: 0.1 }), /costSource is required/);
  assert.throws(() => buildTerminalTelemetry({ ...base, costSource: "provider_invoice" }), /actualAllocatedCostUsd is required/);
  assert.throws(() => buildTerminalTelemetry({ ...base, providerRuntimeSeconds: -1 }), /non-negative/);
});
