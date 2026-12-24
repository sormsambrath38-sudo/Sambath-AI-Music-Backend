"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const server=fs.readFileSync("server.js","utf8");
const start=server.indexOf('app.post("/api/v1/music/generate"');
const end=server.indexOf("// Check job - owner only",start);
assert.ok(start>=0&&end>start,"Music generation route must exist.");
const route=server.slice(start,end);
test("HeartMuLa generation is gated by provider readiness and the atomic generation lifecycle",()=>{
 const guard=route.indexOf("getMusicProviderReadiness(process.env)");
 const notReady=route.indexOf("MUSIC_PROVIDER_NOT_READY");
 const lifecycle=route.indexOf("startHeartMuLaGeneration");
 assert.ok(guard>=0&&notReady>guard);
 assert.ok(lifecycle>notReady);
 assert.ok(!route.includes("credit_cost_rules"));
 assert.ok(!route.includes('aceRequest("/release_task"'));
});
test("generation quote uses only the selected provider-specific enabled price",()=>{
 const start=server.indexOf('app.get("/api/v1/music/generation-quote"');
 const end=server.indexOf('app.post("/api/v1/music/generate"',start);
 assert.ok(start>=0&&end>start,"Provider generation quote route must exist.");
 const quote=server.slice(start,end);
 assert.ok(quote.includes("getMusicProviderReadiness(process.env)"));
 assert.ok(quote.includes('from("provider_credit_cost_rules")'));
 assert.ok(quote.includes('.eq("provider", readiness.selected_provider)'));
 assert.ok(quote.includes('.eq("is_enabled", true)'));
 assert.ok(!quote.includes('from("credit_cost_rules")'));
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
