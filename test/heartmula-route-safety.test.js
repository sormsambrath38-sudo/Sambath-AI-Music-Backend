"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const start = server.indexOf('app.post("/api/v1/music/generate"');
const end = server.indexOf('// Check job - owner only', start);
assert.ok(start >= 0 && end > start);
const route = server.slice(start, end);

test("HeartMuLa generation API maps internal failures to safe public messages", () => {
  assert.match(route, /const publicMessage =/);
  assert.match(route, /"We could not start your song\. Please try again later\."/);
  assert.doesNotMatch(route, /error:\s*error\.message/);
});

test("HeartMuLa job polling verifies Storage before reporting an existing asset complete", () => {
  assert.match(server, /existingAsset && await storageObjectExists\(existingAsset\.bucket_name, existingAsset\.object_path\)/);
  assert.match(server, /Audio metadata exists but Storage object is missing; checking provider recovery/);
});
