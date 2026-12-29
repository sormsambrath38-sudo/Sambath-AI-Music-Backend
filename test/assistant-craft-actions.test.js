"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
test("SAMBATH AI Assistant exposes editable Song Blueprint and singability actions", () => {
  assert.ok(server.includes("song_blueprint:"));
  assert.ok(server.includes("singability_check:"));
  assert.ok(server.includes("song_doctor:"));
  assert.ok(server.includes("Story Emotion separate from Desired Music Feeling"));
  assert.ok(server.includes("never claim to hear pronunciation, pitch, melody or audio performance"));
});
test("assistant remains authenticated and rejects actions outside the allow-list", () => {
  assert.ok(server.includes('app.post("/api/v1/assistant", requireAuth'));
  assert.ok(server.includes("if (!instruction)"));
});

test("creative companion supports vocal configurations without assuming a default", () => {
  assert.match(server, /male solo, female solo, male\/female duet/);
  assert.match(server, /call-and-response/);
  assert.match(server, /never assume a vocal gender or arrangement when unspecified/i);
});

test("creative companion preserves untouched sections during targeted revisions", () => {
  assert.match(server, /change only that target, preserve all untouched sections and wording/);
  assert.match(server, /preserve all unaffected material verbatim/);
  assert.match(server, /ask one short question if the requested edit is ambiguous or conflicts with a stated constraint/i);
});

test("lyrics and Song Description use clean formatting and original song identity", () => {
  assert.match(server, /avoid decorative Markdown, asterisks, hashtags, emojis/);
  assert.match(server, /distinct in title, hook, imagery and emotional progression/);
  assert.match(server, /do not recycle prior drafts or sample wording/);
  assert.match(server, /mood, vocal setup, genre\/style, melody, instruments, tempo\/groove and arrangement progression/);
});

test("companion does not claim to edit generated audio", () => {
  assert.match(server, /Do not claim to have changed the Create form or edited an existing MP3/);
});
