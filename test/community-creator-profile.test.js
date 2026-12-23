"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const helperStart = server.indexOf("function publicCommunityCreator(");
const helperEnd = server.indexOf("\n}\n", helperStart) + 3;
const helper = server.slice(helperStart, helperEnd);
const routeStart = server.indexOf('app.get("/api/v1/community/creators/:creatorId"');
const routeEnd = server.indexOf('\n});', routeStart) + 4;
const route = server.slice(routeStart, routeEnd);

test("Creator public serializer exposes only the approved public allowlist", () => {
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "public Creator serializer must exist");
  for (const field of ["id:", "display_name:", "bio:", "avatar_url:"]) {
    assert.ok(helper.includes(field), "missing public field " + field);
  }
  for (const privateField of ["email:", "credits:", "role:", "birthday:", "cover_url:"]) {
    assert.ok(!helper.includes(privateField), "private field leaked into serializer: " + privateField);
  }
});

test("Creator public metadata is bounded and avatar URLs require HTTPS", () => {
  assert.match(helper, /slice\(0, 60\)/, "display name must be length-limited");
  assert.match(helper, /slice\(0, 180\)/, "bio must be length-limited");
  assert.match(helper, /parsed\.protocol === "https:"/, "avatar URL must use HTTPS");
  assert.match(helper, /SAMBATH AI MUSIC MEMBER/, "empty display name must have a safe fallback");
});

test("Creator Profile endpoint requires authentication and validates Creator UUID", () => {
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "Creator Profile route must exist");
  assert.match(route, /requireAuth/);
  assert.match(route, /Invalid Creator ID/);
  assert.match(route, /return res\.status\(400\)/);
});

test("Creator Profile hides accounts blocked in either direction", () => {
  assert.match(route, /\.eq\("blocker_id", req\.user\.id\)/);
  assert.match(route, /\.eq\("blocker_id", creatorId\)\.eq\("blocked_user_id", req\.user\.id\)/);
  assert.match(route, /Creator not found/);
});

test("Creator Profile returns only non-deleted public posts with a fixed limit", () => {
  assert.match(route, /\.eq\("user_id", creatorId\)\.eq\("visibility", "public"\)/);
  assert.match(route, /\.is\("deleted_at", null\)/);
  assert.match(route, /\.limit\(30\)/);
  assert.match(route, /createSignedUrl\(post\.media_path, 3600\)/);
  assert.match(route, /const \{ media_bucket, media_path, \.\.\.publicPost \} = post/);
});
