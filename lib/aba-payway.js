"use strict";

const crypto = require("node:crypto");

const SANDBOX_BASE_URL = "https://checkout-sandbox.payway.com.kh";
const PURCHASE_ENDPOINT = "/api/payment-gateway/v1/payments/purchase";
const CHECK_TRANSACTION_ENDPOINT = "/api/payment-gateway/v1/payments/check-transaction-2";

// ABA PayWay's documented purchase-hash field order. Keep empty optional
// fields in the canonical sequence so the exact submitted field set is signed.
const PURCHASE_HASH_FIELDS = Object.freeze([
  "req_time",
  "merchant_id",
  "tran_id",
  "amount",
  "items",
  "shipping",
  "firstname",
  "lastname",
  "email",
  "phone",
  "type",
  "payment_option",
  "return_url",
  "cancel_url",
  "continue_success_url",
  "return_deeplink",
  "currency",
  "custom_fields",
  "return_params",
  "payout",
  "lifetime",
  "additional_params",
  "google_pay_token",
  "skip_success_page",
  "credit_narration",
  "debit_narration"
]);

function asString(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function hmacSha512Base64(value, secret) {
  if (typeof secret !== "string" || !secret.trim()) {
    throw new Error("ABA PayWay API key is not configured");
  }
  return crypto.createHmac("sha512", secret).update(value, "utf8").digest("base64");
}

function buildPurchaseHashInput(fields) {
  return PURCHASE_HASH_FIELDS.map((key) => asString(fields[key])).join("");
}

function createPurchaseHash(fields, apiKey) {
  return hmacSha512Base64(buildPurchaseHashInput(fields), apiKey);
}

function buildTransactionCheckHashInput({ req_time, merchant_id, tran_id }) {
  return asString(req_time) + asString(merchant_id) + asString(tran_id);
}

function createTransactionCheckHash(fields, apiKey) {
  return hmacSha512Base64(buildTransactionCheckHashInput(fields), apiKey);
}

function buildCallbackHashInput(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Invalid ABA PayWay callback payload");
  }
  return Object.keys(payload)
    .sort()
    .map((key) => asString(payload[key]))
    .join("");
}

function createCallbackSignature(payload, apiKey) {
  return hmacSha512Base64(buildCallbackHashInput(payload), apiKey);
}

function safeSignatureEqual(expected, received) {
  if (typeof expected !== "string" || typeof received !== "string") return false;
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(received, "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function verifyCallbackSignature(payload, receivedSignature, apiKey) {
  if (typeof receivedSignature !== "string" || !receivedSignature.trim()) return false;
  const expected = createCallbackSignature(payload, apiKey);
  return safeSignatureEqual(expected, receivedSignature.trim());
}

function formatPayWayRequestTime(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new Error("Invalid request time");
  }
  const pad = (value) => String(value).padStart(2, "0");
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

function readSandboxConfig(env = process.env) {
  const merchantId = String(env.ABA_PAYWAY_MERCHANT_ID || "").trim();
  const apiKey = String(env.ABA_PAYWAY_API_KEY || "").trim();
  const environment = String(env.ABA_PAYWAY_ENVIRONMENT || "sandbox").trim().toLowerCase();

  if (environment !== "sandbox") {
    throw new Error("This integration build is sandbox-only; production PayWay is disabled");
  }

  return {
    merchantId,
    apiKey,
    baseUrl: SANDBOX_BASE_URL,
    configured: Boolean(merchantId && apiKey)
  };
}

function createAbaPayWayClient({
  merchantId,
  apiKey,
  baseUrl = SANDBOX_BASE_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!merchantId || !apiKey) throw new Error("ABA PayWay sandbox credentials are not configured");
  if (baseUrl !== SANDBOX_BASE_URL) {
    throw new Error("Only the official ABA PayWay sandbox endpoint is enabled in this build");
  }
  if (typeof fetchImpl !== "function") throw new Error("Fetch is not available");

  return {
    async createPurchase(fields) {
      const payload = {};
      for (const key of PURCHASE_HASH_FIELDS) payload[key] = asString(fields?.[key]);
      // These presentation fields are sent to PayWay but are not part of its documented HMAC input.
      for (const key of ["view_type", "payment_gate"]) {
        if (fields?.[key] !== undefined && fields?.[key] !== null) payload[key] = asString(fields[key]);
      }
      payload.merchant_id = String(merchantId);
      if (!payload.req_time || !payload.tran_id || !payload.amount || !payload.currency) {
        throw new Error("Missing required ABA PayWay purchase fields");
      }
      payload.hash = createPurchaseHash(payload, apiKey);

      const form = new FormData();
      for (const [key, value] of Object.entries(payload)) form.append(key, value);

      const response = await fetchImpl(baseUrl + PURCHASE_ENDPOINT, {
        method: "POST",
        body: form,
        headers: { Accept: "text/html, application/json" }
      });
      const body = await response.text();
      if (!response.ok) {
        const error = new Error("ABA PayWay sandbox purchase request failed");
        error.status = response.status;
        throw error;
      }
      return { status: response.status, body, contentType: response.headers?.get?.("content-type") || "" };
    },

    async checkTransaction({ req_time, tran_id }) {
      if (!req_time || !tran_id) throw new Error("Missing ABA PayWay transaction-check fields");
      const payload = {
        req_time: String(req_time),
        merchant_id: String(merchantId),
        tran_id: String(tran_id)
      };
      payload.hash = createTransactionCheckHash(payload, apiKey);

      const response = await fetchImpl(baseUrl + CHECK_TRANSACTION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || typeof body !== "object") {
        const error = new Error("ABA PayWay sandbox transaction verification failed");
        error.status = response.status;
        throw error;
      }
      return body;
    }
  };
}

module.exports = {
  SANDBOX_BASE_URL,
  PURCHASE_ENDPOINT,
  CHECK_TRANSACTION_ENDPOINT,
  PURCHASE_HASH_FIELDS,
  buildPurchaseHashInput,
  createPurchaseHash,
  buildTransactionCheckHashInput,
  createTransactionCheckHash,
  buildCallbackHashInput,
  createCallbackSignature,
  verifyCallbackSignature,
  formatPayWayRequestTime,
  readSandboxConfig,
  createAbaPayWayClient
};
