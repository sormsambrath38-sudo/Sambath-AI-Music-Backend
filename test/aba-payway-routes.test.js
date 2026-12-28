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
