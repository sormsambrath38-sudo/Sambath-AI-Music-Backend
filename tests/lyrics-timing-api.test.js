const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261222120000_song_lyric_timings_api.sql", "utf8");

test("lyric timing read and write routes require authentication", () => {
  assert.ok(server.includes('app.get("/api/v1/music/jobs/:id/lyrics-timing", requireAuth'));
  assert.ok(server.includes('app.put("/api/v1/music/jobs/:id/lyrics-timing", requireAuth'));
});

test("lyric timing endpoints verify ownership before accessing records", () => {
  const start = server.indexOf('app.get("/api/v1/music/jobs/:id/lyrics-timing"');
  const end = server.indexOf("// END FULL PLAYER LYRIC TIMING API", start);
  const routes = server.slice(start, end);
  assert.ok(routes.includes('.eq("user_id", req.user.id)'));
  assert.ok(routes.includes('return res.status(404).json({ ok: false, error: "Song not found." })'));
});

test("timing writes validate complete ordered lyric lines and store a lyrics hash", () => {
  assert.ok(server.includes("input.length !== lyricLines.length"));
  assert.ok(server.includes("item.line_index !== index"));
  assert.ok(server.includes("item.start_seconds > 7200"));
  assert.ok(server.includes("hashSongLyrics(metadata.lyrics)"));
  assert.ok(server.includes('.upsert(payload, { onConflict: "task_id,user_id" })'));
});

test("lyric timing storage remains service-role only and tracks lyric edits", () => {
  assert.ok(migration.includes("add column if not exists lyrics_hash text"));
  assert.ok(migration.includes("alter table public.song_lyric_timings enable row level security"));
  assert.ok(migration.includes("revoke all on table public.song_lyric_timings from anon, authenticated"));
  assert.ok(migration.includes("grant all on table public.song_lyric_timings to service_role"));
});
