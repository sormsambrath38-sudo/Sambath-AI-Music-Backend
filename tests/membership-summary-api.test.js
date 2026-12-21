const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261220110000_subscription_payments.sql', 'utf8');

test('membership summary endpoint is authenticated and scoped to the signed-in user', () => {
  assert.match(server, /app\.get\("\/api\/v1\/account\/membership",\s*requireAuth/);
  assert.ok(server.includes('.eq("user_id",req.user.id)'));
  assert.ok(server.includes('.select("id,status,current_period_start,current_period_end,cancel_at_period_end,canceled_at,created_at,updated_at,plan:subscription_plans'));
});

test('membership response exposes only safe plan and period fields', () => {
  assert.ok(server.includes('membership:current,history:subscriptions,server_time:'));
  assert.ok(server.includes('display_name,billing_interval,amount,currency'));
  assert.ok(!server.includes('pwt_ciphertext'));
});

test('missing membership schema is reported without inventing an active plan', () => {
  assert.ok(server.includes('MEMBERSHIP_MIGRATION_REQUIRED'));
  assert.ok(server.includes('membership:current'));
  assert.match(migration, /create table if not exists public\.user_subscriptions/i);
  assert.match(migration, /users read own subscriptions/i);
});

test('expired active memberships are not presented as active', () => {
  assert.ok(server.includes('expiredByDate=item.status==="active"'));
});
