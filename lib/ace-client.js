"use strict";

function createAceClient({ baseUrl, apiKey = "", fetchImpl = globalThis.fetch, timeoutMs = 20000 }) {
  const normalizedBaseUrl = String(baseUrl || "").replace(/\/+$/, "");

  async function request(path, options = {}) {
    if (!normalizedBaseUrl) {
      const error = new Error("ACE_STEP_API_URL is not configured");
      error.code = "ACE_STEP_NOT_CONFIGURED";
      throw error;
    }

    if (typeof fetchImpl !== "function") {
      const error = new Error("This Node.js runtime does not provide fetch");
      error.code = "FETCH_UNAVAILABLE";
      throw error;
    }

    const normalizedPath = String(path || "");
    if (!normalizedPath.startsWith("/") || normalizedPath.startsWith("//")) {
      throw new Error("ACE-Step path must be an absolute path beginning with one slash");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response;

    try {
      response = await fetchImpl(normalizedBaseUrl + normalizedPath, {
        ...options,
        signal: options.signal || controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...(options.headers || {})
        }
      });
    } catch (cause) {
      const error = new Error(
        cause && cause.name === "AbortError"
          ? "ACE-Step request timed out"
          : "Could not connect to ACE-Step"
      );
      error.code = cause && cause.name === "AbortError" ? "ACE_STEP_TIMEOUT" : "ACE_STEP_NETWORK_ERROR";
      error.cause = cause;
      throw error;
    } finally {
      clearTimeout(timeout);
    }

    const responseText = await response.text();
    let data = null;

    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch {
        if (response.ok) {
          const error = new Error("ACE-Step returned a non-JSON response");
          error.code = "ACE_STEP_INVALID_RESPONSE";
          error.providerStatus = response.status;
          throw error;
        }
      }
    }

    if (!response.ok || (data && Number(data.code) >= 400)) {
      const providerMessage =
        data && (data.error || data.detail || data.message);
      const error = new Error(
        providerMessage ||
        (response.status === 404
          ? `ACE-Step endpoint not found (HTTP 404): verify ACE_STEP_API_URL points to the API server root and that this deployment exposes ${normalizedPath}`
          : `ACE-Step request failed (HTTP ${response.status})`)
      );
      error.code = response.status === 404 ? "ACE_STEP_ENDPOINT_NOT_FOUND" : "ACE_STEP_UPSTREAM_ERROR";
      error.providerStatus = response.status;
      throw error;
    }

    if (!data || typeof data !== "object") {
      const error = new Error("ACE-Step returned an empty or invalid response");
      error.code = "ACE_STEP_INVALID_RESPONSE";
      error.providerStatus = response.status;
      throw error;
    }

    return data;
  }

  return { request };
}

module.exports = { createAceClient };
