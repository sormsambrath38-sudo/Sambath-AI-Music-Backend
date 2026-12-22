"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateIdempotencyKey, fingerprintGenerationRequest, createProviderIdempotencyKey, createLocalTaskId, mapReservationError } = require("../lib/generation-request");

test("accepts visible ASCII idempotency keys and rejects unsafe values", () => {
  assert.equal(validateIdempotencyKey("sambath-request-001"), "sambath-request-001");
  assert.throws(() => validateIdempotencyKey(""), /Idempotency-Key/);
  assert.throws(() => validateIdempotencyKey("contains space"), /Idempotency-Key/);
  assert.throws(() => validateIdempotencyKey("bad\nkey"), /Idempotency-Key/);
  assert.throws(() => validateIdempotencyKey("x".repeat(129)), /Idempotency-Key/);
});

test("uses a stable local task ID for retries of the same user and key", () => {
  const first = createLocalTaskId("user-1", "same-key");
  assert.equal(first, createLocalTaskId("user-1", "same-key"));
  assert.notEqual(first, createLocalTaskId("user-2", "same-key"));
  assert.notEqual(first, createLocalTaskId("user-1", "different-key"));
});

test("fingerprints all material generation inputs deterministically", () => {
  const input = { title:"Rain", lyrics:"Line 1", songDescription:"Sad piano", vocal:"male", mood:"sad", musicStyle:"ballad", vocalLanguage:"km", tempo:65, durationSeconds:180, instrumental:false };
  assert.equal(fingerprintGenerationRequest(input), fingerprintGenerationRequest({ ...input }));
  assert.notEqual(fingerprintGenerationRequest(input), fingerprintGenerationRequest({ ...input, lyrics:"Changed" }));
  assert.notEqual(fingerprintGenerationRequest(input), fingerprintGenerationRequest({ ...input, durationSeconds:240 }));
});

test("maps wallet failures to safe HTTP responses", () => {
  assert.deepEqual(mapReservationError("INSUFFICIENT_CREDITS"), { status:402, code:"INSUFFICIENT_CREDITS" });
  assert.deepEqual(mapReservationError("CREDIT_COST_NOT_CONFIGURED"), { status:503, code:"CREDIT_COST_NOT_CONFIGURED" });
  assert.equal(mapReservationError("UNKNOWN").code, "CREDIT_WALLET_NOT_READY");
});

test("provider idempotency keys are stable but isolated between SAMBATH users", () => {
  const first = createProviderIdempotencyKey("user-1", "same-key");
  assert.equal(first, createProviderIdempotencyKey("user-1", "same-key"));
  assert.notEqual(first, createProviderIdempotencyKey("user-2", "same-key"));
  assert.match(first, /^sambath-[a-f0-9]{64}$/);
});
