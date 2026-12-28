"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SANDBOX_BASE_URL,
  PURCHASE_HASH_FIELDS,
  buildPurchaseHashInput,
  createPurchaseHash,
  createTransactionCheckHash,
  createCallbackSignature,
  verifyCallbackSignature,
  formatPayWayRequestTime,
  readSandboxConfig,
  createAbaPayWayClient
} = require("../lib/aba-payway");

const API_KEY = "sandbox-test-key";

test("purchase hash follows the documented field order and preserves empty optional fields", () => {
  const fields = {
    req_time: "20261228103000",
    merchant_id: "ec000002",
    tran_id: "TOPUP123456",
    amount: "1.00",
    currency: "USD",
    payment_option: "abapay_khqr"
  };
  const expected = PURCHASE_HASH_FIELDS.map((key) => fields[key] ?? "").join("");
  assert.equal(buildPurchaseHashInput(fields), expected);
  assert.equal(createPurchaseHash(fields, API_KEY).length > 20, true);
});

test("transaction check hash signs req_time + merchant_id + tran_id", () => {
  const fields = { req_time: "20261228103000", merchant_id: "ec000002", tran_id: "TOPUP123456" };
  const expected = require("node:crypto")
    .createHmac("sha512", API_KEY)
    .update("20261228103000ec000002TOPUP123456")
    .digest("base64");
  assert.equal(createTransactionCheckHash(fields, API_KEY), expected);
});

test("callback signature is verified and rejects tampering", () => {
  const payload = { tran_id: "TOPUP123456", status: "0", apv: "123456" };
  const signature = createCallbackSignature(payload, API_KEY);
  assert.equal(verifyCallbackSignature(payload, signature, API_KEY), true);
  assert.equal(verifyCallbackSignature({ ...payload, status: "1" }, signature, API_KEY), false);
  assert.equal(verifyCallbackSignature(payload, "", API_KEY), false);
});

test("request time is formatted in UTC", () => {
  assert.equal(formatPayWayRequestTime(new Date("2026-12-28T03:04:05.000Z")), "20261228030405");
});

test("sandbox configuration defaults to sandbox and rejects production mode", () => {
  const config = readSandboxConfig({
    ABA_PAYWAY_MERCHANT_ID: "ec000002",
    ABA_PAYWAY_API_KEY: API_KEY
  });
  assert.equal(config.baseUrl, SANDBOX_BASE_URL);
  assert.equal(config.configured, true);
  assert.throws(
    () => readSandboxConfig({
      ABA_PAYWAY_MERCHANT_ID: "live-id",
      ABA_PAYWAY_API_KEY: "live-key",
      ABA_PAYWAY_ENVIRONMENT: "production"
    }),
    /sandbox-only/
  );
});

test("purchase client sends multipart form data only to the official sandbox", async () => {
  let calledUrl = "";
  let capturedInit;
  const client = createAbaPayWayClient({
    merchantId: "ec000002",
    apiKey: API_KEY,
    fetchImpl: async (url, init) => {
      calledUrl = url;
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        headers: { get: () => "text/html" },
        text: async () => "<html>sandbox checkout</html>"
      };
    }
  });

  const result = await client.createPurchase({
    req_time: "20261228103000",
    tran_id: "TOPUP123456",
    amount: "1.00",
    currency: "USD",
    payment_option: "abapay_khqr"
  });

  assert.equal(calledUrl, SANDBOX_BASE_URL + "/api/payment-gateway/v1/payments/purchase");
  assert.equal(capturedInit.method, "POST");
  assert.equal(capturedInit.body instanceof FormData, true);
  assert.match(result.body, /sandbox checkout/);
});

test("client refuses non-sandbox base URLs", () => {
  assert.throws(
    () => createAbaPayWayClient({
      merchantId: "ec000002",
      apiKey: API_KEY,
      baseUrl: "https://checkout.payway.com.kh"
    }),
    /official ABA PayWay sandbox/
  );
});
