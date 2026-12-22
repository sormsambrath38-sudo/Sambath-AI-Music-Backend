"use strict";

// Provider-neutral contract helpers. Provider-specific endpoint names, payloads and
// status mappings must come only from a verified provider contract.
const CANONICAL_STATUSES = Object.freeze(["queued", "processing", "completed", "failed"]);

function requiredText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function normalizeAcceptedTask(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new TypeError("Provider acceptance result must be an object");
  }
  return Object.freeze({
    providerTaskId: requiredText(result.providerTaskId, "providerTaskId"),
    acceptedAt: result.acceptedAt == null ? null : requiredText(result.acceptedAt, "acceptedAt")
  });
}

function normalizeProviderStatus(rawStatus, verifiedStatusMap) {
  const source = requiredText(rawStatus, "rawStatus").toLowerCase();
  if (!verifiedStatusMap || typeof verifiedStatusMap !== "object" || Array.isArray(verifiedStatusMap)) {
    throw new TypeError("A verified provider status map is required");
  }
  const canonical = verifiedStatusMap[source];
  if (!CANONICAL_STATUSES.includes(canonical)) {
    throw new TypeError("Provider status is unmapped or maps to an unsupported canonical status");
  }
  return canonical;
}

function normalizeAudioDescriptor(audio) {
  if (!audio || typeof audio !== "object" || Array.isArray(audio)) {
    throw new TypeError("Verified audio descriptor is required");
  }
  const contentType = requiredText(audio.contentType, "contentType").toLowerCase();
  if (!contentType.startsWith("audio/")) {
    throw new TypeError("Audio contentType must use the audio/* media type");
  }
  const contentLength = audio.contentLength == null ? null : Number(audio.contentLength);
  if (contentLength !== null && (!Number.isSafeInteger(contentLength) || contentLength < 0)) {
    throw new TypeError("contentLength must be a non-negative safe integer or null");
  }
  return Object.freeze({ contentType, contentLength });
}

function nullableNonNegativeNumber(value, field) {
  if (value == null) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new TypeError(`${field} must be a non-negative finite number or null`);
  }
  return number;
}

function normalizeProviderUsage(usage) {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
    throw new TypeError("Provider usage must be an object; use null fields when unknown");
  }
  const currency = usage.currency == null ? null : requiredText(usage.currency, "currency").toUpperCase();
  return Object.freeze({
    providerUnits: nullableNonNegativeNumber(usage.providerUnits, "providerUnits"),
    runtimeSeconds: nullableNonNegativeNumber(usage.runtimeSeconds, "runtimeSeconds"),
    costAmount: nullableNonNegativeNumber(usage.costAmount, "costAmount"),
    currency,
    costSource: usage.costSource == null ? null : requiredText(usage.costSource, "costSource")
  });
}

function validateIdempotencyKey(value) {
  const key = requiredText(value, "idempotencyKey");
  if (key.length > 200) throw new TypeError("idempotencyKey must be 200 characters or fewer");
  return key;
}

module.exports = {
  CANONICAL_STATUSES,
  normalizeAcceptedTask,
  normalizeProviderStatus,
  normalizeAudioDescriptor,
  normalizeProviderUsage,
  validateIdempotencyKey
};
