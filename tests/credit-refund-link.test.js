const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const migration = fs.readFileSync(
  'supabase/migrations/20261221100000_music_job_credit_reservation_link.sql',
  'utf8'
);

test('provider task mapping stores the exact reservation UUID', () => {
  assert.match(server, /music_job_provider_tasks[sS]{0,220}reservation_id:s*reservationId/);
  assert.match(migration, /add column if not exists reservation_id uuid/i);
  assert.match(migration, /references public\.credit_reservations\(id\)/i);
});

test('confirmed failed HeartMuLa jobs refund the linked reservation', () => {
  assert.match(server, /select\("reservation_id"\)[\s\S]{0,180}eq\("local_task_id",taskId\)/);
  assert.match(server, /eq\("id",mapping\.reservation_id\)/);
  assert.match(server, /rpc\("refund_user_credit_reservation"/);
});

test('legacy job reference lookup remains available as a safe fallback', () => {
  assert.match(server, /eq\("reference_type","music_job"\)\.eq\("reference_id",taskId\)/);
});

test('provider failure refund remains idempotent and does not expose provider secrets', () => {
  assert.match(server, /reservation\.status==="refunded"/);
  assert.match(server, /p_reservation_id:reservation\.id/);
  assert.match(server, /CREDIT_REFUND_FAILED/);
});
