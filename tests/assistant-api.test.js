
test("AI assistant supports every action used by the Create Studio", () => {
  const actions = ["lyrics_guide", "generate_lyrics", "review_lyrics", "hook_improvement", "vocal_direction", "generate_description", "companion", "companion_chat"];
  for (const action of actions) assert.ok(server.includes(action + ":"), "Missing assistant action " + action);
});

test("AI assistant validates user content, rate limits, and times out safely", () => {
  assert.ok(server.includes("assistantText(input.story, 5000)"));
  assert.ok(server.includes("assistantText(input.lyrics, 12000)"));
  assert.ok(server.includes("assistantRateLimitAllows(req.user.id)"));
  assert.ok(providerExecution.includes("new AbortController()"));
  assert.ok(providerExecution.includes("controller.abort()"));
  assert.ok(providerExecution.includes('code: timedOut ? "AI_ASSISTANT_TIMEOUT_RECONCILIATION_REQUIRED" : "AI_ASSISTANT_OUTCOME_UNKNOWN"'));
  assert.ok(providerExecution.includes("budget reservation retained for reconciliation"));
  assert.ok(providerExecution.includes("usage_pending: true"));
});

test("AI assistant uses GPT-6-compatible Chat Completions parameters", () => {
  assert.ok(providerExecution.includes('reasoning_effort: "none"'));
  assert.ok(providerExecution.includes("max_completion_tokens: 1800"));
  assert.ok(!server.includes("temperature: 0.65"));
  assert.ok(!server.includes("max_tokens: 1800"));
});

test("AI assistant logs safe provider error metadata without exposing details to clients", () => {
  assert.ok(providerExecution.includes('providerError.type.slice(0, 80)'));
  assert.ok(providerExecution.includes('providerError.code.slice(0, 80)'));
  assert.ok(providerExecution.includes('providerError.param.slice(0, 80)'));
  assert.ok(providerExecution.includes('code: "AI_ASSISTANT_PROVIDER_ERROR"'));
  assert.ok(providerExecution.includes("response.status === 400"));
  assert.ok(providerExecution.includes("releaseBudget(supabase, reservation)"));
  assert.ok(server.includes("Never claim that audio was generated, saved, published or changed."));
  assert.ok(server.includes("Respond in the requested output language."));
});

test("README documents safe, opt-in configuration and no default paid provider", () => {
  assert.ok(readme.includes("The endpoint is **disabled by default**."));
  assert.ok(readme.includes("No paid provider or model is selected by this change."));
  assert.ok(readme.includes("AI_ASSISTANT_API_KEY"));
  assert.ok(readme.includes("multi-turn `companion_chat`"));
  assert.ok(readme.includes("up to 12 prior user/assistant messages"));