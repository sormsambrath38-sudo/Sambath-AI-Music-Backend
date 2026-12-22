"use strict";

const crypto = require("crypto");

function validateIdempotencyKey(value) {
  if (typeof value !== "string" || !/^[\x21-\x7E]{1,128}$/.test(value)) {
    throw new TypeError("A visible ASCII Idempotency-Key of 1–128 characters is required");
  }
  return value;
}

function fingerprintGenerationRequest(input = {}) {
  const canonical = {
    provider: String(input.provider || "heartmula"),
    title: String(input.title || "").trim(),
    lyrics: String(input.lyrics || ""),
    song_description: String(input.songDescription || ""),
    vocal: String(input.vocal || "male"),
    mood: String(input.mood || ""),
    music_style: String(input.musicStyle || ""),
    vocal_language: String(input.vocalLanguage || "auto"),
    tempo: Number(input.tempo),
    duration_seconds: Number(input.durationSeconds),
    instrumental: input.instrumental === true
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function createProviderIdempotencyKey(userId, idempotencyKey) {
  if (typeof userId !== "string" || !userId.trim()) throw new TypeError("userId is required");
  validateIdempotencyKey(idempotencyKey);
  const digest = crypto.createHash("sha256").update("heartmula:" + userId + ":" + idempotencyKey, "utf8").digest("hex");
  return "sambath-" + digest;
}

function createLocalTaskId(userId, idempotencyKey) {
  if (typeof userId !== "string" || !userId.trim()) throw new TypeError("userId is required");
  validateIdempotencyKey(idempotencyKey);
  const digest = crypto.createHash("sha256").update(userId + ":" + idempotencyKey, "utf8").digest("hex");
  return "smb_" + digest.slice(0, 48);
}

function mapReservationError(code) {
  switch (String(code || "")) {
    case "INSUFFICIENT_CREDITS": return { status: 402, code: "INSUFFICIENT_CREDITS" };
    case "CREDIT_COST_NOT_CONFIGURED": return { status: 503, code: "CREDIT_COST_NOT_CONFIGURED" };
    case "IDEMPOTENCY_KEY_CONFLICT": return { status: 409, code: "IDEMPOTENCY_KEY_CONFLICT" };
    default: return { status: 503, code: "CREDIT_WALLET_NOT_READY" };
  }
}

module.exports = { validateIdempotencyKey, fingerprintGenerationRequest, createProviderIdempotencyKey, createLocalTaskId, mapReservationError };
