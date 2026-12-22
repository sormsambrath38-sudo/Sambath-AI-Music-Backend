"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const walletStart = server.indexOf('app.get("/api/v1/account/credits"');
const ledgerStart = server.indexOf('app.get("/api/v1/account/credits/ledger"');
const communityStart = server.indexOf("// Community Feed APIs", ledgerStart);
assert.ok(walletStart >= 0 && ledgerStart > walletStart && communityStart > ledgerStart);

test("wallet response keeps legacy profile credits separate from new wallet balances", () => {
  const walletRoute = server.slice(walletStart, ledgerStart);
  assert.match(walletRoute, /legacy_credits:\s*Number\.isSafeInteger\(Number\(req\.user\.credits\)\)/);
  assert.match(walletRoute, /legacy_credits_migrated:\s*false/);
  assert.match(walletRoute, /wallets,\s*costs:\s*costs \|\| \[\]/);
});

test("credit ledger history is authenticated, owner-scoped and bounded", () => {
  const route = server.slice(ledgerStart, communityStart);
  assert.match(route, /requireAuth/);
  assert.match(route, /\.eq\("user_id", req\.user\.id\)/);
  assert.match(route, /rawLimit < 1 \|\| rawLimit > 50/);
  assert.match(route, /\.limit\(rawLimit\)/);
  assert.match(route, /plan_delta,purchased_delta,note,created_at/);
});
