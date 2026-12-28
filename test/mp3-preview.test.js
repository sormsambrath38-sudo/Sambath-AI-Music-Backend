"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMp3Preview } = require("../lib/mp3-preview");

function makeMpeg1Layer3Frame({ bitrateIndex = 9, sampleRateIndex = 0, padding = 0 } = {}) {
  const bitrate = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0][bitrateIndex] * 1000;
  const sampleRate = [44100,48000,32000][sampleRateIndex];
  const length = Math.floor(144 * bitrate / sampleRate) + padding;
  const header = (0x7ff << 21) | (3 << 19) | (1 << 17) | (1 << 16) |
    (bitrateIndex << 12) | (sampleRateIndex << 10) | (padding << 9);
  const frame = Buffer.alloc(length);
  frame.writeUInt32BE(header >>> 0, 0);
  return frame;
}

function makeMpeg2Layer3Frame() {
  const bitrateIndex = 8; // 64 kbps
  const sampleRateIndex = 0; // 22.05 kHz for MPEG-2
  const bitrate = 64000;
  const sampleRate = 22050;
  const length = Math.floor(72 * bitrate / sampleRate);
  const header = (0x7ff << 21) | (2 << 19) | (1 << 17) | (1 << 16) |
    (bitrateIndex << 12) | (sampleRateIndex << 10);
  const frame = Buffer.alloc(length);
  frame.writeUInt32BE(header >>> 0, 0);
  return frame;
}

function makeId3Tag(payloadLength = 12) {
  const tag = Buffer.alloc(10 + payloadLength);
  tag.write("ID3", 0, "ascii");
  tag[3] = 4;
  tag[4] = 0;
  tag[5] = 0;
  tag[6] = (payloadLength >> 21) & 0x7f;
  tag[7] = (payloadLength >> 14) & 0x7f;
  tag[8] = (payloadLength >> 7) & 0x7f;
  tag[9] = payloadLength & 0x7f;
  return tag;
}

test("returns at most 30 seconds of complete MPEG-1 Layer III frames", () => {
  const frame = makeMpeg1Layer3Frame();
  const source = Buffer.concat(Array.from({ length: 1500 }, () => frame));
  const preview = createMp3Preview(source);
  assert.ok(preview.durationSeconds <= 30);
  assert.ok(preview.durationSeconds > 29.9);
  assert.equal(preview.frameCount, 1148);
  assert.equal(preview.buffer.length, frame.length * preview.frameCount);
  assert.equal(source.length, frame.length * 1500);
});

test("skips ID3v2 metadata and returns audio frames only", () => {
  const tag = makeId3Tag(20);
  const frame = makeMpeg1Layer3Frame();
  const preview = createMp3Preview(Buffer.concat([tag, ...Array.from({ length: 100 }, () => frame)]), { maxSeconds: 2 });
  assert.equal(preview.buffer[0], frame[0]);
  assert.equal(preview.durationSeconds, (Math.floor(2 * 44100 / 1152) * 1152) / 44100);
});

test("supports MPEG-2 Layer III sample rate and frame duration", () => {
  const frame = makeMpeg2Layer3Frame();
  const preview = createMp3Preview(Buffer.concat(Array.from({ length: 2000 }, () => frame)), { maxSeconds: 5 });
  assert.ok(preview.durationSeconds <= 5);
  assert.ok(preview.durationSeconds > 4.9);
  assert.equal(preview.sampleRate, 22050);
});

test("uses frame timing for variable bitrate streams", () => {
  const frames = [];
  for (let index = 0; index < 1500; index += 1) {
    frames.push(makeMpeg1Layer3Frame({ bitrateIndex: index % 2 ? 9 : 10 }));
  }
  const preview = createMp3Preview(Buffer.concat(frames));
  assert.ok(preview.durationSeconds <= 30);
  assert.ok(preview.durationSeconds > 29.9);
});

test("returns a shorter preview for a short song", () => {
  const frame = makeMpeg1Layer3Frame();
  const preview = createMp3Preview(Buffer.concat(Array.from({ length: 20 }, () => frame)));
  assert.equal(preview.frameCount, 20);
  assert.ok(preview.durationSeconds < 1);
});

test("rejects invalid input and malformed ID3 tags", () => {
  assert.throws(() => createMp3Preview(null), error => error.code === "MP3_PREVIEW_INPUT_INVALID");
  assert.throws(() => createMp3Preview(Buffer.from("not an mp3")), error => error.code === "MP3_PREVIEW_FRAME_NOT_FOUND");
  const invalidTag = makeId3Tag(8);
  invalidTag[6] = 0x80;
  assert.throws(() => createMp3Preview(Buffer.concat([invalidTag, makeMpeg1Layer3Frame()])), error => error.code === "MP3_ID3_HEADER_INVALID");
  assert.throws(() => createMp3Preview(makeMpeg1Layer3Frame(), { maxSeconds: 0 }), /maxSeconds/);
});
