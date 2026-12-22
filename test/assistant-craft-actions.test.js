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
