"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { canonicalGenerationInput } = require("../lib/heartmula-generation");
const { getMusicProviderReadiness } = require("../lib/music-provider-registry");
const { calculateTokenCost, calculatePilotBudget } = require("../lib/automatic-accounting");

const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const assistantRouteStart = server.indexOf('app.post("/api/v1/assistant"');
const assistantRouteEnd = server.indexOf('app.get("/api/v1/admin/finance/assistant-usage"', assistantRouteStart);
assert.ok(assistantRouteStart >= 0 && assistantRouteEnd > assistantRouteStart);
const assistantRoute = server.slice(assistantRouteStart, assistantRouteEnd);

test("HeartMuLa canonical input rejects instrumental-only requests before provider submission", () => {
  assert.throws(
    () => canonicalGenerationInput({
      title: "Test song", lyrics: "Test lyrics", vocal: "male",
      mood: "sad", music_style: "Khmer pop", tempo: 70,
      instrumental: true, rights_confirmed: true
    }),
    error => error.code === "HEARTMULA_VOCAL_ONLY"
  );
});

test("HeartMuLa canonical input requires rights confirmation and valid vocal lyrics", () => {
  const base = {
    title: "Test song", lyrics: "Test lyrics", vocal: "male",
    mood: "sad", music_style: "Khmer pop", tempo: 70,
    instrumental: false, rights_confirmed: true
  };
  assert.throws(() => canonicalGenerationInput({ ...base, rights_confirmed: false }),
    error => error.code === "RIGHTS_CONFIRMATION_REQUIRED");
  assert.equal(canonicalGenerationInput(base).instrumental, false);
});

test("Provider registry does not claim Suno is ready without verified official access", () => {
  const readiness = getMusicProviderReadiness({
    HEARTMULA_ENABLED: "false",
    HEARTMULA_API_KEY: ""
  });
  assert.equal(readiness.generation_available, false);
  assert.equal(readiness.selected_provider, null);
  assert.equal(readiness.providers.find(x => x.id === "suno").selectable, false);
});

test("Assistant budget accounting computes exact token usage and remaining pilot budget", () => {
  const usage = calculateTokenCost({
    inputTokens: 100000, outputTokens: 20000,
    inputUsdPerMillion: 2, outputUsdPerMillion: 8
  });
  assert.equal(usage.total_cost_usd, 0.36);
  const budget = calculatePilotBudget({ limitUsd: 5, settledUsd: 1.25, reservedUsd: 0.5 });
  assert.equal(budget.remaining_usd, 3.25);
  assert.equal(budget.allowed_to_reserve, true);
});

test("Assistant releases budget only for definitive provider 4xx rejection; ambiguous 5xx remains reserved", () => {
  assert.match(assistantRoute, /response\.status >= 400 && response\.status < 500/);
  assert.match(assistantRoute, /await releaseAssistantBudget\(supabase, reservation\)/);
  assert.match(assistantRoute, /usage_pending: !reservationSettled/);
  assert.match(assistantRoute, /Request outcome unknown; budget reservation retained for reconciliation/);
});

test("Music generation route does not expose raw provider or database error messages", () => {
  const start = server.indexOf('app.post("/api/v1/music/generate"');
  const end = server.indexOf('app.get("/api/v1/music/jobs/:id"', start);
  assert.ok(start >= 0 && end > start);
  const route = server.slice(start, end);
  assert.match(route, /const publicMessage = safeClientMessage/);
  assert.match(route, /"We could not start your song\. Please try again later\."/);
  assert.doesNotMatch(route, /error:\s*error\.message/);
});
