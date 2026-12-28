"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  allocateCredits,
  classifyReleasedGrantAllocation,
  classifyRefundAllocations
} = require("../lib/credit-grant-allocation");

const now = "2027-03-01T00:00:00.000Z";

test("allocates Plan Credits before Purchased Credits and FIFO by expiry", () => {
  const result = allocateCredits({
    now,
    requiredCredits: 100,
    purchasedAvailable: 80,
    grants: [
      { id: "later", remainingCredits: 70, reservedCredits: 0, expiresAt: "2027-05-01T00:00:00Z" },
      { id: "earlier", remainingCredits: 40, reservedCredits: 10, expiresAt: "2027-04-01T00:00:00Z" }
    ]
  });
  assert.deepEqual(result, {
    planCredits: 100,
    purchasedCredits: 0,
    allocations: [{ grantId: "earlier", credits: 30 }, { grantId: "later", credits: 70 }]
  });
});

test("uses Purchased Credits only after all eligible Plan Credits", () => {
  const result = allocateCredits({
    now,
    requiredCredits: 100,
    purchasedAvailable: 80,
    grants: [{ id: "g1", remainingCredits: 35, reservedCredits: 5, expiresAt: "2027-04-01T00:00:00Z" }]
  });
  assert.equal(result.planCredits, 30);
  assert.equal(result.purchasedCredits, 70);
});

test("ignores expired and inactive grants", () => {
  const result = allocateCredits({
    now,
    requiredCredits: 10,
    purchasedAvailable: 10,
    grants: [
      { id: "expired", remainingCredits: 90, expiresAt: "2027-02-28T23:59:59Z" },
      { id: "inactive", remainingCredits: 90, expiresAt: "2027-04-01T00:00:00Z", status: "expired" }
    ]
  });
  assert.equal(result.planCredits, 0);
  assert.equal(result.purchasedCredits, 10);
});

test("fails closed when aggregate eligible balances are insufficient", () => {
  assert.throws(() => allocateCredits({
    now, requiredCredits: 11, purchasedAvailable: 5,
    grants: [{ id: "g1", remainingCredits: 5, expiresAt: "2027-04-01T00:00:00Z" }]
  }), error => error.code === "INSUFFICIENT_CREDITS" && error.availableCredits === 10);
});

test("release after expiry expires the held allocation rather than restoring it", () => {
  assert.deepEqual(classifyReleasedGrantAllocation({
    grantStatus: "expired", expiresAt: "2027-02-01T00:00:00Z", credits: 12, now
  }), { restoredPlanCredits: 0, expiredPlanCredits: 12 });
});

test("release before expiry restores allocation to its original Plan grant", () => {
  assert.deepEqual(classifyReleasedGrantAllocation({
    grantStatus: "active", expiresAt: "2027-04-01T00:00:00Z", credits: 12, now
  }), { restoredPlanCredits: 12, expiredPlanCredits: 0 });
});

test("refund restores valid Plan lots and converts expired lots to Purchased Credits", () => {
  const result = classifyRefundAllocations({
    now,
    purchasedCredits: 5,
    allocations: [
      { grantId: "valid", credits: 20 },
      { grantId: "expired", credits: 15 }
    ],
    grantsById: {
      valid: { status: "active", expiresAt: "2027-04-01T00:00:00Z" },
      expired: { status: "expired", expiresAt: "2027-02-01T00:00:00Z" }
    }
  });
  assert.deepEqual(result, {
    restoreToGrants: [{ grantId: "valid", credits: 20 }],
    purchasedCreditRefund: 20,
    expiredPlanConvertedToPurchased: 15
  });
});

test("rejects a refund when its original grant record is missing", () => {
  assert.throws(() => classifyRefundAllocations({
    now, purchasedCredits: 0, allocations: [{ grantId: "missing", credits: 1 }],
    grantsById: {}
  }), /Original grant not found/);
});
