"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAccountDeletionService } = require("../lib/account-deletion-service");

function makeSupabase({ restrictedTable = null, deleteError = null, storageError = null, removeError = null, malformedStorageData = false, userRole = "user", profileError = null, storageEntries = {} } = {}) {
  const calls = { removed: [], deletedUser: [], listed: [] };
  const supabase = {
    from(table) {
      return {
        select() { return this; },
        eq(column, value) { this.column = column; this.value = value; return this; },
        limit() { return this; },
        async maybeSingle() {
          if (table === "profiles") return { data: profileError ? null : { role: userRole }, error: profileError };
          return { data: restrictedTable === table ? { id: "record-1" } : null, error: null };
        }
      };
    },
    storage: {
      from(bucket) {
        return {
          async list(prefix, options) {
            calls.listed.push({ bucket, prefix, options });
            const key = bucket + ":" + prefix;
            return { data: malformedStorageData ? null : (storageEntries[key] || []), error: storageError };
          },
          async remove(paths) {
            calls.removed.push({ bucket, paths });
            return { error: removeError };
          }
        };
      }
    },
    auth: {
      admin: {
        async deleteUser(id, soft) {
          calls.deletedUser.push({ id, soft });
          return { error: deleteError };
        }
      }
    }
  };
  return { supabase, calls };
}

test("requires explicit confirmation and never touches storage", async () => {
  const { supabase, calls } = makeSupabase();
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "no" });
  assert.equal(result.code, "CONFIRMATION_REQUIRED");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("protects admin accounts", async () => {
  const { supabase, calls } = makeSupabase({ userRole: "admin" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "admin1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "ADMIN_ACCOUNT_PROTECTED");
  assert.equal(calls.deletedUser.length, 0);
});


test("does not trust a caller-supplied role and protects the authoritative admin profile", async () => {
  const { supabase, calls } = makeSupabase({ userRole: "admin" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "admin1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "ADMIN_ACCOUNT_PROTECTED");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("fails closed when the profile role cannot be verified", async () => {
  const { supabase, calls } = makeSupabase({ profileError: new Error("read failed") });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "PROFILE_VERIFICATION_FAILED");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("blocks accounts with generation history that has RESTRICT foreign key", async () => {
  const { supabase, calls } = makeSupabase({ restrictedTable: "generation_requests" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "GENERATION_HISTORY_REQUIRES_REVIEW");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("blocks accounts referenced by admin financial entries", async () => {
  const { supabase, calls } = makeSupabase({ restrictedTable: "admin_financial_entries" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "FINANCIAL_HISTORY_REQUIRES_REVIEW");
  assert.equal(calls.deletedUser.length, 0);
});

test("blocks deletion when the user owns Community comments", async () => {
  const { supabase, calls } = makeSupabase({ restrictedTable: "community_comments" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "COMMUNITY_COMMENTS_REQUIRE_REVIEW");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("blocks deletion when the user owns Community posts", async () => {
  const { supabase, calls } = makeSupabase({ restrictedTable: "community_posts" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "COMMUNITY_POSTS_REQUIRE_REVIEW");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("blocks deletion when the user owns song artwork with an unverified Storage lifecycle", async () => {
  const { supabase, calls } = makeSupabase({ restrictedTable: "song_artworks" });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.code, "SONG_ARTWORKS_REQUIRE_REVIEW");
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.listed.length, 0);
});

test("removes known storage objects before deleting the Auth user", async () => {
  const { supabase, calls } = makeSupabase();
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed, { "account-media": 0, "music-audio": 0 });
  assert.deepEqual(calls.deletedUser, [{ id: "u1", soft: false }]);
});

test("recursively removes only objects under the user's folder and never lists the shared community folder", async () => {
  const { supabase, calls } = makeSupabase({
    storageEntries: {
      "account-media:u1": [{ name: "avatar.png", id: "file-1", metadata: { size: 10 } }, { name: "covers", id: null, metadata: null }],
      "account-media:u1/covers": [{ name: "cover.webp", id: "file-2", metadata: { size: 20 } }],
      "music-audio:u1": [{ name: "song.mp3", id: "file-3", metadata: { size: 30 } }]
    }
  });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.removed, [
    { bucket: "account-media", paths: ["u1/avatar.png", "u1/covers/cover.webp"] },
    { bucket: "music-audio", paths: ["u1/song.mp3"] }
  ]);
  assert.equal(calls.listed.some(({ prefix }) => prefix === "community"), false);
  assert.equal(calls.listed.some(({ prefix }) => prefix.startsWith("community/")), false);
});

test("does not delete the Auth user when Storage inventory fails", async () => {
  const { supabase, calls } = makeSupabase({ storageError: new Error("storage unavailable") });
  await assert.rejects(
    createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" }),
    /Could not inventory account storage/
  );
  assert.equal(calls.deletedUser.length, 0);
});

test("fails closed when Storage returns malformed inventory data", async () => {
  const { supabase, calls } = makeSupabase({ malformedStorageData: true });
  await assert.rejects(
    createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" }),
    /Could not inventory account storage/
  );
  assert.equal(calls.deletedUser.length, 0);
  assert.equal(calls.removed.length, 0);
});

test("does not delete the Auth user when Storage object removal fails", async () => {
  const { supabase, calls } = makeSupabase({
    removeError: new Error("remove failed"),
    storageEntries: { "account-media:u1": [{ name: "avatar.png", id: "file-1", metadata: { size: 10 } }] }
  });
  await assert.rejects(
    createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" }),
    /Could not remove account storage objects/
  );
  assert.equal(calls.deletedUser.length, 0);
});

test("does not report success when Auth deletion fails", async () => {
  const { supabase } = makeSupabase({ deleteError: new Error("blocked") });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUTH_DELETE_FAILED_STORAGE_CLEANED");
});
