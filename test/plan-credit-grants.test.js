"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  allocatePlanCredits,
  calculateExpiry,
  classifyRefundAllocations
} = require("../lib/plan-credit-grants");

test("allocates earliest-expiring active Plan Credit grants first", () => {
  const result = allocatePlanCredits([
    { id: "later", remainingCredits: 10, reservedCredits: 0, expiresAt: "2027-02-01T00:00:00Z" },
    { id: "earlier", remainingCredits: 8, reservedCredits: 2, expiresAt: "2027-01-01T00:00:00Z" }
  ], 9, "2026-12-28T00:00:00Z");

  assert.deepEqual(result, {
    requestedCredits: 9,
    allocatedPlanCredits: 9,
    shortfall: 0,
    allocations: [
      { grantId: "earlier", credits: 6 },
      { grantId: "later", credits: 3 }
    ]
  });
});

test("does not allocate expired grants or already-reserved amounts", () => {
  const result = allocatePlanCredits([
    { id: "expired", remainingCredits: 20, reservedCredits: 0, expiresAt: "2026-12-01T00:00:00Z" },
    { id: "reserved", remainingCredits: 5, reservedCredits: 5, expiresAt: "2027-01-01T00:00:00Z" },
    { id: "current", remainingCredits: 7, reservedCredits: 2, expiresAt: "2027-01-01T00:00:00Z" }
  ], 8, "2026-12-28T00:00:00Z");

  assert.equal(result.allocatedPlanCredits, 5);
  assert.equal(result.shortfall, 3);
  assert.deepEqual(result.allocations, [{ grantId: "current", credits: 5 }]);
});

test("expiry removes only unreserved credits and preserves open reservations", () => {
  assert.deepEqual(
    calculateExpiry({
      remainingCredits: 15,
      reservedCredits: 4,
      expiresAt: "2026-12-27T00:00:00Z"
    }, "2026-12-28T00:00:00Z"),
    { expired: true, expireCredits: 11, preserveReservedCredits: 4 }
  );
});

test("expiry is a no-op before the grant deadline", () => {
  assert.deepEqual(
    calculateExpiry({
      remainingCredits: 15,
      reservedCredits: 4,
      expiresAt: "2027-01-01T00:00:00Z"
    }, "2026-12-28T00:00:00Z"),
    { expired: false, expireCredits: 0, preserveReservedCredits: 4 }
  );
});

test("refund restores a still-valid Plan grant and converts an expired grant to Purchased Credits", () => {
  const result = classifyRefundAllocations([
    { source: "plan", grantId: "valid", credits: 3, grantExpiresAt: "2027-01-01T00:00:00Z" },
    { source: "plan", grantId: "expired", credits: 4, grantExpiresAt: "2026-12-27T00:00:00Z" },
    { source: "purchased", credits: 2 }
  ], "2026-12-28T00:00:00Z");

  assert.equal(result.planCredits, 3);
  assert.equal(result.purchasedCredits, 6);
  assert.deepEqual(result.decisions.map(item => item.refundTo), ["plan", "purchased", "purchased"]);
});

test("rejects invalid credit quantities and reservation over-allocation", () => {
  assert.throws(() => allocatePlanCredits([], -1), /non-negative/);
  assert.throws(() => calculateExpiry({
    remainingCredits: 2,
    reservedCredits: 3,
    expiresAt: "2027-01-01T00:00:00Z"
  }), /cannot exceed/);
});
