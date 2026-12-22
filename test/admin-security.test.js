"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { summarizeAdminSecurityEvents, buildAdminSecurityWarnings, buildAdminSystemChecks } = require("../lib/admin-security");

test("summarizes granted and denied Admin events without exposing event details", () => {
  assert.deepEqual(summarizeAdminSecurityEvents([
    { event_type: "admin_access_granted", ip_address: "10.0.0.1" },
    { event_type: "admin_access_denied", ip_address: "10.0.0.1" },
    { event_type: "admin_access_denied", ip_address: "10.0.0.2" },
    { event_type: "other", ip_address: "10.0.0.3" }
  ]), {
    total_events: 4,
    denied_attempts: 2,
    granted_admin_requests: 1,
    unique_denied_ips: 2
  });
});

test("rejects non-array audit events", () => {
  assert.throws(() => summarizeAdminSecurityEvents({}), /events must be an array/);
});

test("creates warnings only after meaningful denied access thresholds", () => {
  const quiet = Array.from({ length: 4 }, () => ({ event_type: "admin_access_denied", ip_address: "10.0.0.1" }));
  assert.deepEqual(buildAdminSecurityWarnings(quiet), []);
  const suspicious = [
    ...quiet,
    { event_type: "admin_access_denied", ip_address: "10.0.0.2" },
    { event_type: "admin_access_denied", ip_address: "10.0.0.3" },
    { event_type: "admin_access_denied", ip_address: "10.0.0.4" }
  ];
  assert.equal(buildAdminSecurityWarnings(suspicious).length, 2);
});

test("marks optional AI assistants as informational when not configured", () => {
  const checks = buildAdminSystemChecks({
    supabaseConfigured: true,
    musicProviderConfigured: true,
    heartmulaConfigured: false,
    userAiConfigured: false,
    adminAiConfigured: false,
    auditTableReady: true
  });
  assert.equal(checks.length, 6);
  assert.equal(checks.find((x) => x.label === "HeartMuLa API provider").severity, "warning");
  assert.equal(checks.find((x) => x.label === "User AI Assistant").severity, "info");
  assert.equal(checks.find((x) => x.label === "Admin AI Finance Assistant").severity, "info");
  assert.equal(checks.find((x) => x.label === "Supabase backend configuration").ok, true);
});

test("flags missing critical and operational services without revealing secrets", () => {
  const checks = buildAdminSystemChecks({});
  assert.equal(checks.find((x) => x.label === "Supabase backend configuration").severity, "critical");
  assert.equal(checks.find((x) => x.label === "Music generation provider").severity, "warning");
  assert.equal(checks.find((x) => x.label === "HeartMuLa API provider").severity, "warning");
  assert.equal(checks.every((x) => !("api_key" in x) && !("url" in x)), true);
});

test("reports HeartMuLa readiness without exposing its API key", () => {
  const missing = buildAdminSystemChecks({ supabaseConfigured: true });
  assert.equal(missing.find((x) => x.label === "HeartMuLa API configuration").severity, "warning");
  const ready = buildAdminSystemChecks({ supabaseConfigured: true, heartmulaConfigured: true });
  assert.equal(ready.find((x) => x.label === "HeartMuLa API configuration").ok, true);
  assert.equal(ready.every((x) => !("api_key" in x) && !("url" in x)), true);
});
