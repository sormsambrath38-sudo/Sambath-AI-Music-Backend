"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createPayWayRouter } = require("../lib/aba-payway-routes");

async function withServer(handler) {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/payments/aba", createPayWayRouter({
    express,
    supabase: {},
    requireAuth: (req, res, next) => {
      req.user = { id: "11111111-1111-4111-8111-111111111111", email: "test@example.com" };
      next();
    },
    env: {
      ABA_PAYWAY_ENVIRONMENT: "sandbox",
      ABA_PAYWAY_MERCHANT_ID: "sandbox-merchant",
      ABA_PAYWAY_API_KEY: "sandbox-test-key",
      ABA_PAYWAY_CALLBACK_URL: "https://example.test/api/v1/payments/aba/callback"
    },
    fetchImpl: async () => {
      throw new Error("Unexpected network call in route unit test");
    }
  }));
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const address = server.address();
    await handler("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("create payment rejects an invalid package id before any database or ABA request", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/v1/payments/aba/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ package_id: "not-a-uuid" })
    });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(body.code, "INVALID_PACKAGE");
  });
});

test("callback rejects an invalid signature", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/v1/payments/aba/callback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-PAYWAY-HMAC-SHA512": "invalid-signature"
      },
      body: JSON.stringify({ tran_id: "SB123", status: "0" })
    });
    const body = await response.json();
    assert.equal(response.status, 401);
    assert.equal(body.error, "Invalid callback signature");
  });
});


test("ABA Check Transaction nested data approves only a fully verified USD payment", () => {
  const {
    isPaidResult,
    pickVerifiedAmount,
    pickVerifiedCurrency
  } = require("../lib/aba-payway-routes");
  const response = {
    data: {
      payment_status_code: 0,
      payment_status: "APPROVED",
      payment_amount: 12.5,
      payment_currency: "USD",
      original_amount: 12.5,
      original_currency: "USD"
    },
    status: { code: "00", message: "Success!" }
  };
  assert.equal(isPaidResult(response), true);
  assert.equal(pickVerifiedAmount(response), 12.5);
  assert.equal(pickVerifiedCurrency(response), "USD");
});

test("ABA Check Transaction settlement metadata is read from nested response.data", () => {
  const { getVerifiedTransactionDetails } = require("../lib/aba-payway-routes");
  const response = {
    data: {
      payment_status_code: 0,
      payment_status: "APPROVED",
      transaction_id: "provider-tx-123",
      bank_ref: "bank-ref-456",
      apv: "approval-789"
    },
    status: { code: "00", message: "Success!" }
  };
  assert.deepEqual(getVerifiedTransactionDetails(response), {
    status: "APPROVED",
    transactionId: "provider-tx-123",
    reference: "bank-ref-456"
  });

  const pending = { data: { payment_status: "PENDING", payment_status_code: 2 } };
  assert.deepEqual(getVerifiedTransactionDetails(pending), {
    status: "PENDING",
    transactionId: null,
    reference: null
  });
});

test("ABA Check Transaction nested pending or non-USD results cannot be treated as a paid USD top-up", () => {
  const {
    isPaidResult,
    pickVerifiedAmount,
    pickVerifiedCurrency
  } = require("../lib/aba-payway-routes");
  const pending = {
    data: {
      payment_status_code: 2,
      payment_status: "PENDING",
      payment_amount: 0,
      payment_currency: ""
    },
    status: { code: "00", message: "Success!" }
  };
  assert.equal(isPaidResult(pending), false);
  assert.equal(pickVerifiedAmount(pending), null);
  assert.equal(pickVerifiedCurrency(pending), "");

  const khrPaid = {
    data: {
      payment_status_code: 0,
      payment_status: "APPROVED",
      payment_amount: 50000,
      payment_currency: "KHR"
    }
  };
  assert.equal(isPaidResult(khrPaid), true);
  assert.equal(pickVerifiedCurrency(khrPaid), "KHR");
});
