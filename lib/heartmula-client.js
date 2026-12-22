"use strict";

class HeartMuLaClientError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "HeartMuLaClientError";
    this.status = Number.isInteger(options.status) ? options.status : null;
    this.code = typeof options.code === "string" ? options.code : "HEARTMULA_REQUEST_FAILED";
    this.acceptanceUnknown = options.acceptanceUnknown === true;
    this.retryAfter = options.retryAfter || null;
  }
}

function createHeartMuLaClient(options = {}) {
  const baseUrl = String(options.baseUrl || "https://api.heartmula.com").replace(/\/+$/, "");
  const apiKey = String(options.apiKey || "").trim();
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Math.min(90000, Math.max(5000, Number(options.timeoutMs) || 45000));

  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required");

  async function request(path, requestOptions = {}) {
    if (!apiKey) {
      throw new HeartMuLaClientError("HeartMuLa API key is not configured.", {
        code: "HEARTMULA_NOT_CONFIGURED"
      });
    }
    if (typeof path !== "string" || !path.startsWith("/v1/") || path.includes("..")) {
      throw new TypeError("Invalid HeartMuLa API path");
    }

    const method = String(requestOptions.method || "GET").toUpperCase();
    const headers = { Authorization: "Bearer " + apiKey };
    let body;
    if (requestOptions.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(requestOptions.body);
    }
    if (requestOptions.idempotencyKey) {
      headers["Idempotency-Key"] = requestOptions.idempotencyKey;
    }

    let response;
    try {
      response = await fetchImpl(baseUrl + path, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      throw new HeartMuLaClientError("HeartMuLa connection outcome is unknown. Retry the same request with the same idempotency key.", {
        code: "HEARTMULA_CONNECTION_UNKNOWN",
        acceptanceUnknown: method === "POST"
      });
    }

    if (requestOptions.responseType === "buffer") {
      if (!response.ok) {
        let errorBody = {};
        try { errorBody = await response.json(); } catch (_) {}
        const detail = errorBody?.error?.message || errorBody?.message || "HeartMuLa audio download failed.";
        throw new HeartMuLaClientError(String(detail).slice(0, 300), {
          status: response.status,
          code: errorBody?.error?.code || errorBody?.code || "HEARTMULA_DOWNLOAD_FAILED",
          acceptanceUnknown: false,
          retryAfter: response.headers?.get?.("retry-after")
        });
      }
      return {
        buffer: Buffer.from(await response.arrayBuffer()),
        contentType: String(response.headers?.get?.("content-type") || "").split(";")[0].toLowerCase()
      };
    }

    let responseBody;
    try {
      responseBody = await response.json();
    } catch (_) {
      throw new HeartMuLaClientError("HeartMuLa returned an unreadable response.", {
        status: response.status,
        code: "HEARTMULA_INVALID_RESPONSE",
        acceptanceUnknown: method === "POST" && response.status >= 500
      });
    }

    if (!response.ok || responseBody?.ok === false) {
      const detail = responseBody?.error?.message || responseBody?.message || "HeartMuLa request failed.";
      throw new HeartMuLaClientError(String(detail).slice(0, 300), {
        status: response.status,
        code: responseBody?.error?.code || responseBody?.code || "HEARTMULA_REQUEST_FAILED",
        acceptanceUnknown: method === "POST" && (response.status >= 500 || response.status === 409),
        retryAfter: response.headers?.get?.("retry-after")
      });
    }

    return responseBody?.data ?? responseBody;
  }

  return Object.freeze({
    request,
    submitSong: async (input) => {
      const title = String(input?.title || "").trim();
      const lyrics = String(input?.lyrics || "");
      const style = String(input?.style || "").trim();
      const duration = Number(input?.duration);
      const idempotencyKey = String(input?.idempotencyKey || "");
      if (!title || title.length > 120) throw new TypeError("title must be 1–120 characters");
      if (!lyrics.trim() || lyrics.length > 12000) throw new TypeError("lyrics must be 1–12000 characters");
      if (!style || style.length > 2000) throw new TypeError("style must be 1–2000 characters");
      if (!Number.isInteger(duration) || duration < 10 || duration > 360) throw new TypeError("duration must be an integer between 10 and 360 seconds");
      if (!/^[\x21-\x7E]{1,128}$/.test(idempotencyKey)) throw new TypeError("A visible ASCII idempotency key of 1–128 characters is required");
      return request("/v1/generate", {
        method: "POST",
        idempotencyKey,
        body: { model: "heartmula-v1", title, style, lyrics, duration }
      });
    },
    getTask: async (taskId) => {
      if (typeof taskId !== "string" || !/^mg_[A-Za-z0-9_-]+$/.test(taskId)) throw new TypeError("Invalid HeartMuLa task ID");
      return request("/v1/tasks/" + encodeURIComponent(taskId));
    },
    downloadAudio: async (taskId) => {
      if (typeof taskId !== "string" || !/^mg_[A-Za-z0-9_-]+$/.test(taskId)) throw new TypeError("Invalid HeartMuLa task ID");
      return request("/v1/tasks/" + encodeURIComponent(taskId) + "/content", { responseType: "buffer" });
    }
  });
}

function buildHeartMuLaStyle(input = {}) {
  const parts = [
    String(input.musicStyle || "").trim(),
    String(input.songDescription || "").trim(),
    String(input.mood || "").trim() ? String(input.mood).trim() + " emotional mood" : "",
    String(input.vocalDirection || "").trim(),
    String(input.languageLabel || "").trim() ? "Lyrics language: " + String(input.languageLabel).trim() : "",
    Number.isInteger(Number(input.tempo)) ? "Tempo " + Number(input.tempo) + " BPM" : ""
  ].filter(Boolean);
  const style = parts.join(", ").slice(0, 2000).trim();
  if (!style) throw new TypeError("A non-empty music style is required");
  return style;
}

module.exports = { HeartMuLaClientError, createHeartMuLaClient, buildHeartMuLaStyle };
