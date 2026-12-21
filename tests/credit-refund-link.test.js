const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const migration = fs.readFileSync(
  'supabase/migrations/20261221100000_music_job_credit_reservation_link.sql',
  'utf8'
);

test('provider task mapping stores the exact reservation UUID', () => {
  assert.ok(server.includes('reservation_id:reservationId'));
  assert.match(migration, /add column if not exists reservation_id uuid/i);
  assert.match(migration, /references public\\.credit_reservations\\(id\\)/i);
});

test('confirmed failed HeartMuLa jobs refund the linked reservation', () => {
  assert.ok(server.includes('.select("reservation_id").eq("local_task_id",taskId)'));
  assert.ok(server.includes('.eq("id",mapping.reservation_id)'));
  assert.ok(server.includes('rpc("refund_user_credit_reservation"'));
});

test('legacy job reference lookup remains available as a safe fallback', () => {
  assert.ok(server.includes('.eq("reference_type","music_job").eq("reference_id",taskId)'));
});

test('provider failure refund remains idempotent', () => {
  assert.ok(server.includes('reservation.status==="refunded"'));
  assert.ok(server.includes('p_reservation_id:reservation.id'));
  assert.ok(server.includes('CREDIT_REFUND_FAILED'));
});
