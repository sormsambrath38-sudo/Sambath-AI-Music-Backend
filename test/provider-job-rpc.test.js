"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const sql = fs.readFileSync("supabase/migrations/20261222160000_provider_aware_music_job_rpc.sql", "utf8");

test("provider job creation is one transaction across job, metadata, version, and provider mapping", () => {
  for (const table of ["music_jobs", "song_metadata", "song_metadata_versions", "music_job_provider_tasks", "credit_reservations"]) {
    assert.ok(sql.includes("public." + table), "Migration must reference " + table);
  }
  assert.match(sql, /create or replace function public\.create_music_job_with_provider_metadata/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /v_reservation\.status not in \('reserved','settled'\)/i);
});

test("provider RPC cannot be executed by browser roles", () => {
  assert.match(sql, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/i);
  assert.doesNotMatch(sql, /security definer/i);
});

test("provider job RPC validates reservation fingerprint and provider identifiers", () => {
  assert.match(sql, /reference_id = p_request_fingerprint/i);
  assert.match(sql, /idempotency_key = p_idempotency_key/i);
  assert.match(sql, /v_provider_task\.provider_task_id is distinct from p_provider_task_id/i);
  assert.match(sql, /p_provider is null or p_provider not in/i);
});
