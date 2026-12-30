"use strict";

const ALLOWED_CREDIT_TYPES = new Set(["generation", "download", "song_doctor"]);
const TERM_MONTHS = Object.freeze({
  monthly: 1,
  "3_months": 3,
  "6_months": 6,
  yearly: 12
});

function validDate(value, name) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(name + " must be a valid date");
  return date;
}

function validCredits(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(name + " must be a non-negative safe integer");
  }
  return value;
}

// Add calendar months while clamping to the last day of shorter months.
// Example: Jan 31 -> Feb 28/29 -> Mar 31 (anchored to the original day).
function addCalendarMonths(anchor, months) {
  if (!Number.isInteger(months) || months < 0) throw new TypeError("months must be a non-negative integer");
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + months;
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const day = anchor.getUTCDate();
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    targetYear, targetMonth, Math.min(day, lastDay),
    anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds()
  ));
}

/**
 * Build the expected monthly grant schedule from a server-verified active
 * subscription snapshot. Amounts are supplied by the plan row; this module
 * never defines package prices or credit allowances.
 */
function buildMonthlyGrantSchedule(subscription, plan) {
  if (!subscription || !plan) throw new TypeError("subscription and plan are required");
  if (subscription.status !== "active") return [];
  const termMonths = TERM_MONTHS[plan.billingInterval];
  if (!termMonths) throw new TypeError("unsupported billing interval");

  const subscriptionId = String(subscription.id || "").trim();
  if (!subscriptionId) throw new TypeError("subscription.id is required");
  const start = validDate(subscription.currentPeriodStart, "subscription.currentPeriodStart");
  const end = validDate(subscription.currentPeriodEnd, "subscription.currentPeriodEnd");
  if (end.getTime() <= start.getTime()) throw new RangeError("subscription period end must be after start");

  const allowances = {
    generation: validCredits(plan.generationCreditsPerCycle, "plan.generationCreditsPerCycle"),
    download: validCredits(plan.downloadCreditsPerCycle, "plan.downloadCreditsPerCycle"),
    song_doctor: validCredits(plan.songDoctorCreditsPerCycle, "plan.songDoctorCreditsPerCycle")
  };

  const grants = [];
  for (let cycle = 1; cycle <= termMonths; cycle += 1) {
    const cycleStart = addCalendarMonths(start, cycle - 1);
    if (cycleStart.getTime() >= end.getTime()) break;
    const nextCycle = addCalendarMonths(start, cycle);
    const cycleEnd = new Date(Math.min(nextCycle.getTime(), end.getTime()));
    for (const creditType of ALLOWED_CREDIT_TYPES) {
      const credits = allowances[creditType];
      if (credits === 0) continue;
      grants.push({
        subscriptionId,
        cycleNumber: cycle,
        creditType,
        credits,
        grantedAt: cycleStart.toISOString(),
        expiresAt: cycleEnd.toISOString(),
        idempotencyKey: "membership:" + subscriptionId + ":cycle:" + cycle + ":" + creditType
      });
    }
  }
  return grants;
}

module.exports = { addCalendarMonths, buildMonthlyGrantSchedule };
