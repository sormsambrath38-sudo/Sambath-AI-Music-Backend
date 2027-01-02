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

function mergeAssistantConversationHistory(persistedMessages, fallbackMessages, limit = 12) {
  const normalizeList = value => (Array.isArray(value) ? value : [])
    .map(normalizeAssistantMessage)
    .filter(Boolean);
  const persisted = normalizeList(persistedMessages);
  const fallback = normalizeList(fallbackMessages);
  const boundedLimit = Number.isInteger(limit) ? Math.max(1, Math.min(20, limit)) : 12;

  if (!fallback.length) return persisted.slice(-boundedLimit);
  if (!persisted.length) return fallback.slice(-boundedLimit);

  // Trust browser history only when its beginning continues a contiguous suffix
  // of the persisted sequence. A single matching message anywhere is too weak:
  // stale or divergent client history could otherwise replace the DB context.
  const key = item => item.role + "\\u0000" + item.content;
  const minimumOverlap = Math.min(2, persisted.length);
  let hasOrderedOverlap = false;
  for (let overlap = persisted.length; overlap >= minimumOverlap; overlap -= 1) {
    const persistedSuffix = persisted.slice(-overlap);
    const matchesFallbackPrefix = persistedSuffix.every((item, index) => key(item) === key(fallback[index]));
    if (matchesFallbackPrefix) {
      hasOrderedOverlap = true;
      break;
    }
  }
  return (hasOrderedOverlap ? fallback : persisted).slice(-boundedLimit);
}

module.exports = {
  normalizeConversationTitle,
  normalizeConversationId,
  normalizeAssistantMessage,
  mergeAssistantConversationHistory,
  normalizeMessagePageSize
};
