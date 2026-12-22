const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeAcceptedTask,
  normalizeProviderStatus,
  normalizeAudioDescriptor,
  normalizeProviderUsage,
  validateIdempotencyKey
} = require("../lib/music-provider-contract");

test("accepted provider task requires a real provider task ID", () => {
  assert.deepEqual(normalizeAcceptedTask({ providerTaskId: "task-123" }), {
    providerTaskId: "task-123",
    acceptedAt: null
  });
  assert.throws(() => normalizeAcceptedTask({ providerTaskId: " " }), /providerTaskId/);
});

test("status normalization only accepts explicitly mapped provider states", () => {
  const map = { pending: "queued", running: "processing", done: "completed", error: "failed" };
  assert.equal(normalizeProviderStatus("RUNNING", map), "processing");
  assert.throws(() => normalizeProviderStatus("mystery", map), /unmapped/);
  assert.throws(() => normalizeProviderStatus("done", { done: "success" }), /unsupported/);
});

test("audio descriptor requires an audio media type and safe content length", () => {
  assert.deepEqual(normalizeAudioDescriptor({ contentType: "audio/mpeg", contentLength: 1200 }), {
    contentType: "audio/mpeg",
    contentLength: 1200
  });
  assert.throws(() => normalizeAudioDescriptor({ contentType: "text/html" }), /audio/);
  assert.throws(() => normalizeAudioDescriptor({ contentType: "audio/mpeg", contentLength: -1 }), /contentLength/);
});

test("unknown provider usage remains null and invalid negative values are rejected", () => {
  assert.deepEqual(normalizeProviderUsage({}), {
    providerUnits: null, runtimeSeconds: null, costAmount: null, currency: null, costSource: null
  });
  assert.throws(() => normalizeProviderUsage({ costAmount: -1 }), /costAmount/);
});

test("idempotency key is required and bounded", () => {
  assert.equal(validateIdempotencyKey("request-1"), "request-1");
  assert.throws(() => validateIdempotencyKey(" "), /idempotencyKey/);
  assert.throws(() => validateIdempotencyKey("x".repeat(201)), /200 characters/);
});
