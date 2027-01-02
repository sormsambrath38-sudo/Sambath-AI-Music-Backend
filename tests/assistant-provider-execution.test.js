"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { compactAssistantMessages, executeAssistantProviderRequest, getAssistantProviderCooldownSeconds } = require("../lib/assistant-provider-execution");

function response(status, payload, headers = {}) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload, headers: { get: name => headers[String(name).toLowerCase()] ?? null } };
}
function setup(overrides = {}) {
  const calls = { settle: 0, release: 0 };
  const options = {
    providerUrl: "https://provider.example/v1/chat/completions",
    apiKey: "test-key",
    model: "test-model",
    timeoutMs: 1000,
    messages: [{ role: "user", content: "Test" }],
    action: "companion_chat",
    supabase: {},
    reservation: { operationId: "test-operation" },
    fetchImpl: async () => response(200, {
      choices: [{ message: { content: "A helpful answer" } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 }
    }),
    settleBudget: async () => { calls.settle += 1; },
    releaseBudget: async () => { calls.release += 1; },
    logger: { error() {} },
    ...overrides
  };
  return { options, calls };
}

test("records successful provider usage exactly once", async () => {
  const { options, calls } = setup();
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 200);
  assert.equal(result.body.usage_recorded, true);
  assert.equal(calls.settle, 1);
  assert.equal(calls.release, 0);
});

test("releases reservation on definitive provider HTTP 400", async () => {
  const { options, calls } = setup({ fetchImpl: async () => response(400, { error: { code: "invalid_request" } }) });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 502);
  assert.equal(result.body.code, "AI_ASSISTANT_PROVIDER_ERROR");
  assert.equal(calls.release, 1);
  assert.equal(calls.settle, 0);
});

test("releases reservation and returns provider retry timing on HTTP 429", async () => {
  const logs = [];
  const { options, calls } = setup({
    logger: { error: (...args) => logs.push(args) },
    fetchImpl: async () => response(429, { error: { type: "tokens", code: "rate_limit_exceeded", message: "Rate limit reached for tokens per minute" } }, {
      "retry-after": "7",
      "x-ratelimit-reset-tokens": "7s",
      "x-request-id": "req-safe-test"
    })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 429);
  assert.equal(result.body.code, "AI_ASSISTANT_RATE_LIMITED");
  assert.equal(result.body.retry_after_seconds, 7);
  assert.match(result.body.error, /token rate limit/i);
  assert.equal(calls.release, 1);
  assert.equal(calls.settle, 0);
  assert.equal(logs[0][2].message, "Rate limit reached for tokens per minute");
  assert.equal(logs[0][2].rateLimitResetTokens, "7s");
  assert.equal(logs[0][2].providerRequestId, "req-safe-test");
});

test("identifies exhausted provider quota separately from token rate limiting", async () => {
  const { options, calls } = setup({
    fetchImpl: async () => response(429, { error: { type: "insufficient_quota", code: "insufficient_quota" } })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 503);
  assert.equal(result.body.code, "AI_ASSISTANT_QUOTA_EXHAUSTED");
  assert.equal(calls.release, 1);
  assert.equal(calls.settle, 0);
});

test("retains reservation on ambiguous provider HTTP 500", async () => {
  const { options, calls } = setup({ fetchImpl: async () => response(500, { error: { code: "provider_error" } }) });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 502);
  assert.equal(result.body.code, "AI_ASSISTANT_PROVIDER_ERROR");
  assert.equal(calls.release, 0);
  assert.equal(calls.settle, 0);
});

test("retains reservation when provider usage metadata is missing", async () => {
  const { options, calls } = setup({ fetchImpl: async () => response(200, { choices: [{ message: { content: "Answer without usage" } }] }) });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 200);
  assert.equal(result.body.usage_pending, true);
  assert.equal(calls.settle, 0);
  assert.equal(calls.release, 0);
});

test("retains reservation when settlement fails", async () => {
  const { options, calls } = setup({ settleBudget: async () => { calls.settle += 1; throw new Error("db unavailable"); } });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 200);
  assert.equal(result.body.usage_pending, true);
  assert.equal(calls.settle, 1);
  assert.equal(calls.release, 0);
});

test("retains reservation after provider timeout", async () => {
  const timeout = new Error("aborted");
  timeout.name = "AbortError";
  const { options, calls } = setup({ fetchImpl: async () => { throw timeout; } });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 504);
  assert.equal(result.body.code, "AI_ASSISTANT_TIMEOUT_RECONCILIATION_REQUIRED");
  assert.equal(calls.settle, 0);
  assert.equal(calls.release, 0);
});

test("does not expose provider response details to the client", async () => {
  const { options } = setup({ fetchImpl: async () => response(500, { error: { message: "private provider detail", code: "secret_internal_code" } }) });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(JSON.stringify(result.body).includes("private provider detail"), false);
  assert.equal(JSON.stringify(result.body).includes("secret_internal_code"), false);
});

test("does not treat null token usage as zero-cost usage", async () => {
  const { options, calls } = setup({
    fetchImpl: async () => response(200, {
      choices: [{ message: { content: "Answer with malformed usage" } }],
      usage: { prompt_tokens: null, completion_tokens: 5 }
    })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 200);
  assert.equal(result.body.usage_pending, true);
  assert.equal(calls.settle, 0);
  assert.equal(calls.release, 0);
});

test("retains reservation when provider succeeds without usable answer", async () => {
  const { options, calls } = setup({
    fetchImpl: async () => response(200, { choices: [{ message: { content: "   " } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 502);
  assert.equal(result.body.code, "AI_ASSISTANT_EMPTY_RESPONSE");
  assert.equal(calls.settle, 0);
  assert.equal(calls.release, 0);
});

test("retains reservation when network outcome is unknown", async () => {
  const { options, calls } = setup({ fetchImpl: async () => { throw new Error("connection reset"); } });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 502);
  assert.equal(result.body.code, "AI_ASSISTANT_OUTCOME_UNKNOWN");
  assert.equal(result.body.usage_pending, true);
  assert.equal(calls.settle, 0);
  assert.equal(calls.release, 0);
});

test("sends the configured model, bounded completion size, and chat messages", async () => {
  let request;
  const { options } = setup({
    fetchImpl: async (url, init) => {
      request = { url, init, body: JSON.parse(init.body) };
      return response(200, {
        choices: [{ message: { content: "A helpful answer" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 }
      });
    }
  });
  await executeAssistantProviderRequest(options);
  assert.equal(request.url, options.providerUrl);
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.Authorization, "Bearer test-key");
  assert.equal(request.body.model, "test-model");
  assert.equal(request.body.max_completion_tokens, 500);
  assert.deepEqual(request.body.messages, compactAssistantMessages(options.messages));
});

test("bounds prompt characters while preserving the latest user request", () => {
  const messages = [
    { role: "system", content: "S".repeat(5000) },
    { role: "user", content: "old context ".repeat(300) },
    { role: "assistant", content: "old answer ".repeat(300) },
    { role: "user", content: "LATEST REQUEST: please improve this Khmer chorus." }
  ];
  const bounded = compactAssistantMessages(messages);
  const totalChars = bounded.reduce((sum, item) => sum + item.content.length, 0);
  assert.ok(totalChars <= 5200);
  assert.equal(bounded[0].role, "system");
  assert.match(bounded.at(-1).content, /LATEST REQUEST/);
  assert.ok(bounded.length <= 3);
});


test("starts a shared provider cooldown after token rate limiting", async () => {
  const before = getAssistantProviderCooldownSeconds();
  const { options } = setup({
    fetchImpl: async () => response(429, { error: { type: "tokens", code: "rate_limit_exceeded" } }, {
      "x-ratelimit-reset-tokens": "2m15s"
    })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 429);
  assert.ok(getAssistantProviderCooldownSeconds() >= 134);
  assert.ok(getAssistantProviderCooldownSeconds() > before);
});


test("returns the fallback cooldown when the provider omits reset headers", async () => {
  const { options } = setup({
    fetchImpl: async () => response(429, { error: { type: "tokens", code: "rate_limit_exceeded" } })
  });
  const result = await executeAssistantProviderRequest(options);
  assert.equal(result.status, 429);
  assert.equal(result.body.retry_after_seconds, 30);
});
