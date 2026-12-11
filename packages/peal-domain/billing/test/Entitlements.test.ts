import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { CalendarDay } from "../src/Customer/CalendarDay.ts";
import { type CustomerState, initialCustomer } from "../src/Customer/CustomerState.ts";
import {
  billedAsOf,
  billsMeter,
  billsUsage,
  entitlementOf,
  includedFor,
  monthlyPeakOf,
  payingIncludedOf,
  planOf,
  standingOf,
} from "../src/Customer/Entitlements.ts";
import type { Subscription } from "../src/Customer/Subscription.ts";
import { Meter, isExternalPartnerMeter } from "../src/Meter.ts";
import { CalendarMonth } from "../src/Period/Period.id.ts";
import { chargeOf, effectiveIncluded, type MeterTerms } from "../src/RateCard.ts";
import { card } from "./fixtures.ts";

// The functions the billing proofs take as opaque, held to what the proofs
// rely on: each part is the entitlement's own, and a charge is never below
// zero for a price and a count that are not.

const at = DateTime.makeUnsafe("2026-11-01T00:00:00Z");
const subscription = (
  plan: Subscription["plan"],
  status: Subscription["status"],
): Subscription => ({
  plan,
  status,
  at,
  providerCustomerId: "cus_synthetic_1",
  startedAt: null,
});
const customers: ReadonlyArray<CustomerState> = [
  initialCustomer,
  { ...initialCustomer, subscriptions: { a: subscription("payAsYouGo", "active") } },
  { ...initialCustomer, subscriptions: { a: subscription("payAsYouGo", "past_due") } },
  {
    ...initialCustomer,
    subscriptions: { a: subscription("pro", "active"), b: subscription("payAsYouGo", "canceled") },
  },
  {
    ...initialCustomer,
    subscriptions: {
      a: subscription("starter", "trialing"),
      b: subscription("payAsYouGo", "active"),
    },
  },
];

describe("the parts of an entitlement", () => {
  it("are the entitlement's own, for every kind of customer", () => {
    for (const customer of customers) {
      const entitlement = entitlementOf(customer);
      expect(standingOf(customer)).toBe(entitlement.standing);
      expect(planOf(customer)).toBe(entitlement.plan);
      expect(billsUsage(customer)).toBe(entitlement.billedAs !== undefined);
      expect(billedAsOf(customer)).toBe(entitlement.billedAs ?? "");
      for (const meter of Meter.literals) {
        expect(billsMeter(customer, meter)).toBe(entitlement.billedAs !== undefined);
        expect(billsMeter({ ...customer, limitOverride: true }, meter)).toBe(
          entitlement.billedAs !== undefined && isExternalPartnerMeter(meter),
        );
      }
      const month = CalendarMonth.make("2026-11");
      const withPeaks: CustomerState = {
        ...customer,
        places: ["a", "b"],
        today: { day: CalendarDay.make("2026-11-15"), peak: 4, reported: 4 },
        monthPeak: { month, peak: 7 },
      };
      expect(monthlyPeakOf(withPeaks, month)).toBe(7);
      expect(monthlyPeakOf(withPeaks, CalendarMonth.make("2026-12"))).toBe(2);
      expect(payingIncludedOf(card, withPeaks, month, "assistantRequests")).toBe(700);
      expect(payingIncludedOf(card, withPeaks, month, "assistantImages")).toBe(42);
      expect(payingIncludedOf(card, withPeaks, month, "outboundMessages")).toBe(10_000);
      expect(
        payingIncludedOf(card, withPeaks, CalendarMonth.make("2026-12"), "assistantImages"),
      ).toBe(12);
      for (const meter of Meter.literals) {
        const expectedPaying = payingIncludedOf(card, withPeaks, month, meter);
        const expectedWithout = meter === "posts" ? 0 : card.meters[meter].includedWithout;
        expect(includedFor(card, withPeaks, month, meter)).toBe(
          entitlement.standing === "free" ? expectedWithout : expectedPaying,
        );
        expect(includedFor(card, { ...withPeaks, freeTier: false }, month, meter)).toBe(
          entitlement.standing === "free" ? 0 : expectedPaying,
        );
      }
    }
  });

  it("scales per-account included allowances monotonically and caps at perAccountCap", () => {
    const perAccount: MeterTerms = {
      included: 100,
      includedWithout: 0,
      price: { cents: 1, per: 1 },
      spendCap: 0,
      confirmed: true,
      perAccountCap: 100,
    };
    expect(effectiveIncluded(perAccount, 0)).toBe(100);
    expect(effectiveIncluded(perAccount, 1)).toBe(100);
    expect(effectiveIncluded(perAccount, 5)).toBe(500);
    expect(effectiveIncluded(perAccount, 100)).toBe(10_000);
    expect(effectiveIncluded(perAccount, 1_000)).toBe(10_000);
  });
});

describe("a charge", () => {
  it("is never below zero for a price and a count that are not", () => {
    const terms = (cents: number, per: number): MeterTerms => ({
      included: 0,
      includedWithout: 0,
      price: { cents, per },
      spendCap: null,
      confirmed: true,
    });
    for (const cents of [0, 1, 3, 7, 100, 2_500])
      for (const per of [1, 2, 3, 10, 1_000])
        for (const billed of [0, 1, 2, 9, 1_001, 1_000_000])
          expect(chargeOf(terms(cents, per), billed)).toBeGreaterThanOrEqual(0);
  });
});
