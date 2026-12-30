import { describe, expect, it } from "@effect/vitest";
import type { AdChangeProposalId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AdAccountState } from "../src/ads/AdAccount.aggregate.ts";
import { adAccountId, HOUR_MS, makeAdsWorld, workspaceId } from "./support/adNetwork.ts";

/** A whole month is left, so this allows 100,000 a day over all campaigns. */
const CEILING = { monthlySpendCeilingCents: 3_100_000 };

type World = ReturnType<typeof makeAdsWorld>;

const expectCommitted = (world: World, dailyBudgetCents: number) =>
  world.view.pipe(
    Effect.map((ads) => {
      expect(ads.accounts[adAccountId]?.committedDailyBudgetCents).toBe(dailyBudgetCents);
    }),
  );

const statusOf = (world: World, proposalId: string) =>
  world.view.pipe(Effect.map((ads) => ads.proposals[proposalId]?.status));

const expectStatus = (
  world: World,
  { proposalId, status }: { readonly proposalId: string; readonly status: string },
) =>
  statusOf(world, proposalId).pipe(
    Effect.map((current) => {
      expect(current).toBe(status);
    }),
  );

/** Approves with the amount on the card, and checks which rejection that met, or `null`. */
const expectApproval = (
  world: World,
  proposalId: AdChangeProposalId,
  seenDailyBudgetCents: number,
  rejection: string | null,
) =>
  world.approve(proposalId, { seenDailyBudgetCents }).pipe(
    Effect.map((rejected) => {
      expect(rejected).toBe(rejection);
    }),
  );

const expectRollback = (world: World, proposalId: AdChangeProposalId, rejection: string | null) =>
  world.rollback(proposalId).pipe(
    Effect.map((rejected) => {
      expect(rejected).toBe(rejection);
    }),
  );

const setBudget = (world: World, id: string, dailyBudgetCents: number) =>
  world.change({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" });

const resume = (
  id: string,
  {
    dailyBudgetCents,
    targetRef,
  }: { readonly dailyBudgetCents: number; readonly targetRef: string },
) => ({
  dailyBudgetCents,
  id,
  kind: "resumeCampaign" as const,
  targetRef,
});

describe("the room a lower budget or a pause makes", () => {
  it.effect("isn't there until the ad network has the lower budget", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 90_000 },
      camp_b: { active: false, dailyBudgetCents: 40_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const lower = yield* world.propose({
        dailyBudgetCents: 50_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_a",
      });
      const other = yield* world.propose(
        resume("prop_resume", { dailyBudgetCents: 40_000, targetRef: "camp_b" }),
      );
      yield* world.outsidePeal("camp_a", { dailyBudgetCents: 85_000 });

      const lowered = yield* world.approve(lower, { seenDailyBudgetCents: 50_000 });
      const resumed = yield* world.approve(other, { seenDailyBudgetCents: 40_000 });
      expect([lowered, resumed]).toEqual([null, "AdSpendCeilingExceeded"]);

      yield* world.settle;
      yield* expectStatus(world, { proposalId: lower, status: "failed" });
      expect(world.network.get("camp_b")?.active).toBe(false);
      yield* expectCommitted(world, 90_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("isn't there while a pause was interrupted, and is once the pause ran", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 90_000 },
      camp_b: { active: false, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      world.hooks.interruptBefore = true;
      const pause = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_a",
      });
      world.hooks.interruptBefore = false;
      expect(pause.rejected).toBeNull();

      const early = yield* world.change(
        resume("prop_early", { dailyBudgetCents: 50_000, targetRef: "camp_b" }),
      );
      expect(early.rejected).toBe("AdSpendCeilingExceeded");

      yield* world.deliverAgain(pause.proposalId);
      yield* expectCommitted(world, 0);
      const later = yield* world.change(
        resume("prop_later", { dailyBudgetCents: 50_000, targetRef: "camp_b" }),
      );
      expect(later.rejected).toBeNull();
      yield* expectCommitted(world, 50_000);
    }).pipe(Effect.provide(world.layer));
  });

  // The second run asks for permission at a later time than the first.
  it.live("is measured from a budget someone raised after the proposal", () => {
    const world = makeAdsWorld({
      camp_a: { active: true, dailyBudgetCents: 50_000 },
      camp_b: { active: false, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const pause = yield* world.propose({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_a",
      });
      yield* world.outsidePeal("camp_a", { dailyBudgetCents: 90_000 });
      yield* world.sync();
      world.hooks.interruptBefore = true;
      yield* expectApproval(world, pause, 0, null);
      yield* world.settle;
      yield* expectCommitted(world, 90_000);

      const early = yield* world.change(
        resume("prop_early", { dailyBudgetCents: 50_000, targetRef: "camp_b" }),
      );
      expect(early.rejected).toBe("AdSpendCeilingExceeded");

      // Without a clear answer, the campaign may still run on the raised budget.
      yield* world.configure({ ...CEILING, enableWrites: false });
      world.hooks.interruptBefore = false;
      yield* world.deliverAgain(pause);
      yield* expectStatus(world, { proposalId: pause, status: "outcomeUnknown" });
      yield* expectCommitted(world, 90_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("isn't there while a rollback that pauses a campaign waits to run", () => {
    const world = makeAdsWorld({
      camp_a: { active: false, dailyBudgetCents: 90_000 },
      camp_b: { active: false, dailyBudgetCents: 50_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const started = yield* world.change(
        resume("prop_go", { dailyBudgetCents: 90_000, targetRef: "camp_a" }),
      );
      const other = yield* world.propose(
        resume("prop_other", { dailyBudgetCents: 50_000, targetRef: "camp_b" }),
      );

      const undone = yield* world.rollback(started.proposalId);
      const early = yield* world.approve(other, { seenDailyBudgetCents: 50_000 });
      expect([undone, early]).toEqual([null, "AdSpendCeilingExceeded"]);

      yield* world.settle;
      yield* expectCommitted(world, 0);
      yield* expectApproval(world, other, 50_000, null);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a campaign on a shared budget adds nothing while its pause waits", () => {
    const shared = { active: true, budgetRef: "budget_shared", dailyBudgetCents: 60_000 };
    const world = makeAdsWorld({ camp_a: { ...shared }, camp_b: { ...shared } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      const pause = yield* world.propose({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_a",
      });
      world.hooks.refusals = Number.POSITIVE_INFINITY;
      yield* expectApproval(world, pause, 0, null);
      yield* world.settle;

      yield* expectStatus(world, { proposalId: pause, status: "failed" });
      yield* expectCommitted(world, 60_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a change replaced by a later one still counts for what it set", () => {
    const world = makeAdsWorld({ camp_1: { active: false, dailyBudgetCents: 40_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      world.hooks.interruptBefore = true;
      const raise = yield* setBudget(world, "prop_raise", 60_000);
      world.hooks.interruptBefore = false;

      // Started on its old budget while the new one still waits.
      const started = yield* world.change(
        resume("prop_go", { dailyBudgetCents: 40_000, targetRef: "camp_1" }),
      );
      expect([raise.rejected, started.rejected]).toEqual([null, null]);
      yield* world.deliverAgain(raise.proposalId);

      expect(world.network.get("camp_1")).toEqual({ active: true, dailyBudgetCents: 60_000 });
      yield* expectCommitted(world, 60_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("two changes to one campaign that wait at the same time", () => {
  // The first change runs again at a later time than it was stopped.
  it.live("the first still counts once the second ran, until it is over too", () => {
    const world = makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 40_000 },
      camp_2: { active: false, dailyBudgetCents: 60_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      world.hooks.interruptBefore = true;
      const raise = yield* setBudget(world, "prop_raise", 60_000);
      world.hooks.interruptBefore = false;
      const started = yield* world.change(
        resume("prop_go", { dailyBudgetCents: 40_000, targetRef: "camp_1" }),
      );
      expect([raise.rejected, started.rejected]).toEqual([null, null]);
      yield* expectCommitted(world, 60_000);

      const early = yield* world.change(
        resume("prop_early", { dailyBudgetCents: 60_000, targetRef: "camp_2" }),
      );
      expect(early.rejected).toBe("AdSpendCeilingExceeded");
      yield* world.sync();
      const synced = yield* world.change(
        resume("prop_synced", { dailyBudgetCents: 60_000, targetRef: "camp_2" }),
      );
      expect(synced.rejected).toBe("AdSpendCeilingExceeded");

      yield* world.deliverAgain(raise.proposalId);
      expect(world.network.get("camp_1")).toEqual({ active: true, dailyBudgetCents: 60_000 });
      yield* expectCommitted(world, 60_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("an earlier one that fails doesn't take back what the later one set", () => {
    const world = makeAdsWorld({
      camp_1: { active: true, dailyBudgetCents: 40_000 },
      camp_2: { active: false, dailyBudgetCents: 45_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure(CEILING);
      world.hooks.interruptBefore = true;
      const pause = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      world.hooks.interruptBefore = false;
      const raise = yield* setBudget(world, "prop_raise", 60_000);
      expect([pause.rejected, raise.rejected]).toEqual([null, null]);
      world.hooks.refusals = 1;
      yield* world.deliverAgain(pause.proposalId);

      yield* expectStatus(world, { proposalId: pause.proposalId, status: "outcomeUnknown" });
      expect(world.network.get("camp_1")).toEqual({ active: true, dailyBudgetCents: 60_000 });
      yield* expectCommitted(world, 60_000);
      const early = yield* world.change(
        resume("prop_early", { dailyBudgetCents: 45_000, targetRef: "camp_2" }),
      );
      expect(early.rejected).toBe("AdSpendCeilingExceeded");

      // Both are over, so the next sync says what runs.
      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 30_000 });
      yield* world.sync();
      yield* expectCommitted(world, 30_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("an account whose running campaigns were never read", () => {
  const unread = () =>
    makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 50_000 },
      camp_2: { active: true, dailyBudgetCents: 90_000 },
    });

  it.effect("can't add spend until the first sync", () => {
    const world = unread();

    return Effect.gen(function* () {
      yield* world.connectUnread;
      yield* world.configure(CEILING);
      for (const change of [
        resume("prop_resume", { dailyBudgetCents: 50_000, targetRef: "camp_1" }),
        {
          ...resume("prop_raise", { dailyBudgetCents: 95_000, targetRef: "camp_2" }),
          kind: "updateBudget" as const,
        },
        {
          ...resume("prop_new", { dailyBudgetCents: 5000, targetRef: "new" }),
          kind: "createPausedCampaign" as const,
        },
      ]) {
        expect((yield* world.change(change)).rejected).toBe("AdRunningBudgetsUnread");
      }
      expect(world.applied).toEqual([]);

      yield* world.sync();
      const over = yield* world.change(
        resume("prop_after", { dailyBudgetCents: 50_000, targetRef: "camp_1" }),
      );
      expect(over.rejected).toBe("AdSpendCeilingExceeded");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("can still lower a budget, pause a campaign and block a keyword", () => {
    const world = unread();

    return Effect.gen(function* () {
      yield* world.connectUnread;
      yield* world.configure(CEILING);
      const campaign = { dailyBudgetCents: 0, targetRef: "camp_2" };
      const lowered = yield* world.change({
        ...campaign,
        dailyBudgetCents: 60_000,
        id: "prop_lower",
        kind: "updateBudget",
      });
      const paused = yield* world.change({ ...campaign, id: "prop_pause", kind: "pauseCampaign" });
      const blocked = yield* world.change({
        ...campaign,
        id: "prop_keyword",
        kind: "addNegativeKeyword",
      });
      expect([lowered.rejected, paused.rejected, blocked.rejected]).toEqual([null, null, null]);
      expect(world.network.get("camp_2")).toEqual({ active: false, dailyBudgetCents: 60_000 });

      // Starting it again adds spend.
      yield* expectRollback(world, paused.proposalId, "AdRunningBudgetsUnread");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("is read again after it was reconnected, even when nothing changed", () => {
    const world = makeAdsWorld({ camp_1: { active: false, dailyBudgetCents: 50_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.connectUnread;
      yield* world.configure(CEILING);
      const early = yield* world.change(
        resume("prop_early", { dailyBudgetCents: 50_000, targetRef: "camp_1" }),
      );
      expect(early.rejected).toBe("AdRunningBudgetsUnread");

      yield* world.sync();
      const later = yield* world.change(
        resume("prop_later", { dailyBudgetCents: 50_000, targetRef: "camp_1" }),
      );
      expect(later.rejected).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });

  it("is what an account saved before this was recorded decodes as", () => {
    const account = Schema.decodeSync(AdAccountState)({
      _tag: "Connected",
      adAccountId,
      ceiling: { currency: "USD", dailyBudgetCapCents: 5000, monthlySpendCeilingCents: 90_000 },
      committedDailyBudgetCents: 0,
      committedTargetBudgets: [],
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

    expect(account).toMatchObject({ runningBudgetsRead: false });
  });
});

describe("a change that stops before Peal recorded how it ended", () => {
  const stopAt = (command: string) =>
    Effect.gen(function* () {
      const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

      yield* Effect.gen(function* () {
        yield* world.connect;
        yield* world.configure({});
        world.hooks.refusals = Number.POSITIVE_INFINITY;
        world.hooks.interruptCommand = command;
        const { proposalId } = yield* setBudget(world, "prop_1", 15_000);
        world.hooks.refusals = 0;
        world.hooks.interruptCommand = "";
        yield* world.deliverAgain(proposalId);

        const ran = (yield* statusOf(world, proposalId)) === "verified";
        const live = world.network.get("camp_1")?.dailyBudgetCents ?? 0;
        expect(live).toBe(ran ? 15_000 : 10_000);
        yield* expectCommitted(world, 15_000);

        // 50% in 24 hours, measured from where the day started.
        const next = yield* setBudget(world, "prop_2", 22_500);
        expect(next.rejected).toBe("AdBudgetChangeLimitExceeded");
      }).pipe(Effect.provide(world.layer));

      return world.applied.length;
    });

  it.effect("runs again and is still in the 24-hour history when the failure wasn't recorded", () =>
    Effect.gen(function* () {
      const runs = yield* stopAt("MarkAdChangeFailed");
      expect(runs).toBe(2);
    }),
  );

  it.effect("doesn't run again once the failure was recorded", () =>
    Effect.gen(function* () {
      const runs = yield* stopAt("SettleAdAccountChange");
      expect(runs).toBe(1);
    }),
  );

  it.live("a rollback that failed doesn't run again either", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* setBudget(world, "prop_1", 12_000);
      world.hooks.refusals = Number.POSITIVE_INFINITY;
      world.hooks.interruptCommand = "SettleAdAccountChange";
      yield* expectRollback(world, proposalId, null);
      yield* world.settle;
      world.hooks.refusals = 0;
      world.hooks.interruptCommand = "";
      yield* world.deliverAgain(proposalId);

      yield* expectStatus(world, { proposalId, status: "verified" });
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(12_000);
      yield* expectCommitted(world, 20_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a rollback without a clear answer", () => {
  // Rolling back retries on the real clock before it gives up.
  it.live("may have run, even when its last attempt was refused", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* setBudget(world, "prop_lower", 14_000);
      yield* world.advance(48 * HOUR_MS);
      world.hooks.failAfterWrite = true;
      world.hooks.refuseRetries = true;
      yield* expectRollback(world, proposalId, null);
      yield* world.settle;
      world.hooks.failAfterWrite = false;
      world.hooks.refuseRetries = false;

      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(20_000);
      yield* expectCommitted(world, 20_000);

      // The budget was 14,000 when the day started. Trying the rollback again doesn't forget that.
      world.hooks.refusals = Number.POSITIVE_INFINITY;
      yield* expectRollback(world, proposalId, null);
      yield* world.settle;
      world.hooks.refusals = 0;
      const next = yield* setBudget(world, "prop_more", 22_000);
      expect(next.rejected).toBe("AdBudgetChangeLimitExceeded");
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a status change that is delivered again after it ran", () => {
  it.effect("is rolled back to the status before its first run", () => {
    const world = makeAdsWorld({
      camp_1: { active: false, dailyBudgetCents: 40_000 },
      camp_2: { active: true, dailyBudgetCents: 30_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      for (const [targetRef, kind, startsActive] of [
        ["camp_1", "resumeCampaign", false],
        ["camp_2", "pauseCampaign", true],
      ] as const) {
        world.hooks.interrupt = true;
        const { proposalId } = yield* world.change({
          dailyBudgetCents: kind === "pauseCampaign" ? 0 : 40_000,
          id: `prop_${targetRef}`,
          kind,
          targetRef,
        });
        world.hooks.interrupt = false;
        expect(world.network.get(targetRef)?.active).toBe(!startsActive);
        yield* world.deliverAgain(proposalId);

        yield* expectRollback(world, proposalId, null);
        yield* world.settle;
        yield* expectStatus(world, { proposalId, status: "rolledBack" });
        expect(world.network.get(targetRef)?.active).toBe(startsActive);
      }
      yield* expectCommitted(world, 30_000);
    }).pipe(Effect.provide(world.layer));
  });
});
