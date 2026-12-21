"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const sql = fs.readFileSync(
  "supabase/migrations/20261221090000_atomic_credit_wallet_reservations.sql",
  "utf8"
);

function functionBody(name) {
  const marker = "create or replace function public." + name + "(";
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, "Missing SQL function: " + name);
  const next = sql.indexOf("create or replace function public.", start + marker.length);
  return sql.slice(start, next < 0 ? sql.length : next);
}

const reserve = functionBody("reserve_user_credits");
assert.match(reserve, /pg_advisory_xact_lock/, "Reservation retries must serialize by user and idempotency key.");
assert.match(reserve, /unique \(user_id, idempotency_key\)/i.test(sql) ? /v_existing/ : /NEVER_MATCH/, "Reservation must return an existing idempotent record.");
assert.match(reserve, /for update/i, "Wallet reservation must lock the wallet row.");
assert.ok(reserve.replace(/\s+/g, " ").includes("v_plan_available := v_wallet.plan_balance - v_wallet.reserved_plan_balance"), "Available plan credits must exclude existing holds.");
assert.ok(reserve.replace(/\s+/g, " ").includes("v_purchased_available := v_wallet.purchased_balance - v_wallet.reserved_purchased_balance"), "Available purchased credits must exclude existing holds.");
assert.match(reserve, /least\(v_plan_available,v_cost\)/i, "Plan credits must be reserved before purchased credits.");

const settle = functionBody("settle_user_credit_reservation");
assert.match(settle, /v_res\.status\s*=\s*'settled'[\s\S]*?reused/i, "Settlement retries must be idempotent.");
assert.match(settle, /v_res\.status\s*<>\s*'reserved'/i, "Only reserved holds may be settled.");
assert.match(settle, /plan_balance\s*=\s*plan_balance\s*-\s*v_res\.plan_credits/i, "Settlement must debit plan credits.");
assert.match(settle, /purchased_balance\s*=\s*purchased_balance\s*-\s*v_res\.purchased_credits/i, "Settlement must debit purchased credits.");
assert.match(settle, /v_res\.idempotency_key\s*\|\|\s*':settle'/i, "Settlement ledger entry must have a deterministic idempotency key.");

const release = functionBody("release_user_credit_reservation");
assert.match(release, /v_res\.status\s*<>\s*'reserved'/i, "Only open reservations may be released.");
assert.match(release, /reserved_plan_balance\s*=\s*reserved_plan_balance\s*-\s*v_res\.plan_credits/i, "Release must return reserved plan credits.");
assert.match(release, /reserved_purchased_balance\s*=\s*reserved_purchased_balance\s*-\s*v_res\.purchased_credits/i, "Release must return reserved purchased credits.");

const refund = functionBody("refund_user_credit_reservation");
assert.match(refund, /v_res\.status='refunded'[\s\S]*?reused/i, "Refund retries must be idempotent.");
assert.match(refund, /v_res\.status<>'settled'/i, "Only settled reservations may be refunded.");
assert.match(refund, /plan_balance=plan_balance\+v_res\.plan_credits/i, "Refund must restore plan credits.");
assert.match(refund, /purchased_balance=purchased_balance\+v_res\.purchased_credits/i, "Refund must restore purchased credits.");
assert.match(refund, /v_res\.idempotency_key\s*\|\|\s*':refund'/i, "Refund ledger entry must have a deterministic idempotency key.");

console.log("Credit wallet SQL safety contract passed: atomic reserve, idempotent settle/release/refund, and ledger keys.");
