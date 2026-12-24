"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHeartMuLaClient, extractTaskId, safeBaseUrl } = require("../lib/heartmula-client");

function response(status, payload, bytes) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    arrayBuffer: async () => Uint8Array.from(bytes || []).buffer
  };
}

test("requires an API key and clean HTTPS base URL", () => {
  assert.throws(() => createHeartMuLaClient({}), /apiKey/);
  assert.throws(() => safeBaseUrl("http://api.heartmula.com"), /HTTPS/);
  assert.throws(() => safeBaseUrl("https://user:pass@api.heartmula.com"), /HTTPS/);
});

test("checks account with GET /v1/me", async () => {
  let called;
  const client = createHeartMuLaClient({
    apiKey: "mula_test_secret",
    fetchImpl: async (url, init) => {
      called = { url, init };
      return response(200, { api_available: true, credits: 100 });
    }
  });
  const result = await client.getAccount();
  assert.equal(result.api_available, true);
  assert.equal(called.url, "https://api.heartmula.com/v1/me");
  assert.equal(called.init.method, "GET");
  assert.equal(called.init.headers.Authorization, "Bearer mula_test_secret");
});

test("starts a vocal task with an idempotency key", async () => {
  let called;
  const client = createHeartMuLaClient({
    apiKey: "mula_test_secret",
    fetchImpl: async (url, init) => {
      called = { url, init };
      return response(202, { task_id: "task-123", status: "pending" });
    }
  });
  const result = await client.generateSong({
    idempotencyKey: "sambath-user-job-123",
    title: "Rainy Night",
    style: "Khmer emotional ballad",
    lyrics: "Verse one",
    duration: 120
  });
  assert.equal(result.task_id, "task-123");
  assert.equal(called.url, "https://api.heartmula.com/v1/generate");
  assert.equal(called.init.headers["Idempotency-Key"], "sambath-user-job-123");
  assert.deepEqual(JSON.parse(called.init.body), {
    model: "heartmula-v1",
    style: "Khmer emotional ballad",
    lyrics: "Verse one",
    title: "Rainy Night",
    duration: 120
  });
});

test("requires lyrics, style and idempotency key; rejects instrumental-only request", async () => {
  const client = createHeartMuLaClient({ apiKey: "mula_test_secret", fetchImpl: async () => response(202, { task_id: "x" }) });
  await assert.rejects(client.generateSong({ style: "pop", lyrics: "x" }), /idempotencyKey/);
  await assert.rejects(client.generateSong({ idempotencyKey: "x", style: "pop", lyrics: " " }), /lyrics/);
  await assert.rejects(client.generateSong({ idempotencyKey: "x", lyrics: "x" }), /style/);
});

test("polls task and downloads audio as a Buffer", async () => {
  const calls = [];
  const client = createHeartMuLaClient({
    apiKey: "mula_test_secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return url.includes("/content") ? response(200, null, [1, 2, 3]) : response(200, { status: "succeeded" });
    }
  });
  assert.equal((await client.getTask("task/1")).status, "succeeded");
  assert.deepEqual(await client.getTaskContent("task/1"), Buffer.from([1, 2, 3]));
  assert.match(calls[0].url, /task%2F1$/);
  assert.ok(calls[1].url.endsWith("/v1/tasks/task%2F1/content"));
});

test("does not leak provider response body on HTTP errors", async () => {
  const client = createHeartMuLaClient({ apiKey: "mula_test_secret", fetchImpl: async () => response(402, { secret: "provider detail" }) });
  await assert.rejects(client.getAccount(), error => {
    assert.equal(error.status, 402);
    assert.equal(error.message.includes("provider detail"), false);
    return true;
  });
});

test("extracts task IDs from documented response envelopes", () => {
  assert.equal(extractTaskId({ task_id: "a" }), "a");
  assert.equal(extractTaskId({ data: { task: { id: "b" } } }), "b");
  assert.throws(() => extractTaskId({ status: "pending" }), /task ID/);
});
