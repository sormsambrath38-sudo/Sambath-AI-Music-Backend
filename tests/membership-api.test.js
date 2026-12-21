const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261220110000_subscription_payments.sql', 'utf8');

test('membership summary endpoint is authenticated and scoped to the signed-in user', () => {
  assert.match(server, /app\\.get\\("\\/api\\/v1\\/account\\/membership",\\s*requireAuth/);
  assert.ok(server.includes('.eq("user_id",req.user.id)'));
  assert.ok(server.includes('plan:subscription_plans(code,display_name,billing_interval,amount,currency'));
});

test('membership plans endpoint is authenticated and returns only active catalog entries', () => {
  assert.match(server, /app\\.get\\("\\/api\\/v1\\/membership\\/plans",\\s*requireAuth/);
  assert.ok(server.includes('.eq("is_active",true)'));
});

test('membership API does not expose payment credentials or activate payments', () => {
  const start = server.indexOf('app.get("/api/v1/account/membership"');
  const end = server.indexOf('// Admin Dashboard Overview API', start);
  const routes = server.slice(start, end);
  assert.ok(!routes.includes('pwt_ciphertext'));
  assert.ok(!routes.includes('.insert('));
  assert.ok(!routes.includes('.update('));
  assert.ok(routes.includes('MEMBERSHIP_MIGRATION_REQUIRED'));
});

test('subscription tables are protected by RLS and own-user read policies', () => {
  assert.match(migration, /alter table public\\.user_subscriptions enable row level security/i);
  assert.match(migration, /users read own subscriptions/i);
  assert.match(migration, /auth\\.uid\\(\\) = user_id/i);
});
