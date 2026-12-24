"use strict";

const DEFAULT_MAX_AUDIO_BYTES = 50 * 1024 * 1024;

function validateHeartMuLaMp3(value, options = {}) {
  const maxBytes = Number(options.maxBytes ?? DEFAULT_MAX_AUDIO_BYTES);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > DEFAULT_MAX_AUDIO_BYTES) {
    throw new TypeError("maxBytes must be a positive safe integer no greater than 50 MB.");
  }
  if (!Buffer.isBuffer(value) || value.length === 0 || value.length > maxBytes) {
    const error = new Error("HeartMuLa audio must be a non-empty Buffer no larger than the configured limit.");
    error.code = "HEARTMULA_AUDIO_SIZE_INVALID";
    throw error;
  }

  const hasId3 = value.length >= 3 && value.toString("ascii", 0, 3) === "ID3";
  const hasMp3Frame = value.length >= 4 &&
    value[0] === 0xff &&
    (value[1] & 0xe0) === 0xe0 &&
    ((value[1] >> 1) & 0x03) !== 0 &&
    ((value[2] >> 4) & 0x0f) !== 0x0f &&
    ((value[2] >> 2) & 0x03) !== 0x03;

  if (!hasId3 && !hasMp3Frame) {
    const error = new Error("HeartMuLa content is not a recognized MP3 stream.");
    error.code = "HEARTMULA_AUDIO_FORMAT_INVALID";
    throw error;
  }

  return Object.freeze({
    buffer: value,
    mimeType: "audio/mpeg",
    extension: "mp3",
    fileSize: value.length,
    signature: value.subarray(0, 12).toString("hex")
  });
}

module.exports = { DEFAULT_MAX_AUDIO_BYTES, validateHeartMuLaMp3 };
