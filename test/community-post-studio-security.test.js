"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const route = (start, end) => {
  const from = server.indexOf(start);
  const to = server.indexOf(end, from);
  assert.ok(from >= 0 && to > from, "expected route markers must exist");
  return server.slice(from, to);
};

const feedRoute = route(
  'app.get("/api/v1/community/posts", requireAuth',
  'app.post("/api/v1/community/posts", requireAuth'
);
const createRoute = route(
  'app.post("/api/v1/community/posts", requireAuth',
  'app.put("/api/v1/community/posts/:postId/like", requireAuth'
);
const editRoute = route(
  'app.patch("/api/v1/community/posts/:postId", requireAuth',
  'app.delete("/api/v1/community/posts/:postId", requireAuth'
);
const deleteRoute = route(
  'app.delete("/api/v1/community/posts/:postId", requireAuth',
  'app.post("/api/v1/community/reports", requireAuth'
);

test("Community Feed requires authentication and scopes results to public posts plus the current user's posts", () => {
  assert.match(feedRoute, /requireAuth/);
  assert.match(feedRoute, /\.is\("deleted_at", null\)/);
  assert.match(feedRoute, /visibility\.eq\.public,user_id\.eq\." \+ req\.user\.id/);
  assert.match(feedRoute, /\.eq\("blocker_id", req\.user\.id\)/);
  assert.match(feedRoute, /!blocked\.has\(x\.user_id\)/);
});

test("New Community Posts accept only the explicit private visibility value; all other values default to public", () => {
  assert.match(createRoute, /const visibility = req\.body\?\.visibility === "private" \? "private" : "public"/);
  assert.match(createRoute, /user_id: req\.user\.id/);
  assert.match(createRoute, /visibility,/);
  assert.match(createRoute, /body\.length > 5000/);
});

test("Editing a Community Post validates text and updates only the authenticated owner's active post", () => {
  assert.match(editRoute, /requireAuth/);
  assert.match(editRoute, /body\.length > 5000/);
  assert.match(editRoute, /\.eq\("id", req\.params\.postId\)\.eq\("user_id", req\.user\.id\)\.is\("deleted_at", null\)/);
  assert.match(editRoute, /\.update\(\{ body, edited_at:/);
  assert.match(editRoute, /if \(!data\) return res\.status\(404\)/);
});

test("Deleting a Community Post is owner-only and soft-deletes before best-effort media cleanup", () => {
  assert.match(deleteRoute, /requireAuth/);
  assert.match(deleteRoute, /\.eq\("id", req\.params\.postId\)[\s\S]*?\.eq\("user_id", req\.user\.id\)\.is\("deleted_at", null\)/);
  assert.match(deleteRoute, /\.update\(\{ deleted_at: new Date\(\)\.toISOString\(\)/);
  assert.match(deleteRoute, /\.eq\("id", existing\.id\)\.eq\("user_id", req\.user\.id\)/);
  assert.match(deleteRoute, /storage\.from\(existing\.media_bucket\)\.remove\(\[existing\.media_path\]\)/);
  assert.match(deleteRoute, /if \(cleanupError\) console\.warn/);
});
