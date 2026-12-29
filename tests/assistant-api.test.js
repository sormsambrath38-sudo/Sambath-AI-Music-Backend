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
  const actions = ["lyrics_guide", "generate_lyrics", "review_lyrics", "hook_improvement", "vocal_direction", "generate_description", "companion", "companion_chat"];
  for (const action of actions) assert.ok(server.includes(action + ":"), "Missing assistant action " + action);
});

test("AI assistant validates user content, rate limits, and times out safely", () => {
  assert.ok(server.includes("assistantText(input.story, 5000)"));
  assert.ok(server.includes("assistantText(input.lyrics, 12000)"));
  assert.ok(server.includes("assistantRateLimitAllows(req.user.id)"));
  assert.ok(server.includes("new AbortController()"));
  assert.ok(server.includes("controller.abort()"));
  assert.ok(server.includes('code: timedOut ? "AI_ASSISTANT_TIMEOUT_RECONCILIATION_REQUIRED" : "AI_ASSISTANT_OUTCOME_UNKNOWN"'));
  assert.ok(server.includes("budget reservation retained for reconciliation"));
  assert.ok(server.includes("usage_pending: true"));
});

test("AI assistant uses GPT-6-compatible Chat Completions parameters", () => {
  assert.ok(server.includes('reasoning_effort: "none"'));
  assert.ok(server.includes("max_completion_tokens: 1800"));
  assert.ok(!server.includes("temperature: 0.65"));
  assert.ok(!server.includes("max_tokens: 1800"));
});

test("AI assistant logs safe provider error metadata without exposing details to clients", () => {
  assert.ok(server.includes('providerError.type.slice(0, 80)'));
  assert.ok(server.includes('providerError.code.slice(0, 80)'));
  assert.ok(server.includes('providerError.param.slice(0, 80)'));
  assert.ok(server.includes('code: "AI_ASSISTANT_PROVIDER_ERROR"'));
  assert.ok(server.includes("response.status === 400"));
  assert.ok(server.includes("releaseAssistantBudget(supabase, reservation)"));
  assert.ok(server.includes("Never claim that audio was generated, saved, published or changed."));
  assert.ok(server.includes("Respond in the requested output language."));
});

test("README documents safe, opt-in configuration and no default paid provider", () => {
  assert.ok(readme.includes("The endpoint is **disabled by default**."));
  assert.ok(readme.includes("No paid provider or model is selected by this change."));
  assert.ok(readme.includes("AI_ASSISTANT_API_KEY"));
  assert.ok(readme.includes("multi-turn `companion_chat`"));
  assert.ok(readme.includes("up to 12 prior user/assistant messages"));
  assert.ok(readme.includes("not persisted to the database"));
});


test("AI assistant bounds in-memory rate-limit tracking and response text size", () => {
  assert.ok(server.includes("const maxTrackedUsers = 10000;"));
  assert.ok(server.includes("assistantRequestWindows.size >= maxTrackedUsers"));
  assert.ok(server.includes("content.trim().slice(0, 20000)"));
});

test("AI assistant rejects credentials and fragments embedded in provider URL", () => {
  assert.ok(server.includes("providerUrl.username || providerUrl.password || providerUrl.hash"));
});

test("AI assistant uses benchmark-derived songwriting craft without copying reference lyrics", () => {
  assert.ok(server.includes("build a vivid scene with concrete setting and sensory details"));
  assert.ok(server.includes("emotional conflict"));
  assert.ok(server.includes("memorable chorus"));
  assert.ok(server.includes("syllable flow, breath points"));
  assert.ok(server.includes("Do not reuse distinctive phrases, lines, titles, metaphors, scene sequences or chorus wording"));
  assert.ok(server.includes("Create new imagery and wording from the user's own story"));
  assert.ok(server.includes("align mood, vocal delivery, melody, instrumentation, tempo and arrangement"));
});

test("AI assistant supports bounded multi-turn creative chat without trusting client roles", () => {
  assert.ok(server.includes('companion_chat: "Act as the user'));
  assert.ok(server.includes('const message = assistantText(input.message, 3000);'));
  assert.ok(server.includes('const referenceMaterial = assistantText(input.reference_material, 8000);'));
  assert.ok(server.includes('input.conversation.slice(-12)'));
  assert.ok(server.includes('["user", "assistant"].includes(item.role)'));
  assert.ok(server.includes('assistantMessages.push(...conversation)'));
  assert.ok(server.includes('Latest user message:\\n" + message'));
  assert.ok(server.includes('Current song workspace context (may be empty):'));
});


test("releases reservation only for explicit token rate-limit 429 responses", () => {
  assert.ok(server.includes('(response.status === 429 && providerError.code === "rate_limit_exceeded")'));
  assert.ok(server.includes("if (definitiveRejection && !reservationSettled)"));
  assert.ok(server.includes("budget reservation retained for reconciliation"));
});
