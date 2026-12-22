const test = require("node:test");
const assert = require("node:assert/strict");
const { getMusicProviderReadiness } = require("../lib/music-provider-registry");

test("ACE-Step readiness depends on backend URL configuration", () => {
  const ready = getMusicProviderReadiness({ ACE_STEP_API_URL: "https://ace.example" });
  const ace = ready.providers.find(item => item.id === "ace_step");
  assert.equal(ace.configured, true);
  assert.equal(ace.selectable, true);
});

test("Suno is not marked integrated without verified official partner contract", () => {
  const ready = getMusicProviderReadiness({ SUNO_API_URL: "https://third-party.example", SUNO_API_KEY: "unused", ACE_STEP_API_URL: "https://ace.example" });
  const suno = ready.providers.find(item => item.id === "suno");
  assert.equal(suno.configured, false);
  assert.equal(suno.selectable, false);
  assert.equal(suno.status, "awaiting_verified_official_partner_contract");
});

test("HeartMuLa remains planned until its adapter is implemented", () => {
  const ready = getMusicProviderReadiness({});
  const heartmula = ready.providers.find(item => item.id === "heartmula");
  assert.equal(heartmula.selectable, false);
  assert.equal(heartmula.status, "adapter_not_implemented");
});
