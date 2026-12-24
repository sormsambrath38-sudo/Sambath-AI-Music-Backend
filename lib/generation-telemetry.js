"use strict";

const TERMINAL_STATUSES = new Set(["completed", "failed"]);
const COST_SOURCES = new Set(["provider_invoice", "period_allocation", "benchmark_estimate"]);

function requiredString(value, field) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(field + " must be a non-empty string");
  return value.trim();
}

function isoTimestamp(value, field) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(field + " must be a valid timestamp");
  return date.toISOString();
}

function optionalNonNegative(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new TypeError(field + " must be a finite, non-negative number");
  return number;
}

function buildAcceptedTelemetry(input = {}) {
  const requestedDurationSeconds = optionalNonNegative(input.requestedDurationSeconds, "requestedDurationSeconds");
  const inferenceSteps = optionalNonNegative(input.inferenceSteps, "inferenceSteps");
  if (requestedDurationSeconds !== null && (!Number.isInteger(requestedDurationSeconds) || requestedDurationSeconds < 1 || requestedDurationSeconds > 600)) {
    throw new TypeError("requestedDurationSeconds must be an integer between 1 and 600");
  }
  if (inferenceSteps !== null && (!Number.isInteger(inferenceSteps) || inferenceSteps < 1)) {
    throw new TypeError("inferenceSteps must be a positive integer");
  }
  if (input.thinking !== undefined && input.thinking !== null && typeof input.thinking !== "boolean") {
    throw new TypeError("thinking must be a boolean");
  }
  return {
    task_id: requiredString(input.taskId, "taskId"),
    user_id: requiredString(input.userId, "userId"),
    provider: requiredString(input.provider || "unknown", "provider"),
    provider_task_id: input.providerTaskId == null ? null : requiredString(input.providerTaskId, "providerTaskId"),
    model: input.model == null ? null : requiredString(input.model, "model"),
    gpu_type: input.gpuType == null ? null : requiredString(input.gpuType, "gpuType"),
    requested_duration_seconds: requestedDurationSeconds,
    inference_steps: inferenceSteps,
    thinking: input.thinking ?? null,
    status: "accepted",
    request_started_at: isoTimestamp(input.requestStartedAt, "requestStartedAt"),
    provider_accepted_at: isoTimestamp(input.providerAcceptedAt, "providerAcceptedAt"),
    completed_at: null,
    total_elapsed_seconds: null,
    provider_runtime_seconds: null,
    actual_allocated_cost_usd: null,
    cost_source: null,
    cost_note: null
  };
}


async function persistAcceptedGenerationTelemetry(supabase, input = {}) {
  if (!supabase || typeof supabase.from !== "function") {
    throw new TypeError("A configured Supabase service-role client is required.");
  }
  const row = buildAcceptedTelemetry(input);
  const { error } = await supabase
    .from("ai_generation_usage_events")
    .upsert(row, { onConflict: "task_id", ignoreDuplicates: true });
  if (error) throw new Error("Could not persist generation telemetry: " + error.message);
  return row;
}

function buildTerminalTelemetry(input = {}) {
  const status = requiredString(input.status, "status").toLowerCase();
  if (!TERMINAL_STATUSES.has(status)) throw new TypeError("status must be completed or failed");
  const startedAt = new Date(isoTimestamp(input.requestStartedAt, "requestStartedAt"));
  const completedAt = new Date(isoTimestamp(input.completedAt, "completedAt"));
  const elapsedSeconds = (completedAt.getTime() - startedAt.getTime()) / 1000;
  if (elapsedSeconds < 0) throw new TypeError("completedAt cannot be before requestStartedAt");
  const patch = { status, completed_at: completedAt.toISOString(), total_elapsed_seconds: elapsedSeconds };
  const providerRuntimeSeconds = optionalNonNegative(input.providerRuntimeSeconds, "providerRuntimeSeconds");
  if (providerRuntimeSeconds !== null) patch.provider_runtime_seconds = providerRuntimeSeconds;
  const actualAllocatedCostUsd = optionalNonNegative(input.actualAllocatedCostUsd, "actualAllocatedCostUsd");
  const costSource = input.costSource == null ? null : requiredString(input.costSource, "costSource");
  if (costSource !== null && !COST_SOURCES.has(costSource)) throw new TypeError("costSource is not supported");
  if (actualAllocatedCostUsd !== null && costSource === null) throw new TypeError("costSource is required when actualAllocatedCostUsd is supplied");
  if (costSource !== null && actualAllocatedCostUsd === null) throw new TypeError("actualAllocatedCostUsd is required when costSource is supplied");
  if (actualAllocatedCostUsd !== null) {
    patch.actual_allocated_cost_usd = actualAllocatedCostUsd;
    patch.cost_source = costSource;
  }
  if (input.costNote != null) patch.cost_note = String(input.costNote).slice(0, 1000);
  return patch;
}

module.exports = { buildAcceptedTelemetry, buildTerminalTelemetry, persistAcceptedGenerationTelemetry };
