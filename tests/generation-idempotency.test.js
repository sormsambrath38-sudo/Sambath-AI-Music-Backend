"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const server = fs.readFileSync("server.js", "utf8");
const generationStart = server.indexOf('app.post("/api/v1/music/generate"');
const generationEnd = server.indexOf('app.get("/api/v1/music/jobs/:id"', generationStart);
assert.ok(generationStart >= 0 && generationEnd > generationStart, "Generation route must be present.");
const route = server.slice(generationStart, generationEnd);

const settledGuard = route.indexOf('reservationResult.status === "settled" && reservationResult.reused === true');
const providerCall = route.indexOf('heartMuLaFetch("/v1/generate"');
assert.ok(settledGuard >= 0, "Settled idempotent retries must have a dedicated guard.");
assert.ok(providerCall > settledGuard, "Settled retries must be handled before any provider generation request.");
assert.match(route, /\.from\("credit_reservations"\)[\s\S]*?\.select\("reference_id"\)/, "Settled retry must resolve its original job reference.");
assert.ok(route.includes('.from("music_job_provider_tasks")') && route.includes('.eq("reservation_id", reservationId)'), "Settled retry must fall back to the durable provider mapping when the reservation reference update failed.");
assert.match(route, /reused:true[\s\S]*?job_id:existingJob\.task_id/, "Settled retry must return the verified existing job ID.");
assert.match(route, /\.from\("music_jobs"\)[\s\S]*?\.eq\("user_id", req\.user\.id\)[\s\S]*?\.maybeSingle\(\)/, "A reused job must be verified in the requesting user's music library.");
assert.match(route, /IDEMPOTENCY_JOB_NOT_SAVED/, "A missing local song record must trigger safe reconciliation, not a false success.");
assert.match(route, /reservationResult\.status !== "reserved"/, "Only a live reservation may proceed to provider generation.");

console.log("Generation idempotency regression tests passed: settled retries reuse the original job without another provider call.");
