"use strict";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeConversationTitle(value) {
  if (typeof value !== "string") return null;
  const title = value.trim().replace(/\s+/g, " ");
  return title.length >= 1 && title.length <= 120 ? title : null;
}

function normalizeConversationId(value) {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

function normalizeAssistantMessage(value) {
  if (!value || !["user", "assistant"].includes(value.role) || typeof value.content !== "string") return null;
  const content = value.content.trim();
  return content && content.length <= 20000 ? { role: value.role, content } : null;
}

function normalizeMessagePageSize(value, fallback = 50) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.max(1, Math.min(100, parsed)) : fallback;
}

module.exports = {
  normalizeConversationTitle,
  normalizeConversationId,
  normalizeAssistantMessage,
  normalizeMessagePageSize
};
