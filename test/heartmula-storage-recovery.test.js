"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHeartMuLaSupabaseStore } = require("../lib/heartmula-supabase-store");

function storageFixture({ objectExists }) {
  const calls = [];
  const asset = {
    task_id: "task-1",
    user_id: "user-1",
    bucket_name: "music-audio",
    object_path: "user-1/7461736b2d31.mp3",
    mime_type: "audio/mpeg",
    file_size: 12
  };

  const supabase = {
    async rpc() { return { data: { ok: true }, error: null }; },
    from(table) {
      let action = "select";
      let payload = null;
      const filters = [];
      const query = {
        select() { return query; },
        update(value) { action = "update"; payload = value; return query; },
        eq(field, value) { filters.push([field, value]); return query; },
        async maybeSingle() {
          calls.push({ table, action, filters });
          return { data: table === "music_assets" ? asset : null, error: null };
        },
        async single() {
          calls.push({ table, action, payload, filters });
          return { data: { ...asset, ...payload }, error: null };
        }
      };
      return query;
    },
    storage: {
      from(bucket) {
        return {
          async list(folder, options) {
            calls.push({ storage: "list", bucket, folder, options });
            return { data: objectExists ? [{ name: "7461736b2d31.mp3" }] : [], error: null };
          },
          async upload(path, buffer, options) {
            calls.push({ storage: "upload", bucket, path, bytes: buffer.length, options });
            return { error: null };
          }
        };
      }
    }
  };
  return { supabase, calls, asset };
}

test("reuses existing HeartMuLa asset only when its private Storage object exists", async () => {
  const f = storageFixture({ objectExists: true });
  const store = createHeartMuLaSupabaseStore(f.supabase);
  const result = await store.saveMp3("task-1", "user-1", Buffer.from("ID3-audio"));
  assert.equal(result, f.asset);
  assert.equal(f.calls.some(call => call.storage === "upload"), false);
});

test("restores a missing HeartMuLa Storage object at the existing owned path", async () => {
  const f = storageFixture({ objectExists: false });
  const store = createHeartMuLaSupabaseStore(f.supabase);
  const result = await store.saveMp3("task-1", "user-1", Buffer.from("ID3-restored-audio"));
  const upload = f.calls.find(call => call.storage === "upload");
  assert.equal(upload.bucket, "music-audio");
  assert.equal(upload.path, f.asset.object_path);
  assert.equal(upload.options.upsert, true);
  assert.equal(result.file_size, Buffer.byteLength("ID3-restored-audio"));
});

test("rejects unsafe existing Storage paths before attempting an upload", async () => {
  const f = storageFixture({ objectExists: false });
  f.asset.object_path = "../other-user/audio.mp3";
  const store = createHeartMuLaSupabaseStore(f.supabase);
  await assert.rejects(
    store.saveMp3("task-1", "user-1", Buffer.from("ID3-audio")),
    error => error.code === "AUDIO_STORAGE_PATH_INVALID"
  );
  assert.equal(f.calls.some(call => call.storage === "upload"), false);
});
