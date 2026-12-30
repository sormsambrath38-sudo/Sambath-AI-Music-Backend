"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrationPath = path.join(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "202612290001_monthly_plan_credit_grants.sql"
);
const sql = fs.readFileSync(migrationPath, "utf8").toLowerCase();

test("monthly grant migration creates source grant lots and reservation allocations", () => {
  assert.match(sql, /create table if not exists public\.plan_credit_grants/);
  assert.match(sql, /create table if not exists public\.credit_reservation_allocations/);
  assert.match(sql, /unique \(subscription_id, cycle_number, credit_type\)/);
  assert.match(sql, /unique \(reservation_id, grant_id\)/);
});

test("grant constraints prevent invalid balances and expiry windows", () => {
  assert.match(sql, /remaining_credits >= 0 and remaining_credits <= granted_credits/);
  assert.match(sql, /reserved_credits >= 0 and reserved_credits <= remaining_credits/);
  assert.match(sql, /check \(expires_at > granted_at\)/);
  assert.match(sql, /check \(credits > 0\)/);
});

test("grant tables enable RLS and do not grant direct access to client roles", () => {
  assert.match(sql, /alter table public\.plan_credit_grants enable row level security/);
  assert.match(sql, /alter table public\.credit_reservation_allocations enable row level security/);
  assert.match(sql, /revoke all on table public\.plan_credit_grants from public, anon, authenticated/);
  assert.match(sql, /revoke all on table public\.credit_reservation_allocations from public, anon, authenticated/);
  assert.doesNotMatch(sql, /grant [^;]+ to anon\b/);
  assert.doesNotMatch(sql, /grant [^;]+ to authenticated\b/);
});

test("schema-only migration does not rewrite wallet balances or replace RPCs", () => {
  assert.doesNotMatch(sql, /update public\.user_credit_wallets/);
  assert.doesNotMatch(sql, /create or replace function/);
  assert.doesNotMatch(sql, /drop function/);
});
