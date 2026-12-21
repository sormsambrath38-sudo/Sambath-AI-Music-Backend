"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const server = fs.readFileSync("server.js", "utf8");
const routePattern = /app\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/gi;
const routes = [...server.matchAll(routePattern)].map(match => ({
  method: match[1].toUpperCase(),
  path: match[2]
}));

function routeExists(method, path) {
  return routes.some(route => route.method === method && route.path === path);
}

const frontendContracts = [
  ["GET", "/api/v1/auth/check"],
  ["GET", "/api/v1/account/credits"],
  ["GET", "/api/v1/music/providers"],
  ["GET", "/api/v1/music/heartmula/account"],
  ["POST", "/api/v1/music/generate"],
  ["GET", "/api/v1/music/jobs"],
  ["GET", "/api/v1/music/jobs/:id"],
  ["GET", "/api/v1/music/jobs/:id/details"],
  ["PATCH", "/api/v1/music/jobs/:id/metadata"],
  ["GET", "/api/v1/music/jobs/:id/versions"],
  ["GET", "/api/v1/music/jobs/:id/audio"],
  ["GET", "/api/v1/music/jobs/:id/lyrics-timing"],
  ["PUT", "/api/v1/music/jobs/:id/lyrics-timing"],
  ["GET", "/api/v1/music/jobs/:id/artwork"],
  ["PUT", "/api/v1/music/jobs/:id/artwork"],
  ["GET", "/api/v1/music/library/favorites"],
  ["PATCH", "/api/v1/music/library/:taskId/favorite"],
  ["GET", "/api/v1/admin/overview"],
  ["GET", "/api/v1/admin/users"],
  ["PATCH", "/api/v1/admin/users/:userId/credits"],
  ["GET", "/api/v1/admin/credit-costs"],
  ["PUT", "/api/v1/admin/credit-costs/:creditType"],
  ["GET", "/api/v1/admin/finance"],
  ["POST", "/api/v1/admin/finance"],
  ["POST", "/api/v1/admin/finance/insights"],
  ["GET", "/api/v1/admin/security"],
  ["GET", "/api/v1/admin/alerts"],
  ["GET", "/api/v1/community/posts"],
  ["POST", "/api/v1/community/posts"],
  ["PATCH", "/api/v1/community/posts/:postId"],
  ["DELETE", "/api/v1/community/posts/:postId"],
  ["PUT", "/api/v1/community/posts/:postId/like"],
  ["GET", "/api/v1/community/posts/:postId/comments"],
  ["POST", "/api/v1/community/posts/:postId/comments"],
  ["DELETE", "/api/v1/community/comments/:commentId"],
  ["POST", "/api/v1/community/reports"],
  ["GET", "/api/v1/community/blocks"],
  ["PUT", "/api/v1/community/blocks/:userId"],
  ["DELETE", "/api/v1/community/blocks/:userId"]
];

const missing = frontendContracts.filter(([method, path]) => !routeExists(method, path));
assert.deepEqual(
  missing,
  [],
  "Frontend API calls without a matching backend route: " +
    missing.map(([method, path]) => method + " " + path).join(", ")
);

console.log("Frontend/backend API contract passed: " + frontendContracts.length + " route contracts.");
