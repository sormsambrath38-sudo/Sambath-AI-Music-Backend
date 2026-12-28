"use strict";

const MPEG1_LAYER3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG2_LAYER3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const BASE_SAMPLE_RATES = [44100, 48000, 32000];

function skipId3v2(buffer) {
  if (buffer.length < 10 || buffer.toString("ascii", 0, 3) !== "ID3") return 0;
  const sizeBytes = buffer.subarray(6, 10);
  if ([...sizeBytes].some(byte => (byte & 0x80) !== 0)) {
    throw previewError("MP3_ID3_HEADER_INVALID", "Invalid ID3v2 size header.");
  }
  const tagSize = (sizeBytes[0] << 21) | (sizeBytes[1] << 14) | (sizeBytes[2] << 7) | sizeBytes[3];
  const footerSize = (buffer[5] & 0x10) !== 0 ? 10 : 0;
  const offset = 10 + tagSize + footerSize;
  if (offset > buffer.length) {
    throw previewError("MP3_ID3_TAG_TRUNCATED", "ID3v2 tag extends beyond the MP3 payload.");
  }
  return offset;
}

function previewError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseFrameHeader(buffer, offset) {
  if (offset + 4 > buffer.length) return null;
  const header = buffer.readUInt32BE(offset);
  if (((header & 0xffe00000) >>> 0) !== 0xffe00000) return null;

  const versionBits = (header >>> 19) & 0x3;
  const layerBits = (header >>> 17) & 0x3;
  const bitrateIndex = (header >>> 12) & 0xf;
  const sampleRateIndex = (header >>> 10) & 0x3;
  const padding = (header >>> 9) & 0x1;

  // This preview parser deliberately accepts MPEG Layer III frames only.
  if (versionBits === 1 || layerBits !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleRateIndex === 3) return null;

  const mpeg1 = versionBits === 3;
  const bitrateKbps = (mpeg1 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES)[bitrateIndex];
  const divisor = versionBits === 3 ? 1 : versionBits === 2 ? 2 : 4;
  const sampleRate = Math.floor(BASE_SAMPLE_RATES[sampleRateIndex] / divisor);
  const samplesPerFrame = mpeg1 ? 1152 : 576;
  const frameLength = Math.floor((mpeg1 ? 144 : 72) * bitrateKbps * 1000 / sampleRate) + padding;

  if (frameLength < 4 || offset + frameLength > buffer.length) return null;
  return { frameLength, sampleRate, samplesPerFrame };
}

/**
 * Return only complete MPEG Layer III frames whose cumulative playback duration
 * does not exceed maxSeconds. The original Buffer is never mutated.
 *
 * This is a byte-level preview primitive, not an entitlement check. Callers must
 * authenticate the user, verify ownership, and authorize preview access first.
 */
function createMp3Preview(buffer, options = {}) {
  const maxSeconds = options.maxSeconds === undefined ? 30 : options.maxSeconds;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw previewError("MP3_PREVIEW_INPUT_INVALID", "A non-empty MP3 Buffer is required.");
  }
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0 || maxSeconds > 300) {
    throw new TypeError("maxSeconds must be greater than 0 and no more than 300.");
  }

  const audioStart = skipId3v2(buffer);
  let offset = audioStart;
  let firstFrameOffset = -1;
  let sampleRate = null;
  let samples = 0;
  let frames = 0;

  // Skip a bounded amount of leading padding/junk, but never scan the whole file
  // looking for a coincidental sync word.
  const scanLimit = Math.min(buffer.length - 4, audioStart + 4096);
  while (offset <= scanLimit) {
    const frame = parseFrameHeader(buffer, offset);
    if (frame) {
      firstFrameOffset = offset;
      sampleRate = frame.sampleRate;
      break;
    }
    offset += 1;
  }

  if (firstFrameOffset < 0) {
    throw previewError("MP3_PREVIEW_FRAME_NOT_FOUND", "No supported MPEG Layer III frame was found.");
  }

  let endOffset = firstFrameOffset;
  let expectedSampleRate = sampleRate;
  const targetSamples = Math.floor(maxSeconds * sampleRate);

  while (offset < buffer.length) {
    const frame = parseFrameHeader(buffer, offset);
    if (!frame || frame.sampleRate !== expectedSampleRate) break;
    if (frames > 0 && samples + frame.samplesPerFrame > targetSamples) break;
    samples += frame.samplesPerFrame;
    frames += 1;
    offset += frame.frameLength;
    endOffset = offset;
    if (samples >= targetSamples) break;
  }

  if (frames === 0) {
    throw previewError("MP3_PREVIEW_FRAME_NOT_FOUND", "No complete supported MP3 frames were found.");
  }

  return {
    buffer: buffer.subarray(firstFrameOffset, endOffset),
    durationSeconds: samples / sampleRate,
    frameCount: frames,
    sampleRate,
    mimeType: "audio/mpeg"
  };
}

module.exports = { createMp3Preview };
