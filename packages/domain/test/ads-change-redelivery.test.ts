import { describe, expect, it } from "@effect/vitest";
import type { AdChangeProposalId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import { adAccountId, HOUR_MS, makeAdsWorld } from "./support/adNetwork.ts";

type World = ReturnType<typeof makeAdsWorld>;

const expectCommitted = (world: World, dailyBudgetCents: number) =>
  world.view.pipe(
    Effect.map((ads) => {
      expect(ads.accounts[adAccountId]?.committedDailyBudgetCents).toBe(dailyBudgetCents);
    }),
  );

/** Approves a new budget, and stops the server right after the ad network took it. */
const interruptedChange = (world: World, id: string, dailyBudgetCents: number) =>
  Effect.gen(function* () {
    world.hooks.interrupt = true;
    const change = yield* world.change({
      dailyBudgetCents,
      id,
      kind: "updateBudget",
      targetRef: "camp_1",
    });
    world.hooks.interrupt = false;
    expect(change.rejected).toBeNull();
    expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(dailyBudgetCents);
    expect((yield* world.view).proposals[change.proposalId]?.status).toBe("approved");

    return change.proposalId;
  });

const expectLimited = (world: World, id: string, dailyBudgetCents: number) =>
  world.change({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" }).pipe(
    Effect.map((next) => {
      expect(next.rejected).toBe("AdBudgetChangeLimitExceeded");
    }),
  );

/** Pauses camp_1 before the change that started it is delivered again, and expects it to count. */
const expectPausedThenStartedAgain = (world: World, proposalId: AdChangeProposalId) =>
  Effect.gen(function* () {
    const pause = yield* world.change({
      dailyBudgetCents: 0,
      id: "prop_pause",
      kind: "pauseCampaign",
      targetRef: "camp_1",
    });
    expect(pause.rejected).toBeNull();
    // The change that started it can still run again, so it makes no room yet.
    yield* expectCommitted(world, 60_000);

    yield* world.deliverAgain(proposalId);
    expect(world.network.get("camp_1")?.active).toBe(true);
    yield* expectCommitted(world, 60_000);
    const other = yield* world.change({
      dailyBudgetCents: 60_000,
      id: "prop_other",
      kind: "resumeCampaign",
      targetRef: "camp_2",
    });
    expect(other.rejected).toBe("AdSpendCeilingExceeded");
  });

describe("a change that is delivered again after it ran", () => {
  it.live("is verified, and still counts for the 24-hour limit and the total", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* world.sync();
      const proposalId = yield* interruptedChange(world, "prop_twice", 15_000);
      yield* world.deliverAgain(proposalId);

      expect((yield* world.view).proposals[proposalId]?.status).toBe("verified");
      yield* expectCommitted(world, 15_000);
      yield* expectLimited(world, "prop_next", 22_500);

      // It can be rolled back to the budget it was approved from.
      yield* world.advance(48 * HOUR_MS);
      const refused = yield* world.rollback(proposalId);
      yield* world.settle;
      expect(refused).toBeNull();
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("still counts when writes were turned off before it was delivered again", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* world.sync();
      const proposalId = yield* interruptedChange(world, "prop_off", 15_000);
      yield* world.configure({ enableWrites: false });
      yield* world.deliverAgain(proposalId);

      expect(world.applied).toEqual([proposalId]);
      expect((yield* world.view).proposals[proposalId]?.status).toBe("failed");
      yield* expectCommitted(world, 15_000);

      yield* world.configure({});
      yield* expectLimited(world, "prop_next", 22_500);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("still counts when someone changed the budget in between", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* world.sync();
      const proposalId = yield* interruptedChange(world, "prop_between", 15_000);
      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 14_000 });
      yield* world.deliverAgain(proposalId);

      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(14_000);
      expect((yield* world.view).proposals[proposalId]?.status).toBe("failed");
      yield* expectLimited(world, "prop_next", 21_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("doesn't run a second time once it is verified", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      yield* world.outsidePeal("camp_1", { active: true });
      yield* world.deliverAgain(paused.proposalId);

      expect(world.network.get("camp_1")?.active).toBe(true);
      expect(world.applied).toEqual([paused.proposalId]);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("a rollback that ran twice leaves the budget and the total it restored", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* world.sync();
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 15_000,
        id: "prop_back",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      world.hooks.interrupt = true;
      const refused = yield* world.rollback(proposalId);
      yield* world.settle;
      world.hooks.interrupt = false;
      expect(refused).toBeNull();
      yield* world.deliverAgain(proposalId);

      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
      expect((yield* world.view).proposals[proposalId]?.status).toBe("rolledBack");
      yield* expectCommitted(world, 10_000);
    }).pipe(Effect.provide(world.layer));
  });

  // The server stopped after the account heard how the first run ended, but not the proposal.
  it.live("a campaign it started again still counts for the monthly ceiling", () => {
    const world = makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 60_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      // A whole month left: this allows 100,000 a day in total.
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      world.hooks.interruptCommand = "MarkAdChangeVerified";
      const resumed = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_resume",
        kind: "resumeCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptCommand = "";
      expect(resumed.rejected).toBeNull();
      yield* expectPausedThenStartedAgain(world, resumed.proposalId);
      expect((yield* world.view).proposals[resumed.proposalId]?.status).toBe("verified");
    }).pipe(Effect.provide(world.layer));
  });

  it.live("a campaign its rollback started again still counts for the monthly ceiling", () => {
    const world = makeAdsWorld({
      camp_1: { active: true, dailyBudgetCents: 60_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_undone",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptCommand = "MarkAdChangeRolledBack";
      const refused = yield* world.rollback(paused.proposalId);
      yield* world.settle;
      world.hooks.interruptCommand = "";
      expect(refused).toBeNull();
      yield* expectPausedThenStartedAgain(world, paused.proposalId);
      expect((yield* world.view).proposals[paused.proposalId]?.status).toBe("rolledBack");
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a change that ran but whose end was not recorded", () => {
  // The ad network has the change, so running it again undoes whatever came after it. It has to keep
  // its place under the monthly ceiling until that can't happen any more.
  const otherSpends = (world: World) =>
    world.change({
      dailyBudgetCents: 60_000,
      id: "prop_other",
      kind: "resumeCampaign",
      targetRef: "camp_2",
    });

  it.live("leaves no room for another campaign after a pause, as it may start again", () => {
    const world = makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 60_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      // A whole month left: this allows 100,000 a day in total.
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      world.hooks.interruptCommand = "MarkAdChangeVerified";
      const resumed = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_resume",
        kind: "resumeCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptCommand = "";
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      expect(paused.rejected).toBeNull();
      expect((yield* otherSpends(world)).rejected).toBe("AdSpendCeilingExceeded");

      yield* world.deliverAgain(resumed.proposalId);
      expect(world.network.get("camp_1")?.active).toBe(true);
      expect(world.network.get("camp_2")?.active).toBe(false);
      yield* expectCommitted(world, 60_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("leaves no room either when a rollback started the campaign", () => {
    const world = makeAdsWorld({
      camp_1: { active: true, dailyBudgetCents: 60_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      const undone = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_undone",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptCommand = "MarkAdChangeRolledBack";
      const refused = yield* world.rollback(undone.proposalId);
      yield* world.settle;
      world.hooks.interruptCommand = "";
      expect(refused).toBeNull();
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      expect(paused.rejected).toBeNull();
      expect((yield* otherSpends(world)).rejected).toBe("AdSpendCeilingExceeded");

      yield* world.deliverAgain(undone.proposalId);
      expect(world.network.get("camp_1")?.active).toBe(true);
      expect(world.network.get("camp_2")?.active).toBe(false);
      yield* expectCommitted(world, 60_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("doesn't run again once the proposal says that it ran", () => {
    const world = makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 60_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      world.hooks.interruptCommand = "SettleAdAccountChange";
      const resumed = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_resume",
        kind: "resumeCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptCommand = "";
      expect((yield* world.view).proposals[resumed.proposalId]?.status).toBe("verified");
      yield* expectCommitted(world, 60_000);
      yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      yield* world.deliverAgain(resumed.proposalId);

      expect(world.network.get("camp_1")?.active).toBe(false);
      expect(world.applied).toEqual(["prop_resume", "prop_pause"]);

      // The next sync reads that nothing runs, and what was held is free again.
      yield* world.sync();
      yield* expectCommitted(world, 0);
      expect((yield* otherSpends(world)).rejected).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a change that failed without a clear answer", () => {
  // Rolling back retries on the real clock before it gives up.
  it.live("counts for the budget a rollback may have raised it to", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* world.sync();
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 12_000,
        id: "prop_lowered",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      yield* expectCommitted(world, 12_000);

      world.hooks.failAfterWrite = true;
      const refused = yield* world.rollback(proposalId);
      yield* world.settle;
      world.hooks.failAfterWrite = false;
      expect(refused).toBeNull();
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(20_000);
      yield* expectCommitted(world, 20_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("counts for the higher budget until a sync reads what runs", () => {
    const world = makeAdsWorld({
      camp_1: { active: true, dailyBudgetCents: 50_000 },
      camp_2: { active: false, dailyBudgetCents: 40_000 },
    });
    const resume = (id: string) =>
      world.change({
        dailyBudgetCents: 40_000,
        id,
        kind: "resumeCampaign",
        targetRef: "camp_2",
      });

    return Effect.gen(function* () {
      yield* world.connect;
      // A whole month left: this allows 100,000 a day in total.
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();
      world.hooks.failAfterWrite = true;
      yield* world.change({
        dailyBudgetCents: 70_000,
        id: "prop_unclear",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      world.hooks.failAfterWrite = false;

      yield* expectCommitted(world, 70_000);
      expect((yield* resume("prop_over")).rejected).toBe("AdSpendCeilingExceeded");

      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 50_000 });
      yield* world.sync();
      yield* expectCommitted(world, 50_000);
      expect((yield* resume("prop_fits")).rejected).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });
});
