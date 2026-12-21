const fs = require('node:fs');
const assert = require('node:assert/strict');

const server = fs.readFileSync('server.js', 'utf8');
const routePattern = /app\.(get|post|put|patch|delete)\(\s*["'`]([^"'`]+)["'`]/gi;
const routes = [...server.matchAll(routePattern)].map(match => ({
  method: match[1].toUpperCase(),
  path: match[2]
}));

function requireRoute(method, path) {
  assert.ok(
    routes.some(route => route.method === method && route.path === path),
    'Missing backend route: ' + method + ' ' + path
  );
}

// Account / Wallet.
requireRoute('GET', '/api/v1/account/credits');

// My Songs / Player.
requireRoute('GET', '/api/v1/music/jobs');
requireRoute('GET', '/api/v1/music/jobs/:id');
requireRoute('GET', '/api/v1/music/jobs/:id/details');
requireRoute('PATCH', '/api/v1/music/jobs/:id/metadata');
requireRoute('GET', '/api/v1/music/jobs/:id/audio');
requireRoute('GET', '/api/v1/music/library/favorites');
requireRoute('PATCH', '/api/v1/music/library/:taskId/favorite');
requireRoute('GET', '/api/v1/music/jobs/:id/lyrics-timing');
requireRoute('PUT', '/api/v1/music/jobs/:id/lyrics-timing');

// Community Feed.
requireRoute('GET', '/api/v1/community/posts');
requireRoute('POST', '/api/v1/community/posts');
requireRoute('PATCH', '/api/v1/community/posts/:postId');
requireRoute('DELETE', '/api/v1/community/posts/:postId');
requireRoute('PUT', '/api/v1/community/posts/:postId/like');
requireRoute('GET', '/api/v1/community/posts/:postId/comments');
requireRoute('POST', '/api/v1/community/posts/:postId/comments');
requireRoute('DELETE', '/api/v1/community/comments/:commentId');
requireRoute('POST', '/api/v1/community/reports');
requireRoute('GET', '/api/v1/community/blocks');
requireRoute('PUT', '/api/v1/community/blocks/:userId');
requireRoute('DELETE', '/api/v1/community/blocks/:userId');

console.log('Backend route contract passed: Wallet, My Songs, Player and Community endpoints exist.');
