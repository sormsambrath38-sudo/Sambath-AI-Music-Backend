"use strict";

// Bound prompt size before every provider call. A conservative two-characters-per-token
// estimate is used because Khmer and mixed-language text can tokenize less efficiently
// than English. Keep the system instruction and latest user request; trim old context first.
const MAX_INPUT_CHARS = 5200;
const MAX_SYSTEM_CHARS = 3600;
const MAX_HISTORY_CHARS = 400;
const MAX_LATEST_USER_CHARS = 1200;

let providerCooldownUntil = 0;

function parseProviderResetSeconds(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const input = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(input)) return Math.max(0, Math.ceil(Number(input)));
  const units = [...input.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/gi)];
  if (!units.length || units.map(match => match[0]).join("") !== input) return null;
  const milliseconds = units.reduce((sum, match) => sum + Number(match[1]) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[match[2].toLowerCase()]), 0);
  return Math.max(0, Math.ceil(milliseconds / 1000));
}
function getAssistantProviderCooldownSeconds(now = Date.now()) {
  return Math.max(0, Math.ceil((providerCooldownUntil - now) / 1000));
}

function compactAssistantMessages(messages) {
  const source = Array.isArray(messages) ? messages : [];
  const system = source.find(item => item?.role === "system");
  const nonSystem = source.filter(item => item?.role !== "system");
  const latestUserIndex = nonSystem.map(item => item?.role).lastIndexOf("user");
  const latestUser = latestUserIndex >= 0 ? nonSystem[latestUserIndex] : null;
  const history = nonSystem.filter((item, index) => index !== latestUserIndex);
  const compactText = (value, limit, fromEnd = false) => {
    const text = typeof value === "string" ? value : "";
    if (text.length <= limit) return text;
    if (limit <= 34) return fromEnd ? text.slice(-limit) : text.slice(0, limit);
    return fromEnd ? "…[earlier context omitted]…\\n" + text.slice(-(limit - 34)) : text.slice(0, limit - 30) + "\\n…[context shortened]";
  };
  const systemContent = compactText(system?.content, MAX_SYSTEM_CHARS);
  const latestContent = compactText(latestUser?.content, MAX_LATEST_USER_CHARS, true);
  const historyBudget = Math.max(0, MAX_INPUT_CHARS - systemContent.length - latestContent.length);
  let remaining = Math.min(MAX_HISTORY_CHARS, historyBudget);
  const compactHistory = [];
  for (let index = history.length - 1; index >= 0 && remaining > 0 && compactHistory.length === 0; index -= 1) {
    const item = history[index];
    const content = compactText(item?.content, remaining, true);
    if (content) {
      compactHistory.unshift({ role: item.role, content });
      remaining -= content.length;
    }
  }
  const result = [];
  if (system) result.push({ role: "system", content: systemContent });
  result.push(...compactHistory);
  if (latestUser) result.push({ role: "user", content: latestContent });
  return result;
}

function extractAnswer(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim().slice(0, 20000);
  if (Array.isArray(content)) {
    return content.map(part => typeof part?.text === "string" ? part.text : "").join("\n").trim().slice(0, 20000);
  }
  return "";
}

async function executeAssistantProviderRequest(options) {
  const {
    providerUrl, apiKey, model, timeoutMs, messages, action, supabase, reservation,
    fetchImpl = fetch, settleBudget, releaseBudget, logger = console
  } = options;
  const boundedMessages = compactAssistantMessages(messages);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(providerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      // Keep the requested completion reservation modest to reduce token-per-minute
      // pressure on constrained provider tiers while preserving useful assistant replies.
      body: JSON.stringify({ model, reasoning_effort: "none", max_completion_tokens: 500, messages: boundedMessages }),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const providerError = payload?.error && typeof payload.error === "object" ? payload.error : {};
      const safeHeader = (name, maxLength = 120) => {
        const value = response.headers?.get?.(name);
        return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : undefined;
      };
      const retryAfterRaw = safeHeader("retry-after", 80);
      const retryAfterNumber = retryAfterRaw && /^\d+(?:\.\d+)?$/.test(retryAfterRaw)
        ? Number(retryAfterRaw)
        : null;
      const retryAfterDate = retryAfterRaw && retryAfterNumber === null ? Date.parse(retryAfterRaw) : NaN;
      const retryAfterSeconds = retryAfterNumber !== null
        ? Math.max(0, Math.ceil(retryAfterNumber))
        : Number.isFinite(retryAfterDate) ? Math.max(0, Math.ceil((retryAfterDate - Date.now()) / 1000))
          : parseProviderResetSeconds(safeHeader("x-ratelimit-reset-tokens", 80));
      const providerMessage = typeof providerError.message === "string" ? providerError.message.slice(0, 300) : undefined;
      const providerRequestId = safeHeader("x-request-id", 120) || safeHeader("request-id", 120);
      logger.error("[AI ASSISTANT] Provider returned HTTP", response.status, {
        type: typeof providerError.type === "string" ? providerError.type.slice(0, 80) : undefined,
        code: typeof providerError.code === "string" ? providerError.code.slice(0, 80) : undefined,
        param: typeof providerError.param === "string" ? providerError.param.slice(0, 80) : undefined,
        message: providerMessage,
        retryAfter: retryAfterRaw,
        rateLimitResetTokens: safeHeader("x-ratelimit-reset-tokens"),
        rateLimitResetRequests: safeHeader("x-ratelimit-reset-requests"),
        providerRequestId
      });
      if (response.status === 400 || response.status === 429) {
        // A provider 4xx rejection means no completion was accepted; release the
        // reservation so repeated rate-limit responses do not consume pilot budget.
        try {
          await releaseBudget(supabase, reservation);
        } catch (releaseError) {
          logger.error("[AI ASSISTANT] Rejected-request reservation release failed:", releaseError?.cause?.code || releaseError?.code || "UNKNOWN");
        }
      }
      if (response.status === 429) {
        const quotaExhausted = providerError.code === "insufficient_quota" || providerError.type === "insufficient_quota";
        const cooldownSeconds = !quotaExhausted
          ? (retryAfterSeconds !== null ? retryAfterSeconds : 30)
          : null;
        if (cooldownSeconds !== null) {
          providerCooldownUntil = Math.max(providerCooldownUntil, Date.now() + cooldownSeconds * 1000);
        }
        return {
          status: quotaExhausted ? 503 : 429,
          body: {
            ok: false,
            code: quotaExhausted ? "AI_ASSISTANT_QUOTA_EXHAUSTED" : "AI_ASSISTANT_RATE_LIMITED",
            ...(!quotaExhausted ? { retry_after_seconds: cooldownSeconds } : {}),
            error: quotaExhausted
              ? "The AI service account has reached its available quota. The service owner must review provider billing or limits."
              : "The AI service is temporarily at its token rate limit. Please wait before trying again."
          }
        };
      }
      return { status: 502, body: { ok: false, code: "AI_ASSISTANT_PROVIDER_ERROR", error: "The assistant could not complete this request." } };
    }

    const answer = extractAnswer(payload);
    if (!answer) {
      logger.error("[AI ASSISTANT] Provider returned no usable answer.");
      return { status: 502, body: { ok: false, code: "AI_ASSISTANT_EMPTY_RESPONSE", error: "The assistant did not return a result." } };
    }
    const usage = payload?.usage;
    const inputTokenValue = usage?.prompt_tokens ?? usage?.input_tokens;
    const outputTokenValue = usage?.completion_tokens ?? usage?.output_tokens;
    // Provider usage values must be actual non-negative integers. Do not coerce
    // null, empty strings, or other malformed values to zero and undercount spend.
    const inputTokens = inputTokenValue;
    const outputTokens = outputTokenValue;
    if (!Number.isSafeInteger(inputTokens) || inputTokens < 0 || !Number.isSafeInteger(outputTokens) || outputTokens < 0) {
      logger.error("[AI ASSISTANT] Usage metadata missing; reservation retained for reconciliation.");
      return { status: 200, body: { ok: true, answer, usage_pending: true } };
    }

    try {
      await settleBudget(supabase, reservation, { inputTokens, outputTokens, model, action });
    } catch (settlementError) {
      logger.error("[AI ASSISTANT] Usage settlement failed; reservation retained.");
      return { status: 200, body: { ok: true, answer, usage_pending: true } };
    }
    return { status: 200, body: { ok: true, answer, usage_recorded: true } };
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    logger.error("[AI ASSISTANT] Request outcome unknown; budget reservation retained for reconciliation:", timedOut ? "timeout" : (error?.message || "unknown error"));
    return {
      status: timedOut ? 504 : 502,
      body: {
        ok: false,
        code: timedOut ? "AI_ASSISTANT_TIMEOUT_RECONCILIATION_REQUIRED" : "AI_ASSISTANT_OUTCOME_UNKNOWN",
        usage_pending: true,
        error: timedOut ? "The assistant request timed out; its usage is being held for reconciliation." : "The assistant request outcome is uncertain; its usage is being held for reconciliation."
      }
    };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { compactAssistantMessages, executeAssistantProviderRequest, getAssistantProviderCooldownSeconds };
