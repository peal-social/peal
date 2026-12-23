import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AdAccountState, budgetsNewerThan } from "../src/ads/AdAccount.aggregate.ts";
import { adAccountId, HOUR_MS, makeAdsWorld, workspaceId } from "./support/adNetwork.ts";

/** Ten days are left in the month, so this allows 100,000 a day over all campaigns. */
const CEILING = { monthlySpendCeilingCents: 1_000_000 };

type World = ReturnType<typeof makeAdsWorld>;

const expectCommitted = (world: World, dailyBudgetCents: number) =>
  world.view.pipe(
    Effect.map((ads) => {
      expect(ads.accounts[adAccountId]?.committedDailyBudgetCents).toBe(dailyBudgetCents);
    }),
  );

/** Proposes and approves a change, and checks which rejection it met, or `null` when it ran. */
const expectChange = (
  world: World,
  id: string,
  kind: "createPausedCampaign" | "pauseCampaign" | "resumeCampaign" | "updateBudget",
  targetRef: string,
  dailyBudgetCents: number,
  rejection: string | null,
) =>
  world.change({ dailyBudgetCents, id, kind, targetRef }).pipe(
    Effect.map((outcome) => {
      expect(outcome.rejected).toBe(rejection);
    }),
  );

describe("what an account has committed follows the ad network", () => {
  it.effect("a new budget on a paused campaign doesn't hide another one that runs", () => {
    const world = makeAdsWorld({
      camp_a: { active: false, dailyBudgetCents: 40_000 },
      camp_b: { active: true, dailyBudgetCents: 90_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      yield* expectChange(world, "prop_1", "updateBudget", "camp_a", 50_000, null);
      yield* world.configure(CEILING);
      yield* world.sync();
      yield* expectCommitted(world, 90_000);

      yield* expectChange(
        world,
        "prop_2",
        "resumeCampaign",
        "camp_a",
        50_000,
        "AdSpendCeilingExceeded",
      );
      expect(world.network.get("camp_a")?.active).toBe(false);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a pause approved after the campaign stopped frees nothing twice", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 60_000 },
      camp_b: { active: true, dailyBudgetCents: 60_000 },
      camp_c: { active: false, dailyBudgetCents: 90_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      yield* world.sync();
      const pause = yield* world.propose({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_a",
      });
      yield* world.outsidePeal("camp_a", { active: false });
      yield* world.sync();

      const refused = yield* world.approve(pause, { seenDailyBudgetCents: 0 });
      yield* world.settle;
      expect(refused).toBeNull();
      yield* expectCommitted(world, 60_000);
      yield* expectChange(
        world,
        "prop_c",
        "resumeCampaign",
        "camp_c",
        90_000,
        "AdSpendCeilingExceeded",
      );
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("campaigns on a shared budget count once, for as long as one of them runs", () => {
    const shared = { active: true, budgetRef: "budget_shared", dailyBudgetCents: 60_000 };
    const world = makeAdsWorld({
      camp_a: { ...shared },
      camp_b: { ...shared },
      camp_c: { active: false, dailyBudgetCents: 30_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      yield* world.sync();
      yield* expectCommitted(world, 60_000);

      yield* expectChange(world, "prop_more", "updateBudget", "camp_a", 80_000, null);
      yield* world.outsidePeal("camp_b", { dailyBudgetCents: 80_000 });
      yield* expectCommitted(world, 80_000);

      yield* expectChange(world, "prop_a", "pauseCampaign", "camp_a", 0, null);
      yield* expectCommitted(world, 80_000);
      yield* world.sync();
      yield* expectChange(
        world,
        "prop_c1",
        "resumeCampaign",
        "camp_c",
        30_000,
        "AdSpendCeilingExceeded",
      );

      yield* expectChange(world, "prop_b", "pauseCampaign", "camp_b", 0, null);
      yield* expectCommitted(world, 0);
      yield* expectChange(world, "prop_c2", "resumeCampaign", "camp_c", 30_000, null);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a sync that read the network before a change was over doesn't undo it", () => {
    const world = makeAdsWorld({
      camp_a: { active: false, dailyBudgetCents: 90_000 },
      camp_b: { active: false, dailyBudgetCents: 90_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const before = world.readRunning();
      yield* world.advance(1000);
      yield* expectChange(world, "prop_a", "resumeCampaign", "camp_a", 90_000, null);

      yield* world.sync({ running: before });
      yield* expectCommitted(world, 90_000);
      yield* expectChange(
        world,
        "prop_b",
        "resumeCampaign",
        "camp_b",
        90_000,
        "AdSpendCeilingExceeded",
      );
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a sync can't replace a budget whose change still has to run", () => {
    const world = makeAdsWorld({ camp_a: { active: false, dailyBudgetCents: 90_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const proposalId = yield* world.propose({
        dailyBudgetCents: 90_000,
        id: "prop_a",
        kind: "resumeCampaign",
        targetRef: "camp_a",
      });
      const refused = yield* world.approve(proposalId, { seenDailyBudgetCents: 90_000 });
      expect(refused).toBeNull();
      const beforeItRan = { budgets: [], readAtMs: world.readRunning().readAtMs + 30_000 };

      yield* world.sync({ running: beforeItRan });
      expect(world.network.get("camp_a")?.active).toBe(true);
      yield* expectCommitted(world, 90_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a budget rolled back while its campaign runs", () => {
  // The first change was approved while campaign A was paused, so it counted for nothing then.
  const rollBackAfterStart = <E, R>(start: (world: World) => Effect.Effect<void, E, R>) => {
    const world = makeAdsWorld({
      camp_a: { active: false, dailyBudgetCents: 50_000 },
      camp_b: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const raised = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_raise",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      yield* world.sync();
      yield* start(world);
      yield* world.sync();
      yield* expectCommitted(world, 60_000);

      const refused = yield* world.rollback(raised.proposalId);
      yield* world.settle;
      expect(refused).toBeNull();
      expect(world.network.get("camp_a")).toMatchObject({ active: true, dailyBudgetCents: 50_000 });
      yield* expectCommitted(world, 50_000);
      yield* expectChange(
        world,
        "prop_b",
        "resumeCampaign",
        "camp_b",
        60_000,
        "AdSpendCeilingExceeded",
      );
    }).pipe(Effect.provide(world.layer));
  };

  it.effect("still counts for the restored budget after Peal started it", () =>
    rollBackAfterStart((world) =>
      expectChange(world, "prop_go", "resumeCampaign", "camp_a", 60_000, null),
    ),
  );

  it.effect("still counts for the restored budget after someone else started it", () =>
    rollBackAfterStart((world) => world.outsidePeal("camp_a", { active: true })),
  );
});

describe("campaigns Peal created", () => {
  it.effect("count once when they are resumed, before and after a sync", () => {
    const world = makeAdsWorld({ camp_other: { active: false, dailyBudgetCents: 30_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      yield* expectChange(world, "prop_new", "createPausedCampaign", "new", 40_000, null);
      yield* expectChange(world, "prop_go", "resumeCampaign", "created_1", 40_000, null);
      yield* expectCommitted(world, 40_000);

      yield* world.sync();
      yield* expectCommitted(world, 40_000);
      yield* expectChange(world, "prop_two", "resumeCampaign", "camp_other", 30_000, null);
      yield* expectCommitted(world, 70_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("stop counting once a sync sees that they don't run", () => {
    const world = makeAdsWorld();

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      for (const id of ["prop_1", "prop_2", "prop_3", "prop_4"]) {
        yield* expectChange(world, id, "createPausedCampaign", "placeholder", 30_000, null);
        yield* world.sync();
        yield* expectCommitted(world, 0);
      }
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("stop counting when their creation is rolled back", () => {
    const world = makeAdsWorld();

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const created = yield* world.change({
        dailyBudgetCents: 40_000,
        id: "prop_new",
        kind: "createPausedCampaign",
        targetRef: "new",
      });
      yield* expectChange(world, "prop_go", "resumeCampaign", "created_1", 40_000, null);

      const refused = yield* world.rollback(created.proposalId);
      yield* world.settle;
      expect(refused).toBeNull();
      expect(world.network.has("created_1")).toBe(false);
      yield* expectCommitted(world, 0);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a budget change that never ran", () => {
  const stalePending = (world: World, dailyBudgetCents: number) =>
    world.propose({
      dailyBudgetCents,
      id: "prop_stale",
      kind: "updateBudget",
      targetRef: "camp_1",
    });

  it.effect("makes no room for a larger one", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 50_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const pending = yield* stalePending(world, 60_000);
      yield* world.advance(72 * HOUR_MS);
      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 5000 });
      yield* expectChange(
        world,
        "prop_jump_1",
        "updateBudget",
        "camp_1",
        60_000,
        "AdBudgetChangeLimitExceeded",
      );

      // Refused while the old approval still waits to run, and after it failed.
      const second = yield* world.propose({
        dailyBudgetCents: 60_000,
        id: "prop_jump_2",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const approvedStale = yield* world.approve(pending, { seenDailyBudgetCents: 60_000 });
      const whileWaiting = yield* world.approve(second, { seenDailyBudgetCents: 60_000 });
      expect([approvedStale, whileWaiting]).toEqual([null, "AdBudgetChangeLimitExceeded"]);
      yield* world.settle;
      expect((yield* world.view).proposals[pending]?.status).toBe("failed");
      yield* expectChange(
        world,
        "prop_jump_3",
        "updateBudget",
        "camp_1",
        60_000,
        "AdBudgetChangeLimitExceeded",
      );
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(5000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("doesn't hold back one that fits", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 5000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const pending = yield* stalePending(world, 7000);
      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 50_000 });
      const approved = yield* world.approve(pending, { seenDailyBudgetCents: 7000 });
      yield* world.settle;
      expect(approved).toBeNull();

      yield* expectChange(world, "prop_fits", "updateBudget", "camp_1", 60_000, null);
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(60_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("still counts when it may have gone through", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      world.hooks.failAfterWrite = true;
      yield* expectChange(world, "prop_lost", "updateBudget", "camp_1", 15_000, null);
      world.hooks.failAfterWrite = false;

      yield* expectChange(
        world,
        "prop_more",
        "updateBudget",
        "camp_1",
        16_000,
        "AdBudgetChangeLimitExceeded",
      );
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(15_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a rollback doesn't raise a budget that someone lowered elsewhere", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      // One rollback would raise what the change lowered, the other would lower what it raised.
      for (const [index, dailyBudgetCents] of [14_000, 24_000].entries()) {
        yield* world.outsidePeal("camp_1", { dailyBudgetCents: 20_000 });
        const changed = yield* world.change({
          dailyBudgetCents,
          id: `prop_${String(index)}`,
          kind: "updateBudget",
          targetRef: "camp_1",
        });
        yield* world.advance(48 * HOUR_MS);
        yield* world.outsidePeal("camp_1", { dailyBudgetCents: 2000 });

        const refused = yield* world.rollback(changed.proposalId);
        yield* world.settle;
        expect(refused).toBeNull();
        expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(2000);
        expect((yield* world.view).proposals[changed.proposalId]?.status).toBe("verified");
      }
    }).pipe(Effect.provide(world.layer));
  });
});

it("budgets committed before changes were settled are replaced by the first sync", () => {
  const account = Schema.decodeSync(AdAccountState)({
    _tag: "Connected",
    adAccountId,
    ceiling: { currency: "USD", dailyBudgetCapCents: 5000, monthlySpendCeilingCents: 90_000 },
    committedDailyBudgetCents: 5000,
    committedTargetBudgets: [{ dailyBudgetCents: 5000, targetRef: "camp_1" }],
    currency: "USD",
    currentMonthSpendCents: 0,
    defaultAttributionWindow: "7d_click",
    displayName: "Synthetic ads",
    externalAccountId: "act_1",
    network: "meta",
    status: "writesApproved",
    vaultRef: "vault:ads:1",
    workspaceId,
  });

  expect(account).toMatchObject({
    committedTargetBudgets: [
      {
        confirmed: false,
        dailyBudgetCents: 5000,
        earlierChangeIds: [],
        overlapped: false,
        settledAtMs: 0,
        targetRef: "camp_1",
      },
    ],
    runningBudgets: [],
  });
  expect(
    account._tag === "Connected" ? budgetsNewerThan(account.committedTargetBudgets, 1) : null,
  ).toEqual([]);
});
