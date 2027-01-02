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

  // Browser history can contain a recent exchange that failed to persist.
  // Reuse it only when it overlaps this owned conversation's DB history;
  // otherwise keep the database sequence authoritative.
  const key = item => item.role + "\\u0000" + item.content;
  const persistedKeys = new Set(persisted.map(key));
  const hasOverlap = fallback.some(item => persistedKeys.has(key(item)));
  return (hasOverlap ? fallback : persisted).slice(-boundedLimit);
}

module.exports = {
  normalizeConversationTitle,
  normalizeConversationId,
  normalizeAssistantMessage,
  mergeAssistantConversationHistory,
  normalizeMessagePageSize
};
