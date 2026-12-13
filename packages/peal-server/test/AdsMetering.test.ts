import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import type { Terms } from "peal-domain-billing/RateCard";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ManagedAds, ManagedAdsLive } from "../src/Ads/ManagedAds.ts";
import { MemoryPayments } from "../src/Billing/MemoryPayments.ts";
import { billingWorld, metered } from "./Billing/support.ts";

// The ads' port over billing's managed ads meter, against billing hosted
// in memory: each running ad counted once a month, however many sweeps
// see it, and the meter's pause read without claiming. Synthetic ids only.

/** The rate card with two managed ads included without a payment method, so the meter pauses after two. */
const twoIncluded: Terms =
  metered._tag === "Metered"
    ? {
        _tag: "Metered",
        card: {
          ...metered.card,
          meters: {
            ...metered.card.meters,
            managedAds: { ...metered.card.meters.managedAds, includedWithout: 2 },
          },
        },
      }
    : metered;

const world = (terms: Terms) => {
  const billing = billingWorld(MemoryPayments, terms);
  return Layer.mergeAll(billing, ManagedAdsLive.pipe(Layer.provide(billing)));
};

let runs = 0;
const account = () => {
  runs += 1;
  const workspaceId = WorkspaceId.make(`ws-metering-synthetic-${runs}`);
  return {
    workspaceId,
    adAccountId: adAccountIdOf(workspaceId, NetworkAccountId.make(`meta:${9_000 + runs}`)),
  };
};

describe("billing's managed ads, as the ads count them", () => {
  it.live("each running ad counts once a month, however often the sweep sees it", () =>
    Effect.gen(function* () {
      const { workspaceId, adAccountId } = account();
      const managed = yield* ManagedAds;
      const now = new Date();
      const firstCount = yield* managed.count(adAccountId, ["c-1", "c-2"], now);
      assert.strictEqual(firstCount, 0);
      const secondCount = yield* managed.count(adAccountId, ["c-1", "c-2"], now);
      assert.strictEqual(secondCount, 0);
      // One more unit, claimed apart, lands on top of the two counted once.
      const billing = yield* InternalApi.Client;
      const claimed = yield* billing.ClaimUsage({
        workspaceId,
        customerId: workspaceId,
        month: monthOf(DateTime.makeUnsafe(now)),
        meter: "managedAds",
        units: 1,
      });
      assert.deepStrictEqual(claimed.reply, { metered: true, used: 3 });
    }).pipe(Effect.scoped, Effect.provide(world(metered))),
  );

  it.live(
    "past what is included without a payment method, the meter pauses: new ads go uncounted and a boost would be refused",
    () =>
      Effect.gen(function* () {
        const { workspaceId, adAccountId } = account();
        const managed = yield* ManagedAds;
        const now = new Date();
        const before = yield* managed.allowance(workspaceId);
        assert.deepStrictEqual(before, { paused: null });
        const uncounted = yield* managed.count(adAccountId, ["c-1", "c-2", "c-3"], now);
        assert.strictEqual(uncounted, 1);
        const allowance = yield* managed.allowance(workspaceId);
        assert.strictEqual(allowance.paused?.reason, "paymentMethodRequired");
      }).pipe(Effect.scoped, Effect.provide(world(twoIncluded))),
  );

  it.live("a server that does not bill pauses nothing and counts nothing", () =>
    Effect.gen(function* () {
      const { workspaceId, adAccountId } = account();
      const managed = yield* ManagedAds;
      const uncounted = yield* managed.count(adAccountId, ["c-1"], new Date());
      assert.strictEqual(uncounted, 0);
      const allowance = yield* managed.allowance(workspaceId);
      assert.deepStrictEqual(allowance, { paused: null });
    }).pipe(Effect.scoped, Effect.provide(world({ _tag: "Unmetered" }))),
  );
});
