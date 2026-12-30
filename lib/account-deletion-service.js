"use strict";

/**
 * Account deletion orchestration.
 *
 * This module is intentionally not mounted to an HTTP route yet. It is a
 * reviewed building block; production activation requires a separately
 * approved route/UI rollout and verification of every Storage ownership path.
 */
function createAccountDeletionService({ supabase, storageBuckets = ["account-media", "music-audio"] } = {}) {
  if (!supabase?.from || !supabase?.storage?.from || !supabase?.auth?.admin?.deleteUser) {
    throw new TypeError("A Supabase service-role client is required.");
  }

  async function hasRestrictedReference(table, column, userId) {
    const { data, error } = await supabase.from(table).select("id").eq(column, userId).limit(1).maybeSingle();
    if (error) throw new Error("Could not verify account deletion dependencies.");
    return Boolean(data);
  }

  async function hasUserOwnedRows(table, userId) {
    const { data, error } = await supabase.from(table).select("id").eq("user_id", userId).limit(1).maybeSingle();
    if (error) throw new Error("Could not verify account-owned content.");
    return Boolean(data);
  }

  async function listAllObjects(bucket, userId) {
    const client = supabase.storage.from(bucket);
    const paths = [];
    const pageSize = 100;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.list(userId, { limit: pageSize, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error("Could not inventory account storage.");
      if (!Array.isArray(data)) throw new Error("Could not inventory account storage.");
      const entries = data;
      for (const entry of entries) {
        const name = String(entry?.name || "");
        if (!name || name === ".") continue;
        // Storage list may return folders. Recurse only through folder entries.
        if (entry.id == null && !entry.metadata) {
          const nested = await listFolder(bucket, userId, name);
          paths.push(...nested);
        } else {
          paths.push(userId + "/" + name);
        }
      }
      if (entries.length < pageSize) break;
    }
    return paths;
  }

  async function listFolder(bucket, prefix, folder) {
    const client = supabase.storage.from(bucket);
    const paths = [];
    const folderPath = prefix + "/" + folder;
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await client.list(folderPath, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error("Could not inventory nested account storage.");
      if (!Array.isArray(data)) throw new Error("Could not inventory nested account storage.");
      const entries = data;
      for (const entry of entries) {
        const name = String(entry?.name || "");
        if (!name || name === ".") continue;
        if (entry.id == null && !entry.metadata) paths.push(...await listFolder(bucket, folderPath, name));
        else paths.push(folderPath + "/" + name);
      }
      if (entries.length < 100) break;
    }
    return paths;
  }

  async function removeUserObjects(bucket, userId) {
    const client = supabase.storage.from(bucket);
    const paths = await listAllObjects(bucket, userId);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await client.remove(paths.slice(i, i + 100));
      if (error) throw new Error("Could not remove account storage objects.");
    }
    return paths.length;
  }

  return Object.freeze({
    async deleteAccount({ userId, confirmation } = {}) {
      if (!userId || typeof userId !== "string") throw new TypeError("Authenticated user ID is required.");
      if (confirmation !== "DELETE MY ACCOUNT") {
        return { ok: false, code: "CONFIRMATION_REQUIRED" };
      }

      // Never trust a role supplied by a caller. Read the authoritative role using
      // the service client, after the route has authenticated the bearer token.
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .maybeSingle();
      if (profileError || !profile) {
        return { ok: false, code: "PROFILE_VERIFICATION_FAILED" };
      }
      if (String(profile.role || "").toLowerCase() === "admin") {
        return { ok: false, code: "ADMIN_ACCOUNT_PROTECTED" };
      }

      // Preserve financial/audit records and avoid silently bypassing RESTRICT FKs.
      if (await hasRestrictedReference("generation_requests", "user_id", userId)) {
        return { ok: false, code: "GENERATION_HISTORY_REQUIRES_REVIEW" };
      }
      if (await hasRestrictedReference("admin_financial_entries", "created_by", userId)) {
        return { ok: false, code: "FINANCIAL_HISTORY_REQUIRES_REVIEW" };
      }

      // Preserve community discussions until parent/child comment retention and
      // post-media cleanup have an explicitly reviewed lifecycle.
      if (await hasUserOwnedRows("community_comments", userId)) {
        return { ok: false, code: "COMMUNITY_COMMENTS_REQUIRE_REVIEW" };
      }
      if (await hasUserOwnedRows("community_posts", userId)) {
        return { ok: false, code: "COMMUNITY_POSTS_REQUIRE_REVIEW" };
      }

      // Artwork rows may point to a separate, not-yet-verified Storage bucket.
      if (await hasUserOwnedRows("song_artworks", userId)) {
        return { ok: false, code: "SONG_ARTWORKS_REQUIRE_REVIEW" };
      }

      const removed = {};
      for (const bucket of storageBuckets) {
        removed[bucket] = await removeUserObjects(bucket, userId);
      }

      const { error } = await supabase.auth.admin.deleteUser(userId, false);
      if (error) {
        // Storage may already have been cleared. Do not claim deletion succeeded.
        return { ok: false, code: "AUTH_DELETE_FAILED_STORAGE_CLEANED", removed };
      }
      return { ok: true, removed };
    }
  });
}

module.exports = { createAccountDeletionService };
