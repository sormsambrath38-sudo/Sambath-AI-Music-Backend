"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");

test("Community Creator metadata cache is bounded and short-lived", () => {
  assert.match(server, /COMMUNITY_CREATOR_CACHE_TTL_MS\s*=\s*30_000/);
  assert.match(server, /COMMUNITY_CREATOR_CACHE_MAX\s*=\s*500/);
  assert.match(server, /communityCreatorCache\.size\s*>=\s*COMMUNITY_CREATOR_CACHE_MAX/);
  assert.match(server, /expiresAt\s*>\s*now/);
});

test("Community Creator Auth lookups are deduplicated while in flight", () => {
  assert.match(server, /communityCreatorLookups\.has\(creatorId\)/);
  assert.match(server, /communityCreatorLookups\.set\(creatorId, lookup\)/);
  assert.match(server, /communityCreatorLookups\.delete\(creatorId\)/);
});

test("Creator Profile and Community Feed both use the shared cached lookup", () => {
  assert.match(server, /const creator = await getPublicCommunityCreator\(creatorId\)/);
  assert.match(server, /const creator = await getPublicCommunityCreator\(creatorId\);\s*return \[creatorId, creator\];/);
});
