"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const server=fs.readFileSync("server.js","utf8");
const start=server.indexOf('app.post("/api/v1/music/generate"');
const end=server.indexOf("// Check job - owner only",start);
assert.ok(start>=0&&end>start,"Music generation route must exist.");
const route=server.slice(start,end);
test("HeartMuLa generation is gated by provider readiness, wallet cost, and lifecycle",()=>{
 const guard=route.indexOf("getMusicProviderReadiness(process.env)");
 const notReady=route.indexOf("MUSIC_PROVIDER_NOT_READY");
 const wallet=route.indexOf("CREDIT_COST_NOT_CONFIGURED");
 const lifecycle=route.indexOf("startHeartMuLaGeneration");
 assert.ok(guard>=0&&notReady>guard);
 assert.ok(wallet>notReady);
 assert.ok(lifecycle>wallet);
 assert.ok(!route.includes('aceRequest("/release_task"'));
});
test("job polling uses provider mapping for HeartMuLa before legacy ACE-Step fallback",()=>{
 const poll=server.slice(server.indexOf('app.get("/api/v1/music/jobs/:id"'),server.indexOf("// List user's music jobs"));
 assert.ok(poll.includes('provider==="heartmula"')||poll.includes('provider === "heartmula"'));
 assert.ok(poll.includes("getTaskContent"));
 assert.ok(poll.includes("validateHeartMuLaMp3"));
});
test("health endpoint exposes provider readiness",()=>{
 assert.ok(server.includes("music_provider_readiness: getMusicProviderReadiness(process.env)"));
});
