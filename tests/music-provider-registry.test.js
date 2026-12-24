"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getMusicProviderReadiness } = require("../lib/music-provider-registry");

test("Suno is the first preferred provider but is not selectable without verified official access", () => {
  const ready = getMusicProviderReadiness({ SUNO_API_URL: "https://unverified.example", SUNO_API_KEY: "unused" });
  assert.deepEqual(ready.preferred_order, ["suno", "heartmula"]);
  const suno = ready.providers.find(item => item.id === "suno");
  assert.equal(suno.priority, 1);
  assert.equal(suno.selectable, false);
  assert.equal(suno.configured, false);
  assert.equal(suno.status, "awaiting_verified_official_partner_access");
});

test("HeartMuLa is second priority and remains disabled until adapter and owner-approved API access exist", () => {
  const ready = getMusicProviderReadiness({ HEARTMULA_API_KEY: "unused" });
  const heartmula = ready.providers.find(item => item.id === "heartmula");
  assert.equal(heartmula.priority, 2);
  assert.equal(heartmula.selectable, false);
  assert.equal(heartmula.status, "awaiting_owner_enabled_api_key");
});

test("ACE-Step remains disabled even when a legacy endpoint is configured", () => {
  const ready = getMusicProviderReadiness({ ACE_STEP_API_URL: "https://legacy-ace.example" });
  const ace = ready.providers.find(item => item.id === "ace_step");
  assert.equal(ace.selectable, false);
  assert.equal(ace.configured, false);
  assert.equal(ace.status, "disabled_by_product_decision");
  assert.equal(ready.generation_available, false);
  assert.equal(ready.selected_provider, null);
});

test("no generation provider is silently selected by environment defaults", () => {
  const ready = getMusicProviderReadiness({});
  assert.equal(ready.generation_available, false);
  assert.equal(ready.selected_provider, null);
  assert.ok(ready.providers.every(item => item.selectable === false));
});

test("HeartMuLa is selectable only after explicit enablement and a secret key are configured", () => { const ready=getMusicProviderReadiness({HEARTMULA_ENABLED:"true",HEARTMULA_API_KEY:"mula_configured_secret"}); assert.equal(ready.selected_provider,"heartmula"); assert.equal(ready.generation_available,true); assert.equal(ready.providers.find(x=>x.id==="heartmula").selectable,true); });
