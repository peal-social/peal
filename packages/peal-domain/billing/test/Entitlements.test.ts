import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { type CustomerState, initialCustomer } from "../src/Customer/CustomerState.ts";
import {
  billedAsOf,
  billsUsage,
  entitlementOf,
  planOf,
  standingOf,
} from "../src/Customer/Entitlements.ts";
import type { Subscription } from "../src/Customer/Subscription.ts";
import { chargeOf, type MeterTerms } from "../src/RateCard.ts";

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
    }
  });

  it("are the same for the same customer, called again", () => {
    for (const customer of customers) {
      expect([
        standingOf(customer),
        planOf(customer),
        billsUsage(customer),
        billedAsOf(customer),
      ]).toEqual([
        standingOf(customer),
        planOf(customer),
        billsUsage(customer),
        billedAsOf(customer),
      ]);
    }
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
