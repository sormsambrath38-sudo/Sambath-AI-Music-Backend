"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { startHeartMuLaGeneration, recoverAcceptedHeartMuLaRequest, providerErrorIsDefinitive } = require("../lib/heartmula-lifecycle");

const input = {
  rights_confirmed: true, instrumental: false, vocal: "male", tempo: 72,
  title: "Rainy Night", lyrics: "Verse one\nChorus", mood: "sad",
  music_style: "Khmer ballad", song_description: "Soft piano, rain ambience, broken tender male vocal", vocal_language: "km"
};
const key = "123e4567-e89b-42d3-a456-426614174000";

function fixture(overrides = {}) {
  const calls = [];
  const request = {
    id: "request-1", user_id: "user-1", idempotency_key: key,
    request_hash: null, provider: "heartmula", status: "credits_reserved", reservation_id: "reservation-1", credits_amount: 5
  };
  const store = {
    async findRequest() { calls.push("find"); return overrides.existing || null; },
    async createRequest(row) { calls.push("create-request"); Object.assign(request,row); return request; },
    async reserveCredits() { calls.push("reserve"); return { id: "reservation-1", credits_amount: 5, status:"reserved" }; },
    async markSubmitting() { calls.push("submitting"); },
    async markAccepted(r,v,a) { calls.push("accepted"); r.provider_task_id=a.providerTaskId; return r; },
    async markFailed() { calls.push("failed"); },
    async markRecoveryRequired() { calls.push("recovery"); },
    async releaseCredits() { calls.push("release"); },
    async createMusicJob() { calls.push("create-job"); return { task_id: "local-job-1" }; },
    async settleCredits() { calls.push("settle"); },
    async markJobSaved() { calls.push("job-saved"); },
    async getReservation() { calls.push("get-reservation"); return { user_id:"user-1", credit_type:"generation", provider:"heartmula", status:"reserved" }; },
    ...overrides.store
  };
  const client = {
    async generateSong(args) { calls.push("provider-post"); overrides.generatedArgs=args; return { task_id: "provider-task-1", status: "pending" }; },
    ...overrides.client
  };
  return { calls, store, client };
}

test("starts once, persists provider task and settles credits after job save", async () => {
  const overrides = {};
  const f = fixture(overrides);
  const result = await startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client });
  assert.equal(result.jobId, "local-job-1");
  assert.equal(result.providerTaskId, "provider-task-1");
  assert.ok(Number.isFinite(Date.parse(result.providerAcceptedAt)));
  assert.match(overrides.generatedArgs.style, /Soft piano, rain ambience/);
  assert.match(overrides.generatedArgs.style, /72 BPM/);
  assert.deepEqual(f.calls, ["find", "reserve", "create-request", "submitting", "provider-post", "accepted", "create-job", "settle", "job-saved"]);
});

test("does not resubmit a previously accepted provider task", async () => {
  const existing = { id:"request-1", user_id:"user-1", idempotency_key:key, request_hash: require("../lib/heartmula-generation").generationFingerprint(input), request_payload:input, reservation_id:"reservation-1", credits_amount:5, provider: "heartmula", provider_task_id: "already-accepted", status: "provider_accepted" };
  const f = fixture({ existing });
  const result = await startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client });
  assert.equal(result.reused, true);
  assert.equal(result.jobId, "local-job-1");
  assert.ok(f.calls.includes("create-job"));
  assert.ok(!f.calls.includes("provider-post"));
});

test("rejects reuse of an idempotency key for different content", async () => {
  const existing = { request_hash: "different", provider: "heartmula", status: "received" };
  const f = fixture({ existing });
  await assert.rejects(
    startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client }),
    error => error.code === "IDEMPOTENCY_KEY_CONFLICT"
  );
  assert.deepEqual(f.calls, ["find"]);
});

test("holds reservation for ambiguous provider timeout and does not release", async () => {
  const f = fixture({ client: { async generateSong() { const e = new Error("timeout"); e.code = "ETIMEDOUT"; throw e; } } });
  await assert.rejects(
    startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client }),
    error => error.code === "GENERATION_RECOVERY_REQUIRED"
  );
  assert.ok(f.calls.includes("recovery"));
  assert.ok(!f.calls.includes("release"));
  assert.ok(!f.calls.includes("settle"));
});

test("releases reservation only after a definitive provider 4xx rejection", async () => {
  const f = fixture({ client: { async generateSong() { const e = new Error("rejected"); e.status = 422; throw e; } } });
  await assert.rejects(
    startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client }),
    /rejected/
  );
  assert.ok(f.calls.includes("failed"));
  assert.ok(f.calls.includes("release"));
  assert.ok(!f.calls.includes("settle"));
});

test("marks recovery if provider accepted but local persistence fails", async () => {
  const f = fixture({ store: { async createMusicJob() { f.calls.push("create-job-failed"); throw new Error("db unavailable"); } } });
  await assert.rejects(
    startHeartMuLaGeneration({ userId: "user-1", idempotencyKey: key, input, store: f.store, client: f.client }),
    error => error.code === "GENERATION_RECOVERY_REQUIRED" && error.providerTaskId === "provider-task-1"
  );
  assert.ok(f.calls.includes("recovery"));
  assert.ok(!f.calls.includes("release"));
  assert.ok(!f.calls.includes("settle"));
});

test("only definite provider 4xx errors are classified as safe rejection", () => {
  assert.equal(providerErrorIsDefinitive({ status: 422 }), true);
  assert.equal(providerErrorIsDefinitive({ status: 503 }), false);
  assert.equal(providerErrorIsDefinitive({ code: "ETIMEDOUT" }), false);
});

test("recovers a persisted accepted task without calling the provider again", async () => {
  const { canonicalGenerationInput, generationFingerprint } = require("../lib/heartmula-generation");
  const payload = canonicalGenerationInput(input);
  const request = { id:"r1", user_id:"user-1", provider:"heartmula", provider_task_id:"provider-task-1",
    reservation_id:"reservation-1", request_payload:payload, request_hash:generationFingerprint(payload),
    idempotency_key:key, status:"recovery_required" };
  const calls=[];
  const store={
    async getReservation(id){calls.push("reservation");return {id,user_id:"user-1",credit_type:"generation",provider:"heartmula",status:"reserved"};},
    async createMusicJob(args){calls.push("job");assert.equal(args.providerTaskId,"provider-task-1");return {task_id:"local-job-1"};},
    async settleCredits(){calls.push("settle");},
    async markJobSaved(){calls.push("saved");}
  };
  const result=await recoverAcceptedHeartMuLaRequest({request,store});
  assert.equal(result.jobId,"local-job-1");
  assert.deepEqual(calls,["reservation","job","settle","saved"]);
});

test("refuses recovery when persisted payload fingerprint does not match", async () => {
  const request={id:"r1",user_id:"user-1",provider:"heartmula",provider_task_id:"pt1",
    reservation_id:"res1",request_payload:input,request_hash:"0".repeat(64),idempotency_key:key,status:"recovery_required"};
  const store={async getReservation(){throw new Error("must not reach reservation");},async createMusicJob(){},async settleCredits(){},async markJobSaved(){}};
  await assert.rejects(recoverAcceptedHeartMuLaRequest({request,store}),e=>e.code==="GENERATION_RECOVERY_FINGERPRINT_MISMATCH");
});

test("recovery preserves an already progressing job state", async () => {
  const { canonicalGenerationInput, generationFingerprint } = require("../lib/heartmula-generation");
  const payload = canonicalGenerationInput(input);
  const request = { id:"r2", user_id:"user-1", provider:"heartmula", provider_task_id:"provider-task-2",
    reservation_id:"reservation-2", request_payload:payload, request_hash:generationFingerprint(payload),
    idempotency_key:key, status:"completed" };
  const calls=[];
  const store={
    async getReservation(){return {user_id:"user-1",credit_type:"generation",provider:"heartmula",status:"settled"};},
    async createMusicJob(){calls.push("job");return {task_id:"local-job-2"};},
    async settleCredits(){calls.push("settle");},
    async markJobSaved(){calls.push("regress-status");}
  };
  const result=await recoverAcceptedHeartMuLaRequest({request,store});
  assert.equal(result.status,"completed");
  assert.deepEqual(calls,["job"]);
});
