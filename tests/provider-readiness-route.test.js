"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const start = server.indexOf('app.post("/api/v1/music/generate"');
const end = server.indexOf("// Check job - owner only", start);
assert.ok(start >= 0 && end > start, "Music generation route must exist.");
const route = server.slice(start, end);

test("generation route fails closed before any legacy ACE-Step request", () => {
  const readinessGuard = route.indexOf("getMusicProviderReadiness(process.env)");
  const notReadyResponse = route.indexOf('code: "MUSIC_PROVIDER_NOT_READY"');
  const lifecycleCall = route.indexOf("startHeartMuLaGeneration");
  assert.ok(readinessGuard >= 0, "Provider readiness must be checked.");
  assert.ok(notReadyResponse > readinessGuard, "Unavailable provider must return a clear error.");
  assert.ok(lifecycleCall > notReadyResponse, "Approved lifecycle must run after readiness checks.");
  assert.ok(!route.includes('aceRequest("/release_task"'), "Legacy ACE-Step generation must not be called.");
});

test("health endpoint exposes provider readiness without selecting an unapproved provider", () => {
  assert.ok(server.includes("music_provider_readiness: getMusicProviderReadiness(process.env)"));
});
