"use strict";

const {
  canonicalGenerationInput,
  generationFingerprint,
  idempotencyKey,
  normalizeHeartMuLaAcceptance
} = require("./heartmula-generation");

function providerErrorIsDefinitive(error) {
  const status = Number(error?.status);
  // A 4xx response means the provider rejected the request. Timeouts,
  // network errors, and 5xx responses are ambiguous and must not release funds.
  return Number.isInteger(status) && status >= 400 && status < 500;
}

function requireMethod(target, name) {
  if (!target || typeof target[name] !== "function") {
    throw new TypeError("Lifecycle dependency " + name + " is required.");
  }
}

async function startHeartMuLaGeneration(args = {}) {
  const userId = typeof args.userId === "string" ? args.userId.trim() : "";
  if (!userId) throw new TypeError("userId is required.");

  const key = idempotencyKey(args.idempotencyKey);
  const input = canonicalGenerationInput(args.input);
  const fingerprint = generationFingerprint(input);
  const store = args.store;
  const client = args.client;

  for (const method of [
    "findRequest", "createRequest", "reserveCredits",
    "markSubmitting", "markAccepted", "markFailed",
    "markRecoveryRequired", "createMusicJob", "settleCredits"
  ]) requireMethod(store, method);
  requireMethod(client, "generateSong");

  // Existing requests are authoritative. A repeated key with different content
  // is a conflict; a persisted provider task is returned without another POST.
  const existing = await store.findRequest(userId, key);
  if (existing) {
    if (existing.request_hash !== fingerprint || existing.provider !== "heartmula") {
      const error = new Error("Idempotency-Key was already used for a different request.");
      error.code = "IDEMPOTENCY_KEY_CONFLICT";
      throw error;
    }
    if (existing.provider_task_id || existing.status === "job_saved" || existing.status === "processing" || existing.status === "completed") {
      return Object.freeze({ reused: true, request: existing });
    }
    if (["submitting", "recovery_required", "provider_accepted"].includes(existing.status)) {
      const error = new Error("This request needs reconciliation before it can be retried.");
      error.code = "GENERATION_RECOVERY_REQUIRED";
      error.request = existing;
      throw error;
    }
  }

  const request = existing || await store.createRequest({
    user_id: userId,
    idempotency_key: key,
    request_hash: fingerprint,
    provider: "heartmula",
    status: "received",
    input
  });

  if (!request || request.request_hash !== fingerprint || request.idempotency_key !== key) {
    throw new Error("Generation request ledger did not confirm the expected request.");
  }

  // Atomic DB reservation must be idempotent for (user, key). The store adapter
  // must verify its reference fingerprint before returning a prior reservation.
  const reservation = await store.reserveCredits({
    userId, idempotencyKey: key, fingerprint, creditType: "generation"
  });
  if (!reservation?.id || !Number.isSafeInteger(Number(reservation.credits_amount)) || Number(reservation.credits_amount) < 1) {
    const error = new Error("Credit reservation was not confirmed.");
    error.code = "CREDIT_RESERVATION_NOT_CONFIRMED";
    throw error;
  }

  await store.markSubmitting(request, reservation);

  let accepted;
  try {
    const response = await client.generateSong({
      idempotencyKey: key,
      model: "heartmula-v1",
      style: [input.music_style, input.mood, input.vocal + " vocal", input.vocal_language].filter(Boolean).join(", "),
      lyrics: input.lyrics,
      title: input.title
    });
    accepted = normalizeHeartMuLaAcceptance(response);
  } catch (error) {
    if (providerErrorIsDefinitive(error)) {
      await store.markFailed(request, reservation, "PROVIDER_REJECTED");
      if (typeof store.releaseCredits === "function") {
        await store.releaseCredits(reservation.id);
      }
      throw error;
    }
    // A timeout/network/5xx may have been accepted upstream. Retain the
    // reservation and require reconciliation using the same provider idempotency key.
    await store.markRecoveryRequired(request, reservation, "PROVIDER_ACCEPTANCE_UNKNOWN");
    const wrapped = new Error("HeartMuLa acceptance is unknown; the request is held for safe reconciliation.");
    wrapped.code = "GENERATION_RECOVERY_REQUIRED";
    wrapped.cause = error;
    throw wrapped;
  }

  try {
    await store.markAccepted(request, reservation, accepted);
    const job = await store.createMusicJob({
      userId, input, idempotencyKey: key, fingerprint,
      reservationId: reservation.id,
      providerTaskId: accepted.providerTaskId,
      providerStatus: accepted.status
    });
    if (!job?.task_id) throw new Error("Music job persistence was not confirmed.");
    await store.settleCredits(reservation.id);
    return Object.freeze({
      reused: false,
      requestId: request.id,
      jobId: job.task_id,
      providerTaskId: accepted.providerTaskId,
      status: accepted.status,
      credits: Number(reservation.credits_amount)
    });
  } catch (error) {
    // Provider accepted work. Never release or resubmit; preserve reservation
    // and provider task so a reconciler can finish persistence/settlement.
    await store.markRecoveryRequired(request, reservation, "PROVIDER_ACCEPTED_PERSISTENCE_PENDING", accepted);
    const wrapped = new Error("HeartMuLa accepted the task, but job persistence/settlement needs recovery.");
    wrapped.code = "GENERATION_RECOVERY_REQUIRED";
    wrapped.providerTaskId = accepted.providerTaskId;
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = { providerErrorIsDefinitive, startHeartMuLaGeneration };
