"use strict";

const crypto = require("crypto");
const { extractTaskId } = require("./heartmula-client");
const { normalizeProviderStatus, validateIdempotencyKey } = require("./music-provider-contract");

const HEARTMULA_STATUS_MAP = Object.freeze({
  pending: "queued",
  queued: "queued",
  running: "processing",
  streaming: "processing",
  succeeded: "completed",
  completed: "completed",
  failed: "failed"
});

const HEARTMULA_SONG_DESCRIPTION_MAX_LENGTH = 2000;
function normalizeSongDescription(value) {
  if(value===undefined||value===null||value==="")return "";
  if(typeof value!=="string")throw new TypeError("song_description must be a string.");
  const description=value.trim();
  if(description.length>HEARTMULA_SONG_DESCRIPTION_MAX_LENGTH){
    const error=new RangeError("Song Description exceeds the current HeartMuLa adapter limit of 2,000 UTF-16 code units. Shorten the description before generation; the original draft has not been changed.");
    error.code="HEARTMULA_DESCRIPTION_TOO_LONG";throw error;
  }
  return description;
}
function canonicalGenerationInput(input = {}) {
  const text = (value, field, max) => {
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
      throw new TypeError(field + " must be a non-empty string within its length limit.");
    }
    return value.trim();
  };
  if (input.rights_confirmed !== true) {
    const error = new Error("Rights confirmation is required.");
    error.code = "RIGHTS_CONFIRMATION_REQUIRED";
    throw error;
  }
  if (input.instrumental !== false) {
    const error = new Error("HeartMuLa currently supports vocal generation only.");
    error.code = "HEARTMULA_VOCAL_ONLY";
    throw error;
  }
  const rawVocal = String(input.vocal || "male").trim().toLowerCase();
  const vocalAliases = new Map([
    ["male", "male"], ["🎤 male", "male"], ["ប្រុស", "male"], ["សំឡេងប្រុស", "male"],
    ["female", "female"], ["🎤 female", "female"], ["ស្រី", "female"], ["សំឡេងស្រី", "female"],
    ["duet", "duet"], ["🎤 duet", "duet"], ["ច្រៀងគូ", "duet"], ["ច្រៀងពីរនាក់", "duet"]
  ]);
  const vocal = vocalAliases.get(rawVocal);
  if (!vocal) throw new TypeError("Unsupported vocal setting.");
  const tempo = Number(input.tempo);
  if (!Number.isInteger(tempo) || tempo < 40 || tempo > 240) throw new TypeError("Tempo must be between 40 and 240 BPM.");
  const duration = input.duration_seconds != null && input.duration_seconds !== "" ? Number(input.duration_seconds) : null;
  if (duration !== null && (!Number.isInteger(duration) || duration < 10 || duration > 360)) throw new TypeError("Duration must be between 10 and 360 seconds.");
  return Object.freeze({
    title: text(input.title, "title", 120),
    lyrics: text(input.lyrics, "lyrics", 12000),
    song_description: normalizeSongDescription(input.song_description),
    vocal,
    mood: text(input.mood || "emotional", "mood", 80),
    music_style: text(input.music_style || "Khmer Emotional Pop", "music_style", 240),
    vocal_language: typeof input.vocal_language === "string" ? input.vocal_language.trim().slice(0, 12) : "auto",
    tempo,
    duration_seconds: duration,
    instrumental: false,
    // Preserve the affirmative rights attestation in the canonical payload so
    // its fingerprint remains reproducible after normalization.
    rights_confirmed: true
  });
}

function generationFingerprint(input) {
  const canonical = canonicalGenerationInput(input);
  return crypto.createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

function normalizeHeartMuLaAcceptance(payload) {
  return Object.freeze({
    providerTaskId: extractTaskId(payload),
    status: normalizeProviderStatus(payload?.status || payload?.task?.status || payload?.data?.status || "pending", HEARTMULA_STATUS_MAP)
  });
}

function normalizeHeartMuLaTask(payload) {
  const rawStatus = payload?.status || payload?.task?.status || payload?.data?.status;
  const status = normalizeProviderStatus(rawStatus, HEARTMULA_STATUS_MAP);
  return Object.freeze({ status, rawStatus: String(rawStatus).toLowerCase() });
}

function idempotencyKey(value) {
  const key = validateIdempotencyKey(value);
  // generation_requests.idempotency_key is UUID. Fail closed rather than silently
  // changing the client key and defeating retry idempotency.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) {
    throw new TypeError("Idempotency-Key must be a UUID.");
  }
  return key.toLowerCase();
}

module.exports = {
  HEARTMULA_STATUS_MAP,
  HEARTMULA_SONG_DESCRIPTION_MAX_LENGTH,
  normalizeSongDescription,
  canonicalGenerationInput,
  generationFingerprint,
  idempotencyKey,
  normalizeHeartMuLaAcceptance,
  normalizeHeartMuLaTask
};
