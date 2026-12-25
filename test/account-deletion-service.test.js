"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAccountDeletionService } = require("../lib/account-deletion-service");

function makeSupabase({ restrictedTable = null, deleteError = null, storageError = null, userRole = "user", profileError = null } = {}) {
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
          async list(prefix) {
            calls.listed.push({ bucket, prefix });
            return { data: [], error: null };
          },
          async remove(paths) {
            calls.removed.push({ bucket, paths });
            return { error: storageError };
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
  const { supabase, calls } = makeSupabase();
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

test("removes known storage objects before deleting the Auth user", async () => {
  const { supabase, calls } = makeSupabase();
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed, { "account-media": 0, "music-audio": 0 });
  assert.deepEqual(calls.deletedUser, [{ id: "u1", soft: false }]);
});

test("does not report success when Auth deletion fails", async () => {
  const { supabase } = makeSupabase({ deleteError: new Error("blocked") });
  const result = await createAccountDeletionService({ supabase }).deleteAccount({ userId: "u1", confirmation: "DELETE MY ACCOUNT" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AUTH_DELETE_FAILED_STORAGE_CLEANED");
});
