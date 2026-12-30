"use strict";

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
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(providerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify({ model, reasoning_effort: "none", max_completion_tokens: 1800, messages }),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const providerError = payload?.error && typeof payload.error === "object" ? payload.error : {};
      logger.error("[AI ASSISTANT] Provider returned HTTP", response.status, {
        type: typeof providerError.type === "string" ? providerError.type.slice(0, 80) : undefined,
        code: typeof providerError.code === "string" ? providerError.code.slice(0, 80) : undefined,
        param: typeof providerError.param === "string" ? providerError.param.slice(0, 80) : undefined
      });
      if (response.status === 429 && providerError.code === "rate_limit_exceeded") {
        // Keep the reservation for reconciliation: the provider rejected the request,
        // but the billing outcome is not assumed from a rate-limit response alone.
        return {
          status: 429,
          body: {
            ok: false,
            code: "AI_ASSISTANT_PROVIDER_RATE_LIMIT",
            error: "The AI provider is temporarily rate-limited. Please wait before trying again."
          }
        };
      }
      if (response.status === 400) {
        try {
          await releaseBudget(supabase, reservation);
        } catch (releaseError) {
          logger.error("[AI ASSISTANT] Rejected-request reservation release failed:", releaseError?.cause?.code || releaseError?.code || "UNKNOWN");
        }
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

module.exports = { executeAssistantProviderRequest };
