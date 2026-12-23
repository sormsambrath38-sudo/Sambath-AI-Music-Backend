"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const server=fs.readFileSync("server.js","utf8");
const migration=fs.readFileSync("supabase/migrations/20261222180000_community_post_media.sql","utf8");

test("Community media upload authenticates before buffering and limits accepted media",()=>{
 const route=server.slice(server.indexOf('"/api/v1/community/posts/:postId/media"'),server.indexOf('app.patch("/api/v1/community/posts/:postId"'));
 assert.ok(route.indexOf("requireAuth")>=0);
 assert.ok(route.indexOf("requireAuth")<route.indexOf('express.raw'));
 assert.match(route,/limit:\s*"21mb"/);
 assert.match(route,/20 \* 1024 \* 1024/);
 assert.match(route,/5 \* 1024 \* 1024/);
 assert.match(route,/detectCommunityMedia/);
});

test("Community media is stored privately with short-lived signed URLs and owner checks",()=>{
 const route=server.slice(server.indexOf('"/api/v1/community/posts/:postId/media"'),server.indexOf('app.patch("/api/v1/community/posts/:postId"'));
 assert.match(route,/\.eq\("user_id", req\.user\.id\)/);
 assert.match(route,/const bucketName = "music-audio"/);
 assert.match(route,/createSignedUrl\(uploadedPath, 3600\)/);
 assert.match(route,/upsert: false/);
 assert.ok(server.includes("const { media_bucket, media_path, ...publicPost } = post;"));
 assert.ok(server.includes("author_display_name: creator.display_name"));
 assert.ok(server.includes("author_avatar_url: creator.avatar_url"));
 assert.ok(server.includes("author_bio: creator.bio"));
 assert.ok(server.includes("media_url: mediaUrl"));
});

test("text Community Feed continues to work before the optional media migration is applied",()=>{
 assert.match(server,/isMissingCommunityMediaColumns/);
 assert.match(server,/COMMUNITY_MEDIA_MIGRATION_REQUIRED/);
 assert.match(server,/COMMUNITY_POST_SELECT_LEGACY/);
});

test("Community media migration is private, bounded and safe to re-run",()=>{
 assert.match(migration,/ADD COLUMN IF NOT EXISTS media_bucket/);
 assert.match(migration,/community_posts_media_metadata_consistent/);
 assert.match(migration,/media_path LIKE 'community\/%'/);
 assert.match(migration,/media_size <= 20971520/);
 assert.match(migration,/CREATE INDEX IF NOT EXISTS/);
 assert.doesNotMatch(migration,/CREATE BUCKET|public\s*=\s*true/i);
});
