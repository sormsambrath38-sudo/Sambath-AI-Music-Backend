"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const start = server.indexOf('app.post("/api/v1/music/generate"');
const end = server.indexOf('// Check job - owner only', start);
assert.ok(start >= 0 && end > start, "Music generation route must exist.");
const route = server.slice(start, end);

test("settled idempotency retries never submit another paid provider task", () => {
  const settledGuard = route.indexOf('if (reservation.status === "settled")');
  const providerCall = route.indexOf("heartmulaClient.submitSong");
  assert.ok(settledGuard >= 0, "Settled reservation guard must exist.");
  assert.ok(providerCall > settledGuard, "Settled retry guard must run before HeartMuLa submission.");
  assert.ok(route.slice(settledGuard, providerCall).includes("IDEMPOTENCY_JOB_NOT_SAVED"));
  assert.ok(route.slice(settledGuard, providerCall).includes("No second provider request was sent"));
});

test("only open reserved credit holds can reach a new provider submission", () => {
  const openGuard = route.indexOf('if (reservation.status !== "reserved")');
  const providerCall = route.indexOf("heartmulaClient.submitSong");
  assert.ok(openGuard >= 0 && providerCall > openGuard);
  assert.ok(route.slice(openGuard, providerCall).includes("IDEMPOTENCY_KEY_CLOSED"));
});

test("same-key retries reuse an existing provider mapping before checking settled recovery", () => {
  const mappingCheck = route.indexOf("if (existingProviderTask)");
  const settledGuard = route.indexOf('if (reservation.status === "settled")');
  assert.ok(mappingCheck >= 0 && settledGuard > mappingCheck);
  assert.ok(route.slice(mappingCheck, settledGuard).includes("reused: true"));
});
