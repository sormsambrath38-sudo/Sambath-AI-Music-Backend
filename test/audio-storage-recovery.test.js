"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const store = fs.readFileSync("lib/heartmula-supabase-store.js", "utf8");

function routeBetween(startMarker, endMarker) {
  const start = server.indexOf(startMarker);
  const end = server.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, "Expected route markers");
  return server.slice(start, end);
}

test("job status verifies the Storage object before reporting completed", () => {
  const route = routeBetween(
    'app.get("/api/v1/music/jobs/:id", requireAuth',
    '// List user\'s music jobs'
  );
  assert.match(route, /\.from\(existingAsset\.bucket_name\)[\s\S]*?\.list\(folder/);
  assert.match(route, /AUDIO_STORAGE_CHECK_FAILED/);
  assert.match(route, /if \(objectExists\)/);
  assert.match(route, /attempting provider recovery/);
});

test("HeartMuLa can restore a missing Storage object using its existing asset path", () => {
  assert.match(store, /const old=await this\.findAsset\(taskId,userId\)/);
  assert.match(store, /\.list\(folder/);
  assert.match(store, /\.upload\(path,buffer,\{contentType:"audio\/mpeg",upsert:true\}\)/);
  assert.match(store, /\.update\(\{mime_type:"audio\/mpeg",file_size:buffer\.length\}\)/);
  assert.doesNotMatch(store, /saveMp3\(taskId,userId,buffer\)\{\s*const old=await this\.findAsset\(taskId,userId\);if\(old\)return old;/);
});

test("ACE-Step recovery refreshes an existing missing asset rather than skipping it", () => {
  const start = server.indexOf("async function saveAudioToStorage");
  const end = server.indexOf("async function finalizeGenerationTelemetry", start);
  assert.ok(start >= 0 && end > start);
  const helper = server.slice(start, end);
  assert.match(helper, /existingAsset && existingAsset\.user_id !== userId/);
  assert.match(helper, /attempting ACE-Step recovery/);
  assert.match(helper, /\.update\(\{ bucket_name: bucketName, object_path: objectPath/);
});

test("audio download remains owner-scoped and does not expose raw storage errors", () => {
  const route = routeBetween(
    'app.get("/api/v1/music/jobs/:id/audio", requireAuth',
    '// Owner-managed Credit Cost Rules'
  );
  assert.match(route, /\.eq\("user_id", req\.user\.id\)/);
  assert.match(route, /code: "AUDIO_DOWNLOAD_FAILED"/);
  assert.match(route, /error: "Could not download saved audio\."/);
  assert.doesNotMatch(route, /error: error\.message/);
});
