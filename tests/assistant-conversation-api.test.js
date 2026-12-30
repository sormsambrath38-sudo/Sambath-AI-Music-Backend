"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261230100000_assistant_conversation_persistence.sql", "utf8");

test("conversation history APIs require authentication and scope queries to the current user", () => {
  for (const route of [
    'app.get("/api/v1/assistant/conversations", requireAuth',
    'app.post("/api/v1/assistant/conversations", requireAuth',
    'app.get("/api/v1/assistant/conversations/:conversationId/messages", requireAuth',
    'app.patch("/api/v1/assistant/conversations/:conversationId", requireAuth',
    'app.delete("/api/v1/assistant/conversations/:conversationId", requireAuth'
  ]) assert.ok(server.includes(route), "Missing authenticated route: " + route);
  assert.ok(server.includes('.eq("user_id", req.user.id)'));
  assert.ok(server.includes("normalizeConversationId(req.params.conversationId)"));
});

test("assistant chat loads only owned persisted history and saves successful exchanges", () => {
  assert.ok(server.includes('input.conversation_id'));
  assert.ok(server.includes('.eq("id", conversationId).eq("user_id", req.user.id)'));
  assert.ok(server.includes('result.status === 200 && result.body?.ok'));
  assert.ok(server.includes('role: "user", content: message, request_id: requestId'));
  assert.ok(server.includes('role: "assistant", content: result.body.answer, request_id: requestId'));
  assert.ok(server.includes("history_saved = true"));
});

test("history migration enforces owner references, valid roles, bounded content and private RLS", () => {
  assert.ok(migration.includes("references auth.users(id) on delete cascade"));
  assert.ok(migration.includes("role in ('user', 'assistant')"));
  assert.ok(migration.includes("char_length(content) between 1 and 20000"));
  assert.ok(migration.includes("enable row level security"));
  assert.ok(migration.includes("assistant_messages_request_role_unique"));
  assert.ok(migration.includes("foreign key (conversation_id, user_id)"));
  assert.ok(migration.includes("references public.assistant_conversations(id, user_id)"));
  assert.ok(migration.includes("created_at timestamptz not null default clock_timestamp()"));
});
