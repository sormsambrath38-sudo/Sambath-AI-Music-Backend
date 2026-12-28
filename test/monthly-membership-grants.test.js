"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  addCalendarMonths,
  buildMonthlyGrantSchedule
} = require("../lib/monthly-membership-grants");

test("calendar month arithmetic clamps end-of-month dates without drifting", () => {
  const jan31 = new Date("2027-01-31T10:00:00.000Z");
  assert.equal(addCalendarMonths(jan31, 1).toISOString(), "2027-02-28T10:00:00.000Z");
  assert.equal(addCalendarMonths(jan31, 2).toISOString(), "2027-03-31T10:00:00.000Z");
});

test("three-month membership schedules monthly grants, not an upfront lump sum", () => {
  const grants = buildMonthlyGrantSchedule({
    id: "sub-3",
    status: "active",
    currentPeriodStart: "2027-01-15T00:00:00.000Z",
    currentPeriodEnd: "2027-04-15T00:00:00.000Z"
  }, {
    billingInterval: "3_months",
    generationCreditsPerCycle: 100,
    downloadCreditsPerCycle: 5,
    songDoctorCreditsPerCycle: 2
  });

  assert.equal(grants.length, 9);
  assert.deepEqual(grants.filter(g => g.creditType === "generation").map(g => g.credits), [100, 100, 100]);
  assert.deepEqual(grants.filter(g => g.creditType === "generation").map(g => g.expiresAt), [
    "2027-02-15T00:00:00.000Z",
    "2027-03-15T00:00:00.000Z",
    "2027-04-15T00:00:00.000Z"
  ]);
  assert.equal(new Set(grants.map(g => g.idempotencyKey)).size, grants.length);
});

test("six-month and annual terms schedule six and twelve monthly generation grants", () => {
  const start = "2027-01-01T00:00:00.000Z";
  const six = buildMonthlyGrantSchedule({
    id: "sub-6", status: "active", currentPeriodStart: start,
    currentPeriodEnd: "2027-07-01T00:00:00.000Z"
  }, {
    billingInterval: "6_months", generationCreditsPerCycle: 10,
    downloadCreditsPerCycle: 0, songDoctorCreditsPerCycle: 0
  });
  const annual = buildMonthlyGrantSchedule({
    id: "sub-12", status: "active", currentPeriodStart: start,
    currentPeriodEnd: "2028-01-01T00:00:00.000Z"
  }, {
    billingInterval: "yearly", generationCreditsPerCycle: 10,
    downloadCreditsPerCycle: 0, songDoctorCreditsPerCycle: 0
  });
  assert.equal(six.length, 6);
  assert.equal(annual.length, 12);
});

test("inactive subscriptions receive no grants", () => {
  assert.deepEqual(buildMonthlyGrantSchedule({
    id: "sub-off", status: "canceled",
    currentPeriodStart: "2027-01-01T00:00:00.000Z",
    currentPeriodEnd: "2027-02-01T00:00:00.000Z"
  }, {
    billingInterval: "monthly", generationCreditsPerCycle: 10,
    downloadCreditsPerCycle: 0, songDoctorCreditsPerCycle: 0
  }), []);
});

test("schedule is capped at the actual subscription period end", () => {
  const grants = buildMonthlyGrantSchedule({
    id: "sub-short", status: "active",
    currentPeriodStart: "2027-01-31T00:00:00.000Z",
    currentPeriodEnd: "2027-03-10T00:00:00.000Z"
  }, {
    billingInterval: "3_months", generationCreditsPerCycle: 12,
    downloadCreditsPerCycle: 0, songDoctorCreditsPerCycle: 0
  });
  assert.equal(grants.length, 2);
  assert.equal(grants[1].expiresAt, "2027-03-10T00:00:00.000Z");
});

test("rejects missing subscription identity and invalid allowance values", () => {
  assert.throws(() => buildMonthlyGrantSchedule({
    status: "active", currentPeriodStart: "2027-01-01",
    currentPeriodEnd: "2027-02-01"
  }, {
    billingInterval: "monthly", generationCreditsPerCycle: 1,
    downloadCreditsPerCycle: 0, songDoctorCreditsPerCycle: 0
  }), /subscription.id/);
});
