import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AdAccount, ReleaseAdAccountCommittedSpend } from "../src/ads/AdAccount.aggregate.ts";
import { system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { adAccountId, makeAdsWorld, workspaceId } from "./support/adNetwork.ts";

/** A whole month is left, so this allows 100,000 a day over all campaigns. */
const CEILING = { monthlySpendCeilingCents: 3_100_000 };

type World = ReturnType<typeof makeAdsWorld>;

/** Two campaigns that only fit under the ceiling while neither budget is raised. */
const twoCampaigns = () =>
  makeAdsWorld({
    camp_a: { active: true, dailyBudgetCents: 50_000 },
    camp_b: { active: false, dailyBudgetCents: 50_000 },
  });

const start = (world: World) =>
  world.connect.pipe(Effect.andThen(world.configure(CEILING)), Effect.andThen(world.sync()));

/** Checks what the account counts itself, and that people are shown the same total. */
const expectCounted = (world: World, dailyBudgetCents: number) =>
  Effect.gen(function* () {
    const { accounts } = yield* world.view;
    expect({
      counted: yield* world.counted,
      shown: accounts[adAccountId]?.committedDailyBudgetCents,
    }).toEqual({ counted: dailyBudgetCents, shown: dailyBudgetCents });
  });

const expectStatus = (
  world: World,
  { proposalId, status }: { readonly proposalId: string; readonly status: string },
) =>
  world.view.pipe(
    Effect.map((ads) => {
      expect(ads.proposals[proposalId]?.status).toBe(status);
    }),
  );

/** Starting the second campaign needs the room the raised budget took. */
const expectNoRoomForOther = (world: World) =>
  Effect.gen(function* () {
    const other = yield* world.change({
      dailyBudgetCents: 50_000,
      id: "prop_other",
      kind: "resumeCampaign",
      targetRef: "camp_b",
    });
    expect(other.rejected).toBe("AdSpendCeilingExceeded");
    expect(world.network.get("camp_b")?.active).toBe(false);
  });

const raiseOutsidePeal = (world: World) =>
  world.outsidePeal("camp_a", { dailyBudgetCents: 90_000 });

describe("a budget raised outside Peal still counts after a change to it failed", () => {
  it.effect("when the lower budget was refused because the live one had moved", () => {
    const world = twoCampaigns();

    return Effect.gen(function* () {
      yield* start(world);
      const lower = yield* world.propose({
        dailyBudgetCents: 40_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      yield* raiseOutsidePeal(world);
      yield* world.sync();
      const rejected = yield* world.approve(lower, { seenDailyBudgetCents: 40_000 });
      yield* world.settle;

      expect(rejected).toBeNull();
      yield* expectStatus(world, { proposalId: lower, status: "failed" });
      yield* expectCounted(world, 90_000);
      yield* expectNoRoomForOther(world);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("when a pause failed with nothing written", () => {
    const world = twoCampaigns();

    return Effect.gen(function* () {
      yield* start(world);
      const pause = yield* world.propose({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_a",
      });
      yield* raiseOutsidePeal(world);
      yield* world.sync();
      world.hooks.refusals = 1;
      yield* world.approve(pause, { seenDailyBudgetCents: 0 });
      yield* world.settle;

      yield* expectStatus(world, { proposalId: pause, status: "failed" });
      yield* expectCounted(world, 90_000);
      yield* expectNoRoomForOther(world);
    }).pipe(Effect.provide(world.layer));
  });

  // The second run asks for permission at a later time than the first.
  it.live("when a sync read it while the change waited to run again", () => {
    const world = twoCampaigns();

    return Effect.gen(function* () {
      yield* start(world);
      world.hooks.interruptBefore = true;
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 40_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      world.hooks.interruptBefore = false;
      yield* raiseOutsidePeal(world);
      yield* world.sync();
      yield* world.deliverAgain(proposalId);

      yield* expectStatus(world, { proposalId, status: "outcomeUnknown" });
      yield* expectCounted(world, 90_000);
      yield* expectNoRoomForOther(world);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("when the sync that read it arrives after the failure", () => {
    const world = twoCampaigns();

    return Effect.gen(function* () {
      yield* start(world);
      const lower = yield* world.propose({
        dailyBudgetCents: 40_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      yield* raiseOutsidePeal(world);
      const running = world.readRunning();
      yield* world.advance(1000);
      yield* world.approve(lower, { seenDailyBudgetCents: 40_000 });
      yield* world.settle;
      yield* world.sync({ running });

      yield* expectStatus(world, { proposalId: lower, status: "failed" });
      yield* expectCounted(world, 90_000);
      yield* expectNoRoomForOther(world);
    }).pipe(Effect.provide(world.layer));
  });

  // Delivered again after a real pause, as above.
  it.live("when the rollback of a started campaign fails", () => {
    const world = makeAdsWorld({
      camp_a: { active: false, dailyBudgetCents: 50_000 },
      camp_b: { active: false, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* start(world);
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 50_000,
        id: "prop_go",
        kind: "resumeCampaign",
        targetRef: "camp_a",
      });
      world.hooks.interruptCommand = "AuthorizeAdAccountWrite";
      yield* world.rollback(proposalId);
      yield* world.settle;
      world.hooks.interruptCommand = "";
      yield* raiseOutsidePeal(world);
      yield* world.sync();
      world.hooks.refusals = Number.POSITIVE_INFINITY;
      yield* world.deliverAgain(proposalId);
      world.hooks.refusals = 0;

      yield* expectStatus(world, { proposalId, status: "verified" });
      expect(world.network.get("camp_a")).toEqual({ active: true, dailyBudgetCents: 90_000 });
      yield* expectCounted(world, 90_000);
      yield* expectNoRoomForOther(world);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("when an approval from before an upgrade gives back what it had committed", () => {
    const world = makeAdsWorld({ camp_a: { active: true, dailyBudgetCents: 50_000 } });

    return Effect.gen(function* () {
      yield* start(world);
      const accounts = yield* AdAccount;
      yield* accounts
        .send(
          new ReleaseAdAccountCommittedSpend({
            adAccountId,
            expectedTargetDailyBudgetCents: 50_000,
            restoredTargetDailyBudgetCents: 0,
            targetRef: "camp_a",
            workspaceId,
          }),
        )
        .pipe(Effect.provideService(CurrentActor, system("ads-executor")));
      yield* world.settle;

      yield* expectCounted(world, 50_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a budget the ad network confirmed", () => {
  it.effect("replaces the one the last sync read, also when a later change fails", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 80_000 },
      camp_b: { active: false, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* start(world);
      const lowered = yield* world.change({
        dailyBudgetCents: 50_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      yield* expectCounted(world, 50_000);
      world.hooks.refusals = 1;
      const refused = yield* world.change({
        dailyBudgetCents: 45_000,
        id: "prop_refused",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      yield* expectStatus(world, { proposalId: refused.proposalId, status: "failed" });
      yield* expectCounted(world, 50_000);

      const undone = yield* world.rollback(lowered.proposalId);
      yield* world.settle;
      expect(undone).toBeNull();
      expect(world.network.get("camp_a")?.dailyBudgetCents).toBe(80_000);
      yield* expectCounted(world, 80_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a budget lowered outside Peal since the last sync", () => {
  it.effect("can't be raised past the ceiling as if it were still the higher one", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 90_000 },
      camp_b: { active: true, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* start(world);
      yield* world.outsidePeal("camp_a", { dailyBudgetCents: 45_000 });
      const raised = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_raise",
        kind: "updateBudget",
        targetRef: "camp_a",
      });

      expect(raised.rejected).toBe("AdSpendCeilingExceeded");
      expect(world.network.get("camp_a")?.dailyBudgetCents).toBe(45_000);

      const lowered = yield* world.change({
        dailyBudgetCents: 40_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      expect(lowered.rejected).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });
});
