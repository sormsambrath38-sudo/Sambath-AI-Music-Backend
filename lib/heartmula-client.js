"use strict";

const DEFAULT_BASE_URL = "https://api.heartmula.com";
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 90000;

function safeBaseUrl(value = DEFAULT_BASE_URL) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
    throw new TypeError("HeartMuLa API base URL must be a clean HTTPS URL.");
  }
  return url.toString().replace(/\/$/, "");
}

function requiredText(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(name + " must be a non-empty string.");
  }
  return value.trim();
}

function timeoutValue(value) {
  const n = Number(value ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isInteger(n) || n < 1000 || n > MAX_TIMEOUT_MS) {
    throw new TypeError("timeoutMs must be between 1000 and 90000.");
  }
  return n;
}

function extractTaskId(payload) {
  const candidates = [
    payload?.task_id,
    payload?.id,
    payload?.task?.task_id,
    payload?.task?.id,
    payload?.data?.task_id,
    payload?.data?.id,
    payload?.data?.task?.task_id,
    payload?.data?.task?.id
  ];
  const taskId = candidates.find(value => typeof value === "string" && value.trim());
  if (!taskId) throw new Error("HeartMuLa response did not contain a task ID.");
  return taskId.trim();
}

function createHeartMuLaClient(options = {}) {
  const apiKey = requiredText(options.apiKey, "apiKey");
  if (/[\u2022\u2026]/u.test(apiKey)) {
    throw new TypeError("HeartMuLa API key appears masked or truncated. Copy the full key from the provider dashboard.");
  }
  const baseUrl = safeBaseUrl(options.baseUrl || DEFAULT_BASE_URL);
  const timeoutMs = timeoutValue(options.timeoutMs);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");

  async function request(path, init = {}, responseMode = "json") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(baseUrl + path, {
        ...init,
        headers: {
          Accept: responseMode === "buffer" ? "audio/mpeg, application/octet-stream" : "application/json",
          Authorization: "Bearer " + apiKey,
          ...(init.headers || {})
        },
        signal: controller.signal
      });
      if (!response.ok) {
        // Do not forward provider response bodies: they may contain sensitive details.
        const error = new Error("HeartMuLa API request failed with HTTP " + response.status + ".");
        error.status = response.status;
        throw error;
      }
      if (responseMode === "buffer") {
        const arrayBuffer = await response.arrayBuffer();
        return Buffer.from(arrayBuffer);
      }
      return await response.json();
    } catch (error) {
      if (error?.name === "AbortError") {
        const timeoutError = new Error("HeartMuLa API request timed out.");
        timeoutError.code = "HEARTMULA_TIMEOUT";
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    getAccount() {
      return request("/v1/me", { method: "GET" });
    },
    async generateSong(input = {}) {
      const idempotencyKey = requiredText(input.idempotencyKey, "idempotencyKey");
      const model = requiredText(input.model || "heartmula-v1", "model");
      const style = requiredText(input.style, "style");
      const lyrics = requiredText(input.lyrics, "lyrics");
      const body = { model, style, lyrics };
      if (input.title != null) body.title = requiredText(input.title, "title");
      if (input.duration != null) { const duration = Number(input.duration); if (!Number.isInteger(duration) || duration < 10 || duration > 360) throw new TypeError("duration must be an integer between 10 and 360 seconds."); body.duration = duration; }
      return request("/v1/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey
        },
        body: JSON.stringify(body)
      });
    },
    getTask(taskId) {
      return request("/v1/tasks/" + encodeURIComponent(requiredText(taskId, "taskId")), { method: "GET" });
    },
    getTaskContent(taskId, output = 0) {
      const index = Number(output);
      if (!Number.isInteger(index) || index < 0 || index > 20) throw new TypeError("output must be a non-negative output index.");
      const suffix = index === 0 ? "" : "?output=" + index;
      return request("/v1/tasks/" + encodeURIComponent(requiredText(taskId, "taskId")) + "/content" + suffix, { method: "GET" }, "buffer");
    }
  });
}

module.exports = {
  DEFAULT_BASE_URL,
  createHeartMuLaClient,
  extractTaskId,
  safeBaseUrl
};
