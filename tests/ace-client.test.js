"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAceClient } = require("../lib/ace-client");

function response(status, body, contentType = "application/json") {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => contentType },
    text: async () => body
  };
}

test("requires an ACE-Step base URL", async () => {
  const client = createAceClient({ baseUrl: "" });
  await assert.rejects(client.request("/health"), error => error.code === "ACE_STEP_NOT_CONFIGURED");
});

test("sends requests to the API root and includes the configured bearer key", async () => {
  let captured;
  const client = createAceClient({
    baseUrl: "https://ace.example.test/",
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return response(200, JSON.stringify({ data: { ready: true }, code: 200 }));
    }
  });

  const result = await client.request("/health", { method: "GET" });
  assert.equal(captured.url, "https://ace.example.test/health");
  assert.equal(captured.options.headers.Authorization, "Bearer test-key");
  assert.equal(result.data.ready, true);
});

test("returns an actionable error for an empty 404 response", async () => {
  const client = createAceClient({
    baseUrl: "https://ace.example.test",
    fetchImpl: async () => response(404, "", "text/plain")
  });

  await assert.rejects(
    client.request("/query_result", { method: "POST" }),
    error => error.code === "ACE_STEP_ENDPOINT_NOT_FOUND" &&
      error.providerStatus === 404 &&
      error.message.includes("API server root")
  );
});

test("preserves a JSON provider error and status code", async () => {
  const client = createAceClient({
    baseUrl: "https://ace.example.test",
    fetchImpl: async () => response(404, JSON.stringify({ detail: "route missing" }))
  });

  await assert.rejects(
    client.request("/query_result"),
    error => error.code === "ACE_STEP_ENDPOINT_NOT_FOUND" &&
      error.providerStatus === 404 &&
      error.message === "route missing"
  );
});

test("rejects a successful non-JSON response safely", async () => {
  const client = createAceClient({
    baseUrl: "https://ace.example.test",
    fetchImpl: async () => response(200, "not-json", "text/plain")
  });

  await assert.rejects(
    client.request("/health"),
    error => error.code === "ACE_STEP_INVALID_RESPONSE"
  );
});

test("rejects invalid endpoint paths", async () => {
  const client = createAceClient({ baseUrl: "https://ace.example.test" });
  await assert.rejects(client.request("query_result"), /absolute path/);
});
