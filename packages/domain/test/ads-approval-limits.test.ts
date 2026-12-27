import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AdAccountState } from "../src/ads/AdAccount.aggregate.ts";
import { AdChangeProposalState } from "../src/ads/AdChangeProposal.aggregate.ts";
import {
  adAccountId,
  agent,
  agentKeyId,
  HOUR_MS,
  makeAdsWorld,
  owner,
  ownerId,
  ownerOnFreePlan,
  ownerOnLastDayOfMonth,
  workspaceId,
} from "./support/adNetwork.ts";

describe("ad change approval shows and runs the same budget", () => {
  it.effect("shows the budget that will run and who proposed it, not the proposer's text", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 40_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const fromAgent = yield* world.propose({
        currentValue: "$4.00/day",
        dailyBudgetCents: 50_000,
        id: "prop_text",
        kind: "updateBudget",
        proposedValue: "$5.00/day",
        targetRef: "camp_1",
      });
      const fromOwner = yield* world.propose({
        actor: owner,
        dailyBudgetCents: 0,
        id: "prop_member",
        kind: "pauseCampaign",
        proposedValue: "ACTIVE",
        targetRef: "camp_1",
      });

      const { proposals } = yield* world.view;
      expect(proposals[fromAgent]).toMatchObject({
        currentDailyBudgetCents: 40_000,
        currentValue: "400.00 USD/day",
        proposedByCredentialId: agentKeyId,
        proposedByKind: "agent",
        proposedByUserId: ownerId,
        proposedDailyBudgetCents: 50_000,
        proposedValue: "500.00 USD/day",
        targetRef: "camp_1",
      });
      expect(proposals[fromOwner]).toMatchObject({
        proposedByKind: "member",
        proposedByUserId: ownerId,
        proposedValue: "Paused",
      });
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("refuses an approval that carries another amount than the proposal", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 40_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const proposalId = yield* world.propose({
        dailyBudgetCents: 50_000,
        id: "prop_seen",
        kind: "updateBudget",
        targetRef: "camp_1",
      });

      const approval1 = yield* world.approve(proposalId, { seenDailyBudgetCents: 500 });

      expect(approval1).toBe("AdChangeAmountMismatch");
      yield* world.settle;
      expect(world.applied).toEqual([]);

      const approval2 = yield* world.approve(proposalId, { seenDailyBudgetCents: 50_000 });

      expect(approval2).toBeNull();
      yield* world.settle;
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(50_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("fails the change when the live budget moved after the owner approved it", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const proposalId = yield* world.propose({
        dailyBudgetCents: 15_000,
        id: "prop_moved",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const campaign = world.network.get("camp_1");
      if (campaign !== undefined) {
        campaign.dailyBudgetCents = 5000;
      }

      const approval3 = yield* world.approve(proposalId, { seenDailyBudgetCents: 15_000 });

      expect(approval3).toBeNull();
      yield* world.settle;
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(5000);
      expect((yield* world.view).proposals[proposalId]?.status).toBe("failed");
    }).pipe(Effect.provide(world.layer));
  });
});

describe("24-hour budget change limit", () => {
  it.effect(
    "refuses a jump past the default limit whatever current budget the proposer claims",
    () => {
      const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

      return Effect.gen(function* () {
        yield* world.connect;
        yield* world.configure({});

        const jump = yield* world.change({
          currentValue: "$150.00/day",
          dailyBudgetCents: 16_000,
          id: "prop_jump",
          kind: "updateBudget",
          targetRef: "camp_1",
        });
        expect(jump.rejected).toBe("AdBudgetChangeLimitExceeded");
        expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect(
    "measures a lower budget from before the first change, not from the current one",
    () => {
      const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

      return Effect.gen(function* () {
        yield* world.connect;
        yield* world.configure({});
        const step = (id: string, dailyBudgetCents: number) =>
          world.change({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" });

        expect((yield* step("prop_150", 15_000)).rejected).toBeNull();
        // 60 is 60% under 150, but only 40% under the 100 it started from.
        expect((yield* step("prop_60", 6000)).rejected).toBeNull();
        expect((yield* step("prop_49", 4900)).rejected).toBe("AdBudgetChangeLimitExceeded");
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect("adds up several changes made within 24 hours", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const step = (id: string, dailyBudgetCents: number) =>
        world.change({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" });

      expect((yield* step("prop_1", 14_000)).rejected).toBeNull();
      yield* world.advance(23 * HOUR_MS);
      expect((yield* step("prop_2", 16_000)).rejected).toBe("AdBudgetChangeLimitExceeded");
      expect((yield* step("prop_3", 15_000)).rejected).toBeNull();
      // The first change left the window, but 14,000 -> 15,000 is still inside it.
      yield* world.advance(2 * HOUR_MS);
      expect((yield* step("prop_4", 22_000)).rejected).toBe("AdBudgetChangeLimitExceeded");
      expect((yield* step("prop_5", 21_000)).rejected).toBeNull();
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(21_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("counts two campaigns that share one budget as one", () => {
    const shared = { active: true, budgetRef: "budget_shared", dailyBudgetCents: 10_000 };
    const world = makeAdsWorld({ camp_1: { ...shared }, camp_2: { ...shared } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const first = yield* world.change({
        dailyBudgetCents: 15_000,
        id: "prop_shared_1",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const second = world.network.get("camp_2");
      if (second !== undefined) {
        second.dailyBudgetCents = 15_000;
      }
      const again = yield* world.change({
        dailyBudgetCents: 22_000,
        id: "prop_shared_2",
        kind: "updateBudget",
        targetRef: "camp_2",
      });

      expect(first.rejected).toBeNull();
      expect(again.rejected).toBe("AdBudgetChangeLimitExceeded");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("uses the owner's own limit and keeps it when only the caps change", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ max24hBudgetDeltaPct: 10 });
      yield* world.configure({ dailyBudgetCapCents: 90_000 });

      const over = yield* world.change({
        dailyBudgetCents: 11_100,
        id: "prop_own_1",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const within = yield* world.change({
        dailyBudgetCents: 11_000,
        id: "prop_own_2",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      expect(over.rejected).toBe("AdBudgetChangeLimitExceeded");
      expect(within.rejected).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });

  // Reading retries on the real clock before it gives up.
  it.live("refuses a budget change when the current budget could not be read", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });
    world.hooks.failReads = true;

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const unread = yield* world.change({
        currentValue: "$100.00/day",
        dailyBudgetCents: 10_500,
        id: "prop_unread",
        kind: "updateBudget",
        targetRef: "camp_1",
      });

      expect(unread.rejected).toBe("AdBudgetUnverified");
    }).pipe(Effect.provide(world.layer));
  });
});

describe("daily cap", () => {
  it.effect("refuses a lower budget that is still above it, and takes one at the cap", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 30_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ dailyBudgetCapCents: 10_000, max24hBudgetDeltaPct: 100 });
      const lower = (id: string, dailyBudgetCents: number) =>
        world.change({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" });

      expect((yield* lower("prop_200", 20_000)).rejected).toBe("AdSpendCeilingExceeded");
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(30_000);
      expect((yield* lower("prop_100", 10_000)).rejected).toBeNull();
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("new campaigns", () => {
  it.effect("limits how many campaigns can be created in 24 hours", () => {
    const world = makeAdsWorld();

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ maxCampaignsCreatedPer24h: 2 });
      const create = (id: string, kind: "boostOrganicPost" | "createPausedCampaign") =>
        world.change({ dailyBudgetCents: 1000, id, kind, targetRef: `new_${id}` });

      expect((yield* create("prop_new_1", "createPausedCampaign")).rejected).toBeNull();
      yield* world.advance(HOUR_MS);
      expect((yield* create("prop_new_2", "boostOrganicPost")).rejected).toBeNull();
      expect((yield* create("prop_new_3", "createPausedCampaign")).rejected).toBe(
        "AdCampaignCreationLimitReached",
      );
      yield* world.advance(23 * HOUR_MS);
      expect((yield* create("prop_new_4", "createPausedCampaign")).rejected).toBeNull();
      expect((yield* create("prop_new_5", "createPausedCampaign")).rejected).toBe(
        "AdCampaignCreationLimitReached",
      );
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("a campaign created under a running campaign's id leaves its budget counted", () => {
    const world = makeAdsWorld({
      camp_1: { active: true, dailyBudgetCents: 50_000 },
      camp_2: { active: true, dailyBudgetCents: 40_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      // A whole month left: 3,100,000 allows 100,000 a day in total.
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      const raise = yield* world.change({
        dailyBudgetCents: 60_000,
        id: "prop_running",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const created = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_same_ref",
        kind: "createPausedCampaign",
        targetRef: "camp_1",
      });
      const overCeiling = yield* world.change({
        dailyBudgetCents: 45_000,
        id: "prop_over",
        kind: "updateBudget",
        targetRef: "camp_2",
      });

      expect(raise.rejected).toBeNull();
      expect(created.rejected).toBeNull();
      expect(overCeiling.rejected).toBe("AdSpendCeilingExceeded");
      expect((yield* world.view).accounts[adAccountId]?.committedDailyBudgetCents).toBe(100_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("campaigns that already run", () => {
  it.effect("count toward the monthly ceiling", () => {
    const world = makeAdsWorld({
      camp_new: { active: false, dailyBudgetCents: 30_000 },
      camp_old: { active: true, dailyBudgetCents: 80_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();

      const resume = yield* world.change({
        dailyBudgetCents: 30_000,
        id: "prop_resume",
        kind: "resumeCampaign",
        targetRef: "camp_new",
      });
      expect(resume.rejected).toBe("AdSpendCeilingExceeded");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("can't pass the ceiling next month because this one is almost over", () => {
    const world = makeAdsWorld({
      camp_new: { active: false, dailyBudgetCents: 30_000 },
      camp_old: { active: true, dailyBudgetCents: 80_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();

      const tooMuch = yield* world.change(
        {
          dailyBudgetCents: 30_000,
          id: "prop_too_much",
          kind: "resumeCampaign",
          targetRef: "camp_new",
        },
        ownerOnLastDayOfMonth,
      );
      const fits = yield* world.change(
        {
          dailyBudgetCents: 100_000,
          id: "prop_fits",
          kind: "updateBudget",
          targetRef: "camp_old",
        },
        ownerOnLastDayOfMonth,
      );
      expect(tooMuch.rejected).toBe("AdSpendCeilingExceeded");
      expect(fits.rejected).toBeNull();
      expect((yield* world.view).accounts[adAccountId]?.committedDailyBudgetCents).toBe(100_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("leave room only for what this month hasn't spent yet, even on its last day", () => {
    const world = makeAdsWorld({ camp_new: { active: false, dailyBudgetCents: 30_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 1_000_000 });
      yield* world.sync({ currentMonthSpendCents: 980_000 });

      const overThisMonth = yield* world.change(
        {
          dailyBudgetCents: 30_000,
          id: "prop_over_this_month",
          kind: "resumeCampaign",
          targetRef: "camp_new",
        },
        ownerOnLastDayOfMonth,
      );
      expect(overThisMonth.rejected).toBe("AdSpendCeilingExceeded");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("are replaced, not added twice, when their own budget changes", () => {
    const world = makeAdsWorld({
      camp_old: { active: true, dailyBudgetCents: 60_000 },
      camp_other: { active: true, dailyBudgetCents: 20_000 },
    });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 3_100_000 });
      yield* world.sync();

      const over = yield* world.change({
        dailyBudgetCents: 81_000,
        id: "prop_over",
        kind: "updateBudget",
        targetRef: "camp_old",
      });
      const fits = yield* world.change({
        dailyBudgetCents: 80_000,
        id: "prop_fits",
        kind: "updateBudget",
        targetRef: "camp_old",
      });
      expect(over.rejected).toBe("AdSpendCeilingExceeded");
      expect(fits.rejected).toBeNull();
      expect((yield* world.view).accounts[adAccountId]?.committedDailyBudgetCents).toBe(100_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("can always be lowered, even when the account is past its ceiling", () => {
    const world = makeAdsWorld({ camp_old: { active: true, dailyBudgetCents: 60_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ monthlySpendCeilingCents: 200_000 });
      yield* world.sync();

      const lower = yield* world.change({
        dailyBudgetCents: 40_000,
        id: "prop_lower",
        kind: "updateBudget",
        targetRef: "camp_old",
      });
      expect(lower.rejected).toBeNull();
      expect(world.network.get("camp_old")?.dailyBudgetCents).toBe(40_000);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("ad records saved before these limits existed", () => {
  it("decode with the default limits, no history, and an unread budget", () => {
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
    const proposal = Schema.decodeSync(AdChangeProposalState)({
      _tag: "Existing",
      adAccountId,
      approvedBy: null,
      approvedDailyCapCents: 0,
      campaignId: null,
      currentValue: "$50/day",
      estimatedDailySpendDeltaCents: 1000,
      field: "dailyBudget",
      kind: "updateBudget",
      linkedPostId: null,
      liveVerifiedValue: null,
      network: "meta",
      previousValueSnapshot: null,
      proposalId: "prop_old",
      proposedByKind: "agent",
      proposedDailyBudgetCents: 6000,
      proposedValue: "$60/day",
      rationale: "Synthetic rationale",
      status: "pendingApproval",
      targetRef: "camp_1",
      workspaceId,
    });

    expect(account).toMatchObject({
      campaignsCreatedAtMs: [],
      changeLimits: { max24hBudgetDeltaPct: 50, maxCampaignsCreatedPer24h: 10 },
      changeLimitsChosen: false,
      recentBudgetChanges: [],
    });
    expect(proposal).toMatchObject({
      commitmentRef: "",
      liveBudget: { budgetRef: "", dailyBudgetCents: 0 },
      rollbackInFlight: false,
    });
  });
});

describe("writes that are no longer allowed", () => {
  it.effect("an approved change does not run once the owner turned writes off", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const proposalId = yield* world.propose({
        dailyBudgetCents: 12_000,
        id: "prop_off",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      // The policy queue is held, so the owner turns writes off before the change runs.
      const approval4 = yield* world.approve(proposalId, { seenDailyBudgetCents: 12_000 });
      expect(approval4).toBeNull();
      yield* world.configure({ enableWrites: false });

      expect(world.applied).toEqual([]);
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
      expect((yield* world.view).proposals[proposalId]?.status).toBe("failed");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("an owner on the Free plan can approve and roll back", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const done = yield* world.change({
        dailyBudgetCents: 12_000,
        id: "prop_plan_1",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const pending = yield* world.propose({
        dailyBudgetCents: 13_000,
        id: "prop_plan_2",
        kind: "updateBudget",
        targetRef: "camp_1",
      });

      expect(done.rejected).toBeNull();
      const approval5 = yield* world.approve(pending, {
        actor: ownerOnFreePlan,
        seenDailyBudgetCents: 13_000,
      });
      expect(approval5).toBeNull();
      const rolledBack6 = yield* world.rollback(done.proposalId, ownerOnFreePlan);
      expect(rolledBack6).toBeNull();
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("rollback is refused while writes are off", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      yield* world.configure({ enableWrites: false });

      const rolledBack7 = yield* world.rollback(proposalId);

      expect(rolledBack7).toBe("AdAccountNotApprovedForWrites");
      yield* world.settle;
      expect(world.network.get("camp_1")?.active).toBe(false);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("rollback can't restore a budget above the current daily cap", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      yield* world.configure({ dailyBudgetCapCents: 5000 });
      const rolledBack8 = yield* world.rollback(paused.proposalId);
      expect(rolledBack8).toBe("AdSpendCeilingExceeded");
      yield* world.settle;
      expect(world.network.get("camp_1")?.active).toBe(false);

      yield* world.configure({ dailyBudgetCapCents: 20_000 });
      const rolledBack9 = yield* world.rollback(paused.proposalId);
      expect(rolledBack9).toBeNull();
      yield* world.settle;
      expect(world.network.get("camp_1")?.active).toBe(true);
      expect((yield* world.view).accounts[adAccountId]?.committedDailyBudgetCents).toBe(20_000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("rollback can't restart a campaign above a cap lowered since", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 20_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const paused = yield* world.change({
        dailyBudgetCents: 0,
        id: "prop_pause",
        kind: "pauseCampaign",
        targetRef: "camp_1",
      });
      // Its budget is counted again although it doesn't run.
      yield* world.change({
        dailyBudgetCents: 20_000,
        id: "prop_same",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      yield* world.configure({ dailyBudgetCapCents: 5000 });
      const atRequest = yield* world.rollback(paused.proposalId);
      expect(atRequest).toBe("AdSpendCeilingExceeded");

      yield* world.configure({ dailyBudgetCapCents: 20_000 });
      const beforeLowering = yield* world.rollback(paused.proposalId);
      expect(beforeLowering).toBeNull();
      yield* world.configure({ dailyBudgetCapCents: 5000 });
      expect(world.network.get("camp_1")?.active).toBe(false);
      expect((yield* world.view).proposals[paused.proposalId]?.status).toBe("verified");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("rollback can always lower a budget, and counts as a change of its own", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const raised = yield* world.change({
        dailyBudgetCents: 15_000,
        id: "prop_raise",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      yield* world.advance(48 * HOUR_MS);
      yield* world.configure({ dailyBudgetCapCents: 5000 });
      const rolledBack10 = yield* world.rollback(raised.proposalId);
      expect(rolledBack10).toBeNull();
      yield* world.settle;
      expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(10_000);
      expect((yield* world.view).accounts[adAccountId]?.committedDailyBudgetCents).toBe(10_000);

      yield* world.configure({ dailyBudgetCapCents: 100_000 });
      const afterwards = yield* world.change({
        dailyBudgetCents: 7000,
        id: "prop_after",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      expect(afterwards.rejected).toBe("AdBudgetChangeLimitExceeded");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect(
    "rollback is measured against what the campaign holds now, not when it was changed",
    () => {
      const world = makeAdsWorld({
        camp_1: { active: true, dailyBudgetCents: 10_000 },
        camp_2: { active: true, dailyBudgetCents: 10_000 },
      });

      return Effect.gen(function* () {
        yield* world.connect;
        yield* world.configure({});
        const raised = yield* world.change({
          dailyBudgetCents: 15_000,
          id: "prop_raised",
          kind: "updateBudget",
          targetRef: "camp_1",
        });
        const lowered = yield* world.change({
          dailyBudgetCents: 5000,
          id: "prop_lowered",
          kind: "updateBudget",
          targetRef: "camp_1",
        });
        const resumed = yield* world.change({
          dailyBudgetCents: 10_000,
          id: "prop_resumed",
          kind: "resumeCampaign",
          targetRef: "camp_2",
        });
        const paused = yield* world.change({
          dailyBudgetCents: 0,
          id: "prop_paused",
          kind: "pauseCampaign",
          targetRef: "camp_2",
        });
        expect([raised, lowered, resumed, paused].map((done) => done.rejected)).toEqual([
          null,
          null,
          null,
          null,
        ]);
        yield* world.configure({ dailyBudgetCapCents: 6000 });

        // Both would put 10,000 a day back on campaigns that now run on 5,000 and nothing.
        const rolledBack11 = yield* world.rollback(raised.proposalId);
        expect(rolledBack11).toBe("AdSpendCeilingExceeded");
        const rolledBack12 = yield* world.rollback(resumed.proposalId);
        expect(rolledBack12).toBe("AdSpendCeilingExceeded");
        yield* world.settle;
        expect(world.network.get("camp_1")?.dailyBudgetCents).toBe(5000);
        expect(world.network.get("camp_2")?.active).toBe(false);
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.effect("an agent can't roll back", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 12_000,
        id: "prop_agent",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      const rolledBack13 = yield* world.rollback(proposalId, agent);
      expect(rolledBack13).toBe("HumanSessionRequired");
    }).pipe(Effect.provide(world.layer));
  });
});
