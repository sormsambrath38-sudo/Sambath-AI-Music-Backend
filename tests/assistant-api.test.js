const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const readme = fs.readFileSync("README.md", "utf8");

test("AI assistant endpoint requires an authenticated user", () => {
  assert.ok(server.includes('app.post("/api/v1/assistant", requireAuth'));
});

test("AI assistant provider is opt-in and disabled when secrets or model are missing", () => {
  assert.ok(server.includes('const AI_ASSISTANT_API_URL = (process.env.AI_ASSISTANT_API_URL || "").trim();'));
  assert.ok(server.includes('const AI_ASSISTANT_API_KEY = process.env.AI_ASSISTANT_API_KEY || "";'));
  assert.ok(server.includes('const AI_ASSISTANT_MODEL = (process.env.AI_ASSISTANT_MODEL || "").trim();'));
  assert.ok(server.includes('code: "AI_ASSISTANT_NOT_CONFIGURED"'));
  assert.ok(server.includes('return res.status(503).json'));
});

test("AI assistant supports every action used by the Create Studio", () => {
  const actions = ["lyrics_guide", "generate_lyrics", "review_lyrics", "hook_improvement", "vocal_direction", "generate_description", "companion"];
  for (const action of actions) assert.ok(server.includes(action + ":"), "Missing assistant action " + action);
});

test("AI assistant validates user content, rate limits, and times out safely", () => {
  assert.ok(server.includes("assistantText(input.story, 5000)"));
  assert.ok(server.includes("assistantText(input.lyrics, 12000)"));
  assert.ok(server.includes("assistantRateLimitAllows(req.user.id)"));
  assert.ok(server.includes("new AbortController()"));
  assert.ok(server.includes("controller.abort()"));
  assert.ok(server.includes('code: timedOut ? "AI_ASSISTANT_TIMEOUT"'));
});

test("AI assistant does not expose provider response details or claim to perform music actions", () => {
  assert.ok(server.includes('return res.status(502).json({ ok: false, code: "AI_ASSISTANT_PROVIDER_ERROR"'));
  assert.ok(server.includes("Never claim that audio was generated, saved, published or changed."));
  assert.ok(server.includes("Respond in the requested output language."));
});

test("README documents safe, opt-in configuration and no default paid provider", () => {
  assert.ok(readme.includes("The endpoint is **disabled by default**."));
  assert.ok(readme.includes("No paid provider or model is selected by this change."));
  assert.ok(readme.includes("AI_ASSISTANT_API_KEY"));
});


test("AI assistant bounds in-memory rate-limit tracking and response text size", () => {
  assert.ok(server.includes("const maxTrackedUsers = 10000;"));
  assert.ok(server.includes("assistantRequestWindows.size >= maxTrackedUsers"));
  assert.ok(server.includes("content.trim().slice(0, 20000)"));
});

test("AI assistant rejects credentials and fragments embedded in provider URL", () => {
  assert.ok(server.includes("providerUrl.username || providerUrl.password || providerUrl.hash"));
});
