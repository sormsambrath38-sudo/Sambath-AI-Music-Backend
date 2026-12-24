"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateHeartMuLaMp3 } = require("../lib/heartmula-audio");

test("accepts MP3 with ID3 header and returns storage metadata", () => {
  const buffer = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(32)]);
  const result = validateHeartMuLaMp3(buffer);
  assert.equal(result.mimeType, "audio/mpeg");
  assert.equal(result.extension, "mp3");
  assert.equal(result.fileSize, buffer.length);
  assert.equal(result.buffer, buffer);
});

test("accepts a recognized MP3 frame without an ID3 tag", () => {
  const buffer = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0]);
  assert.equal(validateHeartMuLaMp3(buffer).extension, "mp3");
});

test("rejects empty, non-buffer, oversized and non-audio payloads", () => {
  assert.throws(() => validateHeartMuLaMp3(Buffer.alloc(0)), error => error.code === "HEARTMULA_AUDIO_SIZE_INVALID");
  assert.throws(() => validateHeartMuLaMp3("ID3"), error => error.code === "HEARTMULA_AUDIO_SIZE_INVALID");
  assert.throws(() => validateHeartMuLaMp3(Buffer.from("<html>error</html>")), error => error.code === "HEARTMULA_AUDIO_FORMAT_INVALID");
  assert.throws(() => validateHeartMuLaMp3(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(8)]), { maxBytes: 4 }), error => error.code === "HEARTMULA_AUDIO_SIZE_INVALID");
});

test("rejects invalid configured size limits", () => {
  assert.throws(() => validateHeartMuLaMp3(Buffer.from("ID3"), { maxBytes: 0 }), /maxBytes/);
  assert.throws(() => validateHeartMuLaMp3(Buffer.from("ID3"), { maxBytes: 60 * 1024 * 1024 }), /maxBytes/);
});
