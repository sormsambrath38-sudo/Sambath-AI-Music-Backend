"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  canonicalGenerationInput,
  normalizeSongDescription,
  generationFingerprint,
  idempotencyKey,
  normalizeHeartMuLaAcceptance,
  normalizeHeartMuLaTask
} = require("../lib/heartmula-generation");

const valid = {
  title: "Rainy Night",
  lyrics: "Khmer lyrics here",
  song_description: "Sad piano ballad",
  vocal: "male",
  mood: "sad",
  music_style: "Khmer emotional ballad",
  tempo: 68,
  duration_seconds: 180,
  instrumental: false,
  rights_confirmed: true
};

test("requires rights confirmation and vocal-only HeartMuLa requests", () => {
  assert.throws(() => canonicalGenerationInput({ ...valid, rights_confirmed: false }), /Rights confirmation/);
  assert.throws(() => canonicalGenerationInput({ ...valid, instrumental: true }), /vocal generation only/);
});

test("canonicalizes generation inputs and produces stable fingerprints", () => {
  const a = canonicalGenerationInput(valid);
  const equivalentInput = { ...valid, title: " Rainy Night " };
  assert.equal(a.title, "Rainy Night");
  assert.equal(generationFingerprint(valid), generationFingerprint(equivalentInput));
  assert.equal(generationFingerprint(valid).length, 64);
});

test("preserves HeartMuLa descriptions within the adapter limit without truncation", () => {
  const description="a".repeat(2000);
  assert.equal(normalizeSongDescription(description),description);
  assert.equal(canonicalGenerationInput({...valid,song_description:description}).song_description,description);
});
test("rejects over-limit HeartMuLa descriptions instead of silently truncating them", () => {
  const description="a".repeat(2001);
  assert.throws(()=>normalizeSongDescription(description),error=>error.code==="HEARTMULA_DESCRIPTION_TOO_LONG"&&/2,000/.test(error.message));
  assert.throws(()=>canonicalGenerationInput({...valid,song_description:description}),error=>error.code==="HEARTMULA_DESCRIPTION_TOO_LONG");
});
test("preserves Khmer Song Description text at the adapter boundary", () => {
  const description="ភ្លៀង".repeat(300);
  assert.equal(normalizeSongDescription(description),description);
});
test("requires UUID idempotency keys because the persisted request schema is UUID", () => {
  assert.equal(idempotencyKey("123e4567-e89b-42d3-a456-426614174000"), "123e4567-e89b-42d3-a456-426614174000");
  assert.throws(() => idempotencyKey("sambath-random-key"), /must be a UUID/);
});

test("normalizes documented HeartMuLa task states", () => {
  assert.deepEqual(normalizeHeartMuLaAcceptance({ task_id: "provider-task-123", status: "pending" }), {
    providerTaskId: "provider-task-123", status: "queued"
  });
  assert.equal(normalizeHeartMuLaTask({ status: "running" }).status, "processing");
  assert.equal(normalizeHeartMuLaTask({ status: "streaming" }).status, "processing");
  assert.equal(normalizeHeartMuLaTask({ status: "succeeded" }).status, "completed");
  assert.equal(normalizeHeartMuLaTask({ status: "failed" }).status, "failed");
  assert.throws(() => normalizeHeartMuLaTask({ status: "mystery" }), /unmapped/);
});
