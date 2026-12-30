"use strict";

const crypto = require("node:crypto");
const {
  readSandboxConfig,
  createAbaPayWayClient,
  formatPayWayRequestTime,
  verifyCallbackSignature
} = require("./aba-payway");

function makeTransactionId() {
  return "SB" + crypto.randomBytes(9).toString("hex").toUpperCase();
}

function unwrapCheckTransactionResult(result) {
  // ABA Check Transaction returns the transaction fields under response.data.
  // Keep direct-object support for compatible mocks and provider response variants.
  return result?.data && typeof result.data === "object" && !Array.isArray(result.data)
    ? result.data
    : result;
}

function isPaidResult(result) {
  const verified = unwrapCheckTransactionResult(result);
  const status = String(verified?.payment_status ?? verified?.status ?? "").trim().toUpperCase();
  return status === "PAID" || status === "APPROVED" || status === "0" ||
    Number(verified?.payment_status_code) === 0;
}

function pickVerifiedAmount(result) {
  const verified = unwrapCheckTransactionResult(result);
  const raw = verified?.payment_amount ?? verified?.original_amount ?? verified?.total_amount;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Number(amount.toFixed(2));
}

function pickVerifiedCurrency(result) {
  const verified = unwrapCheckTransactionResult(result);
  return String(verified?.payment_currency ?? verified?.original_currency ?? verified?.currency ?? "").trim().toUpperCase();
}

function getVerifiedTransactionDetails(result) {
  const verified = unwrapCheckTransactionResult(result);
  return {
    status: String(verified?.payment_status ?? verified?.status ?? verified?.payment_status_code ?? "pending"),
    transactionId: verified?.transaction_id ? String(verified.transaction_id) : null,
    reference: verified?.bank_ref || verified?.apv || null
  };
}

function sanitizeCallbackPayload(payload) {
  const allowed = [
    "tran_id", "status", "apv", "return_params", "transaction_date",
    "bank_ref", "payment_amount", "payment_currency", "original_amount",
    "original_currency", "total_amount", "payment_type", "bank_name"
  ];
  const clean = {};
  for (const key of allowed) {
    if (payload[key] !== undefined && payload[key] !== null) clean[key] = payload[key];
  }
  return clean;
}

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + stableJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

function createPayWayRouter({ express, supabase, requireAuth, env = process.env, fetchImpl = globalThis.fetch }) {
  const router = express.Router();

  function getClient() {
    const config = readSandboxConfig(env);
    if (!config.configured) {
      const error = new Error("ABA PayWay Sandbox credentials are not configured");
      error.code = "PAYWAY_NOT_CONFIGURED";
      throw error;
    }
    return {
      config,
      client: createAbaPayWayClient({
        merchantId: config.merchantId,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        fetchImpl
      })
    };
  }

  async function settleIfPaid(payment, result) {
    const verifiedDetails = getVerifiedTransactionDetails(result);
    if (!isPaidResult(result)) {
      return { paid: false, status: verifiedDetails.status };
    }

    const amount = pickVerifiedAmount(result);
    const currency = pickVerifiedCurrency(result);
    if (amount === null || currency !== "USD") {
      throw new Error("ABA Check Transaction response did not contain a valid USD payment amount");
    }

    const { data, error } = await supabase.rpc("settle_payway_credit_topup", {
      p_payment_id: payment.id,
      p_provider_transaction_id: verifiedDetails.transactionId,
      p_verified_amount: amount,
      p_verified_currency: currency,
      p_provider_status: verifiedDetails.status,
      p_provider_reference: verifiedDetails.reference
    });
    if (error) throw error;
    return { paid: true, settlement: data };
  }

  async function verifyPayment(payment) {
    const { client } = getClient();
    const check = await client.checkTransaction({
      req_time: formatPayWayRequestTime(),
      tran_id: payment.merchant_transaction_id
    });
    return settleIfPaid(payment, check);
  }

  router.post("/create", requireAuth, async (req, res) => {
    let paymentId = null;
    try {
      const { client, config } = getClient();
      const packageId = typeof req.body?.package_id === "string" ? req.body.package_id.trim() : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(packageId)) {
        return res.status(400).json({ ok: false, code: "INVALID_PACKAGE", error: "Choose a valid Credit Package." });
      }

      const { data: creditPackage, error: packageError } = await supabase
        .from("credit_packages")
        .select("id,code,display_name,credits,amount,currency,is_active")
        .eq("id", packageId)
        .eq("is_active", true)
        .maybeSingle();

      if (packageError) throw packageError;
      if (!creditPackage || creditPackage.currency !== "USD" ||
          !Number.isSafeInteger(Number(creditPackage.credits)) || Number(creditPackage.credits) <= 0) {
        return res.status(404).json({ ok: false, code: "PACKAGE_UNAVAILABLE", error: "This USD Credit Package is not available." });
      }

      const callbackUrl = String(env.ABA_PAYWAY_CALLBACK_URL || "").trim();
      const androidScheme = String(env.ABA_PAYWAY_ANDROID_SCHEME || "").trim();
      const iosScheme = String(env.ABA_PAYWAY_IOS_SCHEME || "").trim();
      if (!callbackUrl || !/^https:\/\//i.test(callbackUrl)) {
        return res.status(503).json({ ok: false, code: "PAYWAY_CALLBACK_URL_MISSING", error: "ABA PayWay callback URL is not configured." });
      }
      if (!androidScheme || !iosScheme || !/^[a-z][a-z0-9+.-]*:\/\//i.test(androidScheme) || !/^[a-z][a-z0-9+.-]*:\/\//i.test(iosScheme)) {
        return res.status(503).json({ ok: false, code: "PAYWAY_RETURN_SCHEMES_MISSING", error: "ABA PayWay Android and iOS return schemes must be configured before mobile checkout." });
      }
      const encodedCallbackUrl = Buffer.from(callbackUrl, "utf8").toString("base64");
      const returnDeepLink = Buffer.from(JSON.stringify({ ios_scheme: iosScheme, android_scheme: androidScheme }), "utf8").toString("base64");

      const merchantTransactionId = makeTransactionId();
      const amount = Number(Number(creditPackage.amount).toFixed(2));
      const { data: payment, error: insertError } = await supabase
        .from("payment_transactions")
        .insert({
          user_id: req.user.id,
          provider: "aba_payway",
          merchant_transaction_id: merchantTransactionId,
          amount,
          currency: "USD",
          status: "pending",
          payment_purpose: "credit_topup",
          credit_package_id: creditPackage.id,
          credit_type: "generation",
          credits_granted: Number(creditPackage.credits),
          package_code_snapshot: creditPackage.code,
          package_name_snapshot: creditPackage.display_name
        })
        .select("id,merchant_transaction_id,amount,currency,status,credits_granted")
        .single();

      if (insertError) throw insertError;
      paymentId = payment.id;

      let purchase;
      try {
        purchase = await client.createPurchase({
          req_time: formatPayWayRequestTime(),
          tran_id: merchantTransactionId,
          amount: amount.toFixed(2),
          items: "",
          shipping: "0.00",
          firstname: "",
          lastname: "",
          email: String(req.user.email || ""),
          phone: "",
          type: "purchase",
          payment_option: "abapay_khqr",
          return_url: encodedCallbackUrl,
          cancel_url: String(env.ABA_PAYWAY_CANCEL_URL || env.ABA_PAYWAY_SUCCESS_URL || ""),
          continue_success_url: String(env.ABA_PAYWAY_SUCCESS_URL || ""),
          return_deeplink: returnDeepLink,
          view_type: "hosted_view",
          currency: "USD"
        });
      } catch (purchaseError) {
        await supabase.from("payment_transactions")
          .update({ status: "failed", failure_code: "payway_purchase_failed", updated_at: new Date().toISOString() })
          .eq("id", payment.id)
          .eq("status", "pending");
        throw purchaseError;
      }

      return res.status(201).json({
        ok: true,
        payment: {
          id: payment.id,
          merchant_transaction_id: merchantTransactionId,
          amount,
          currency: "USD",
          status: "pending",
          credits: Number(creditPackage.credits)
        },
        checkout_html: purchase.body,
        checkout_content_type: purchase.contentType || "text/html"
      });
    } catch (error) {
      console.error("[ABA PAYWAY CREATE]", error?.message || "unknown error");
      const status = error?.code === "PAYWAY_NOT_CONFIGURED" ? 503 : 500;
      return res.status(status).json({ ok: false, code: error?.code || "PAYWAY_CREATE_FAILED", error: "Could not start ABA PayWay Sandbox checkout." });
    }
  });

  router.post("/callback", async (req, res) => {
    try {
      const { config } = getClient();
      const payload = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : null;
      if (!payload) return res.status(400).json({ ok: false });
      const signature = req.get("X-PAYWAY-HMAC-SHA512") || "";
      if (!verifyCallbackSignature(payload, signature, config.apiKey)) {
        return res.status(401).json({ ok: false, error: "Invalid callback signature" });
      }

      const merchantTransactionId = String(payload.tran_id || "").trim();
      if (!merchantTransactionId) return res.status(400).json({ ok: false });

      const safePayload = sanitizeCallbackPayload(payload);
      const eventKey = "aba:" + merchantTransactionId + ":" +
        crypto.createHash("sha256").update(stableJson(safePayload)).digest("hex");

      const { error: eventError } = await supabase.from("payway_webhook_events").insert({
        provider_event_key: eventKey,
        event_type: "payment_callback",
        merchant_transaction_id: merchantTransactionId,
        payload: safePayload,
        processing_status: "verified"
      });
      if (eventError && eventError.code !== "23505") throw eventError;

      if (String(payload.status) !== "0") {
        if (!eventError) {
          await supabase.from("payway_webhook_events")
            .update({ processing_status: "rejected", processed_at: new Date().toISOString() })
            .eq("provider_event_key", eventKey);
        }
        return res.status(200).json({ ok: true, received: true, paid: false });
      }

      const { data: payment, error: paymentError } = await supabase
        .from("payment_transactions")
        .select("id,user_id,merchant_transaction_id,amount,currency,status,payment_purpose,credits_granted")
        .eq("merchant_transaction_id", merchantTransactionId)
        .maybeSingle();
      if (paymentError) throw paymentError;
      if (!payment) return res.status(404).json({ ok: false, error: "Payment not found" });

      const result = await verifyPayment(payment);
      await supabase.from("payway_webhook_events")
        .update({
          processing_status: result.paid ? "processed" : "retry",
          processed_at: result.paid ? new Date().toISOString() : null,
          error_message: result.paid ? null : "Awaiting confirmed payment status"
        })
        .eq("provider_event_key", eventKey);

      return res.status(200).json({ ok: true, received: true, paid: result.paid });
    } catch (error) {
      console.error("[ABA PAYWAY CALLBACK]", error?.message || "unknown error");
      return res.status(500).json({ ok: false, error: "Callback processing will be retried." });
    }
  });

  router.get("/:paymentId/status", requireAuth, async (req, res) => {
    try {
      const paymentId = String(req.params.paymentId || "");
      const { data: payment, error } = await supabase
        .from("payment_transactions")
        .select("id,user_id,merchant_transaction_id,amount,currency,status,payment_purpose,credits_granted,paid_at")
        .eq("id", paymentId)
        .eq("user_id", req.user.id)
        .eq("payment_purpose", "credit_topup")
        .maybeSingle();
      if (error) throw error;
      if (!payment) return res.status(404).json({ ok: false, error: "Payment not found." });

      let verification = null;
      if (payment.status === "pending") verification = await verifyPayment(payment);

      const { data: refreshed, error: refreshError } = await supabase
        .from("payment_transactions")
        .select("id,merchant_transaction_id,amount,currency,status,credits_granted,paid_at")
        .eq("id", payment.id)
        .single();
      if (refreshError) throw refreshError;

      return res.json({
        ok: true,
        payment: refreshed,
        credits_granted: refreshed.status === "succeeded" ? Number(refreshed.credits_granted) : 0,
        verification
      });
    } catch (error) {
      console.error("[ABA PAYWAY STATUS]", error?.message || "unknown error");
      return res.status(500).json({ ok: false, error: "Could not verify payment status." });
    }
  });

  return router;
}

module.exports = {
  createPayWayRouter,
  unwrapCheckTransactionResult,
  isPaidResult,
  pickVerifiedAmount,
  pickVerifiedCurrency,
  getVerifiedTransactionDetails
};
