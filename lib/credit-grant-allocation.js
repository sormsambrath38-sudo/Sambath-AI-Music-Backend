"use strict";

function asDate(value, name) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(name + " must be a valid date");
  return date;
}

function positiveInteger(value, name, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new TypeError(name + " must be a " + (allowZero ? "non-negative" : "positive") + " safe integer");
  }
  return value;
}

/**
 * Allocate a reservation from unexpired Plan Credit grant lots first (earliest
 * expiry first), then Purchased Credits. Pure function: does not mutate inputs.
 */
function allocateCredits({ grants, purchasedAvailable, requiredCredits, now }) {
  if (!Array.isArray(grants)) throw new TypeError("grants must be an array");
  positiveInteger(requiredCredits, "requiredCredits");
  positiveInteger(purchasedAvailable, "purchasedAvailable", true);
  const at = asDate(now, "now");
  let remaining = requiredCredits;
  const allocations = [];

  const eligible = grants.map((grant, index) => {
    if (!grant || !grant.id) throw new TypeError("each grant requires an id");
    const total = positiveInteger(grant.remainingCredits, "grant.remainingCredits", true);
    const reserved = positiveInteger(grant.reservedCredits || 0, "grant.reservedCredits", true);
    if (reserved > total) throw new RangeError("grant reserved credits exceed remaining credits");
    return {
      id: String(grant.id),
      available: total - reserved,
      expiresAt: asDate(grant.expiresAt, "grant.expiresAt"),
      status: grant.status || "active",
      index
    };
  }).filter(g => g.status === "active" && g.expiresAt.getTime() > at.getTime() && g.available > 0)
    .sort((a, b) => a.expiresAt - b.expiresAt || a.index - b.index);

  for (const grant of eligible) {
    if (remaining === 0) break;
    const credits = Math.min(remaining, grant.available);
    allocations.push({ grantId: grant.id, credits });
    remaining -= credits;
  }

  const purchasedCredits = Math.min(remaining, purchasedAvailable);
  remaining -= purchasedCredits;
  if (remaining > 0) {
    const availablePlan = eligible.reduce((sum, grant) => sum + grant.available, 0);
    throw Object.assign(new Error("Insufficient credits"), {
      code: "INSUFFICIENT_CREDITS",
      requiredCredits,
      availableCredits: availablePlan + purchasedAvailable
    });
  }

  return {
    planCredits: allocations.reduce((sum, item) => sum + item.credits, 0),
    purchasedCredits,
    allocations
  };
}

/**
 * A released reservation allocation is spendable again only while its original
 * grant remains active and unexpired. Otherwise it is classified as expired.
 */
function classifyReleasedGrantAllocation({ grantStatus, expiresAt, credits, now }) {
  positiveInteger(credits, "credits");
  const expired = grantStatus !== "active" ||
    asDate(expiresAt, "expiresAt").getTime() <= asDate(now, "now").getTime();
  return expired
    ? { restoredPlanCredits: 0, expiredPlanCredits: credits }
    : { restoredPlanCredits: credits, expiredPlanCredits: 0 };
}

/**
 * Route a confirmed refund to its original source. Expired Plan Credit lots
 * become Purchased Credits; valid lots are restored to their own grant.
 */
function classifyRefundAllocations({ allocations, grantsById, purchasedCredits, now }) {
  if (!Array.isArray(allocations)) throw new TypeError("allocations must be an array");
  positiveInteger(purchasedCredits, "purchasedCredits", true);
  if (!grantsById || typeof grantsById !== "object") throw new TypeError("grantsById is required");
  const at = asDate(now, "now");
  const result = {
    restoreToGrants: [],
    purchasedCreditRefund: purchasedCredits,
    expiredPlanConvertedToPurchased: 0
  };

  for (const allocation of allocations) {
    if (!allocation || !allocation.grantId) throw new TypeError("each allocation requires a grantId");
    const credits = positiveInteger(allocation.credits, "allocation.credits");
    const grant = grantsById[allocation.grantId];
    if (!grant) throw new Error("Original grant not found: " + allocation.grantId);
    const valid = grant.status === "active" &&
      asDate(grant.expiresAt, "grant.expiresAt").getTime() > at.getTime();
    if (valid) result.restoreToGrants.push({ grantId: allocation.grantId, credits });
    else {
      result.purchasedCreditRefund += credits;
      result.expiredPlanConvertedToPurchased += credits;
    }
  }
  return result;
}

module.exports = {
  allocateCredits,
  classifyReleasedGrantAllocation,
  classifyRefundAllocations
};
