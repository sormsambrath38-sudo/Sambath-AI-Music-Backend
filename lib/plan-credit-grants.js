"use strict";

/**
 * Pure policy helpers for monthly Membership Plan Credit grants.
 *
 * These functions do not mutate balances or replace the atomic Supabase RPCs.
 * They make grant allocation, expiry, and refund decisions deterministic so
 * the database implementation can be tested against the same rules.
 */

function toDate(value, fieldName) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError(fieldName + " must be a valid date");
  }
  return date;
}

function toNonNegativeInteger(value, fieldName) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(fieldName + " must be a non-negative safe integer");
  }
  return value;
}

function allocatePlanCredits(grants, requestedCredits, asOf = new Date()) {
  const requested = toNonNegativeInteger(requestedCredits, "requestedCredits");
  const now = toDate(asOf, "asOf");
  if (!Array.isArray(grants)) throw new TypeError("grants must be an array");

  const ordered = grants.map((grant, index) => {
    const remaining = toNonNegativeInteger(grant.remainingCredits, "grant.remainingCredits");
    const reserved = toNonNegativeInteger(grant.reservedCredits || 0, "grant.reservedCredits");
    if (reserved > remaining) throw new RangeError("reservedCredits cannot exceed remainingCredits");
    const expiresAt = grant.expiresAt == null ? null : toDate(grant.expiresAt, "grant.expiresAt");
    return { grant, index, available: remaining - reserved, expiresAt };
  }).filter(item =>
    item.available > 0 &&
    item.grant.status !== "expired" &&
    (item.expiresAt === null || item.expiresAt.getTime() > now.getTime())
  ).sort((a, b) => {
    if (a.expiresAt === null && b.expiresAt !== null) return 1;
    if (b.expiresAt === null && a.expiresAt !== null) return -1;
    if (a.expiresAt && b.expiresAt && a.expiresAt.getTime() !== b.expiresAt.getTime()) {
      return a.expiresAt.getTime() - b.expiresAt.getTime();
    }
    return a.index - b.index;
  });

  let left = requested;
  const allocations = [];
  for (const item of ordered) {
    if (left === 0) break;
    const credits = Math.min(left, item.available);
    allocations.push({ grantId: item.grant.id, credits });
    left -= credits;
  }

  return {
    requestedCredits: requested,
    allocatedPlanCredits: requested - left,
    shortfall: left,
    allocations
  };
}

function calculateExpiry(grant, asOf = new Date()) {
  const remaining = toNonNegativeInteger(grant.remainingCredits, "grant.remainingCredits");
  const reserved = toNonNegativeInteger(grant.reservedCredits || 0, "grant.reservedCredits");
  if (reserved > remaining) throw new RangeError("reservedCredits cannot exceed remainingCredits");
  const expiresAt = toDate(grant.expiresAt, "grant.expiresAt");
  const now = toDate(asOf, "asOf");
  if (expiresAt.getTime() > now.getTime() || grant.status === "expired") {
    return { expired: false, expireCredits: 0, preserveReservedCredits: reserved };
  }
  return {
    expired: true,
    expireCredits: remaining - reserved,
    preserveReservedCredits: reserved
  };
}

/**
 * Refund policy for a settled reservation allocation:
 * - unexpired source grant -> restore Plan Credits to that same grant;
 * - expired source grant -> compensate as Purchased Credits;
 * - original purchased allocation -> restore Purchased Credits.
 */
function classifyRefundAllocations(allocations, asOf = new Date()) {
  if (!Array.isArray(allocations)) throw new TypeError("allocations must be an array");
  const now = toDate(asOf, "asOf");
  let planCredits = 0;
  let purchasedCredits = 0;
  const decisions = allocations.map(allocation => {
    const credits = toNonNegativeInteger(allocation.credits, "allocation.credits");
    if (allocation.source === "purchased") {
      purchasedCredits += credits;
      return { ...allocation, refundTo: "purchased" };
    }
    if (allocation.source !== "plan") {
      throw new TypeError("allocation.source must be plan or purchased");
    }
    const expiresAt = toDate(allocation.grantExpiresAt, "allocation.grantExpiresAt");
    if (expiresAt.getTime() > now.getTime()) {
      planCredits += credits;
      return { ...allocation, refundTo: "plan" };
    }
    purchasedCredits += credits;
    return { ...allocation, refundTo: "purchased" };
  });
  return { planCredits, purchasedCredits, decisions };
}

module.exports = {
  allocatePlanCredits,
  calculateExpiry,
  classifyRefundAllocations
};
