import { describe, expect, it } from "@effect/vitest";
import { MetaBoostSpecJson } from "@peal/shared/Ads";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AdAccount, AdAccountConnected } from "../src/ads/AdAccount.aggregate.ts";
import { AdChangeProposalState } from "../src/ads/AdChangeProposal.aggregate.ts";
import { isOpenAdProposal } from "../src/ads/WorkspaceAdsLimit.ts";
import { humanMember } from "../src/shared/Actor.ts";
import { adAccountId, agent, makeAdsWorld, ownerId, workspaceId } from "./support/adNetwork.ts";

const campaignOn = (dailyBudgetCents: number, active = true) =>
  makeAdsWorld({ camp_1: { active, dailyBudgetCents } });

/** A budget change the network made without answering, so Peal can't tell whether it did. */
const changeWithoutAnswer = (world: ReturnType<typeof makeAdsWorld>) =>
  Effect.gen(function* () {
    yield* world.connect;
    yield* world.configure({});
    world.hooks.failAfterWrite = true;
    const { proposalId } = yield* world.change({
      dailyBudgetCents: 12_000,
      id: "prop_unclear",
      kind: "updateBudget",
      targetRef: "camp_1",
    });
    world.hooks.failAfterWrite = false;

    return proposalId;
  });

describe("the daily spend delta an approver reads", () => {
  for (const { active, claimed, delta, kind, proposed } of [
    { active: false, claimed: -500, delta: 20_000, kind: "resumeCampaign", proposed: 25_000 },
    { active: true, claimed: 90_000, delta: -20_000, kind: "pauseCampaign", proposed: 0 },
    { active: true, claimed: -500, delta: 5000, kind: "updateBudget", proposed: 25_000 },
  ] as const) {
    it.effect(`is worked out from the live budget for ${kind}`, () => {
      const world = campaignOn(20_000, active);

      return Effect.gen(function* () {
        yield* world.connect;
        const proposalId = yield* world.propose({
          dailyBudgetCents: proposed,
          estimatedDailySpendDeltaCents: claimed,
          id: "prop_claimed",
          kind,
          targetRef: "camp_1",
        });

        const ads = yield* world.view;
        expect(ads.proposals[proposalId]).toMatchObject({
          budgetLevel: "campaign",
          estimatedDailySpendDeltaCents: delta,
          targetName: "Campaign camp_1",
        });
      }).pipe(Effect.provide(world.layer));
    });
  }

  // Reading the budget is tried again for a while.
  it.live("never shows the proposer's claim while the live budget can't be read", () => {
    const world = campaignOn(20_000, false);
    world.hooks.failReads = true;

    return Effect.gen(function* () {
      yield* world.connect;
      const propose = (kind: "boostOrganicPost" | "resumeCampaign" | "updateBudget") =>
        world.propose({
          dailyBudgetCents: 25_000,
          estimatedDailySpendDeltaCents: -500,
          id: `prop_${kind}`,
          kind,
          targetRef: "camp_1",
        });
      const resume = yield* propose("resumeCampaign");
      const update = yield* propose("updateBudget");
      const boost = yield* propose("boostOrganicPost");

      const { proposals } = yield* world.view;
      expect(proposals[resume]?.estimatedDailySpendDeltaCents).toBe(25_000);
      expect(proposals[update]?.estimatedDailySpendDeltaCents).toBeUndefined();
      expect(proposals[boost]?.estimatedDailySpendDeltaCents).toBe(0);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a change whose outcome is unknown", () => {
  it.effect("is neither failed nor verified, and stays listed until an owner resolves it", () => {
    const world = campaignOn(10_000);

    return Effect.gen(function* () {
      const proposalId = yield* changeWithoutAnswer(world);

      const proposal = (yield* world.view).proposals[proposalId];
      expect(proposal).toMatchObject({
        failureReason: "The network did not answer",
        status: "outcomeUnknown",
      });
      expect(proposal !== undefined && isOpenAdProposal(proposal)).toBe(true);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("is only resolved by an owner in person, and once", () => {
    const world = campaignOn(10_000);

    return Effect.gen(function* () {
      const proposalId = yield* changeWithoutAnswer(world);

      const byAgent = yield* world.resolve(proposalId, { actor: agent, outcome: "applied" });
      expect(byAgent).toBe("HumanSessionRequired");
      const afterAgent = yield* world.view;
      expect(afterAgent.proposals[proposalId]?.status).toBe("outcomeUnknown");

      const byOwner = yield* world.resolve(proposalId, { outcome: "applied" });
      expect(byOwner).toBeNull();
      const afterOwner = yield* world.view;
      expect(afterOwner.proposals[proposalId]).toMatchObject({
        failureReason: null,
        status: "verified",
      });
      const secondAnswer = yield* world.resolve(proposalId, { outcome: "notApplied" });
      expect(secondAnswer).toBe("AdChangeOutcomeKnown");
      // Nobody knows what to put back.
      const rolledBack = yield* world.rollback(proposalId);
      expect(rolledBack).toBe("ProposalNotVerified");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("can't be resolved from another workspace", () => {
    const world = campaignOn(10_000);
    const otherWorkspaceId = WorkspaceId.make("ws_other");
    const theirOwner = humanMember(otherWorkspaceId, ownerId, "owner", true);

    return Effect.gen(function* () {
      const proposalId = yield* changeWithoutAnswer(world);
      const throughTheirs = yield* world.resolve(proposalId, {
        actor: theirOwner,
        outcome: "applied",
        workspaceId: otherWorkspaceId,
      });
      const throughOurs = yield* world.resolve(proposalId, {
        actor: theirOwner,
        outcome: "applied",
      });

      expect([throughTheirs, throughOurs]).toEqual(["ProposalNotFound", "Forbidden"]);
      const ads = yield* world.view;
      expect(ads.proposals[proposalId]?.status).toBe("outcomeUnknown");
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("fails when the owner finds the change missing, and frees the 24-hour limit", () => {
    const world = campaignOn(10_000);

    return Effect.gen(function* () {
      const proposalId = yield* changeWithoutAnswer(world);
      yield* world.outsidePeal("camp_1", { dailyBudgetCents: 10_000 });
      const byOwner = yield* world.resolve(proposalId, { outcome: "notApplied" });
      expect(byOwner).toBeNull();

      const ads = yield* world.view;
      expect(ads.proposals[proposalId]).toMatchObject({
        failureReason: "The network did not answer",
        status: "failed",
      });
      // The campaign counts for the higher budget until a sync reads what runs.
      const beforeSync = yield* world.counted;
      expect(beforeSync).toBe(12_000);
      yield* world.sync();
      const afterSync = yield* world.counted;
      expect(afterSync).toBe(10_000);

      const account = yield* Effect.flatMap(AdAccount, (accounts) =>
        accounts.get(AdAccount.ref(adAccountId)),
      );
      expect(account._tag === "Connected" ? account.recentBudgetChanges : null).toEqual([]);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a rollback that fails", () => {
  // The policy waits between its attempts.
  it.live("keeps its own error apart from why the change failed, until one succeeds", () => {
    const world = campaignOn(10_000);

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 12_000,
        id: "prop_undo",
        kind: "updateBudget",
        targetRef: "camp_1",
      });
      world.hooks.failAfterWrite = true;
      const refused = yield* world.rollback(proposalId);
      expect(refused).toBeNull();
      yield* world.settle;

      const failed = (yield* world.view).proposals[proposalId];
      expect(failed).toMatchObject({
        failureReason: null,
        lastRollbackError: "The network did not answer",
        status: "verified",
      });

      world.hooks.failAfterWrite = false;
      const refusedAgain = yield* world.rollback(proposalId);
      expect(refusedAgain).toBeNull();
      yield* world.settle;
      const rolledBack = yield* world.view;
      expect(rolledBack.proposals[proposalId]).toMatchObject({
        failureReason: null,
        lastRollbackError: null,
        status: "rolledBack",
      });
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("shows what the network reported once a created campaign is removed", () => {
    const world = makeAdsWorld();

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 5000,
        id: "prop_created",
        kind: "createPausedCampaign",
        targetRef: "new",
      });
      yield* world.rollback(proposalId);
      yield* world.settle;

      const ads = yield* world.view;
      expect(ads.proposals[proposalId]).toMatchObject({
        liveVerifiedValue: "DELETED",
        status: "rolledBack",
      });
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a boost's details", () => {
  const spec = {
    campaignName: "Launch post",
    durationDays: 7,
    endTimeIso: "2027-01-12T09:00:00.000Z",
    platform: "facebook" as const,
    platformAccountId: "111",
    platformPostId: "222",
    startTimeIso: "2027-01-05T09:00:00.000Z",
    targeting: { ageMax: 45, ageMin: 21, countries: ["US", "CA"] as const },
  };

  it.effect("reach the approver in words and the executor unchanged", () => {
    const world = makeAdsWorld();

    return Effect.gen(function* () {
      const specJson = yield* Schema.encodeEffect(MetaBoostSpecJson)(spec);
      yield* world.connect;
      yield* world.configure({});
      const { proposalId } = yield* world.change({
        dailyBudgetCents: 5000,
        id: "prop_boost",
        kind: "boostOrganicPost",
        proposedValue: "Something else",
        specJson,
        targetRef: "111_222",
      });

      const ads = yield* world.view;
      expect(ads.proposals[proposalId]?.proposedValue).toBe(
        "Launch post (US, CA; ages 21-45; 7 days)",
      );
      expect(world.specs).toEqual([specJson]);
    }).pipe(Effect.provide(world.layer));
  });
});

describe("ad state saved before outcomes were recorded", () => {
  it.effect("still decodes, and evolves with them", () =>
    Effect.gen(function* () {
      const saved = {
        _tag: "Existing",
        adAccountId,
        approvedBy: null,
        approvedDailyCapCents: 0,
        campaignId: null,
        currentValue: "None",
        estimatedDailySpendDeltaCents: 0,
        field: "campaign",
        kind: "updateBudget",
        linkedPostId: null,
        liveVerifiedValue: null,
        network: "meta",
        previousValueSnapshot: null,
        proposalId: "prop_old",
        proposedByKind: "agent",
        proposedDailyBudgetCents: 5000,
        proposedValue: "$50/day",
        rationale: "Synthetic",
        status: "pendingApproval",
        targetRef: "camp_1",
        workspaceId,
      };
      const decoded = yield* Schema.decodeUnknownEffect(AdChangeProposalState)(saved);

      expect(decoded).toMatchObject({ _tag: "Existing", status: "pendingApproval" });
      expect("failureReason" in decoded).toBe(false);
    }),
  );
});

describe("ad accounts connected before their Google Ads details were kept", () => {
  it.effect("still decode, and list none", () =>
    Effect.gen(function* () {
      const connected = yield* Schema.decodeEffect(AdAccountConnected)({
        _tag: "AdAccountConnected",
        adAccountId,
        defaultAttributionWindow: "7d_click",
        displayName: "Northwind",
        externalAccountId: "123",
        network: "google",
        vaultRef: "vault:1",
        workspaceId,
      });
      expect([connected.defaultConversionAction, connected.loginCustomerId]).toEqual(["", ""]);

      const world = makeAdsWorld();
      const ads = yield* world.connect.pipe(
        Effect.andThen(world.view),
        Effect.provide(world.layer),
      );
      expect(ads.accounts[adAccountId]).toMatchObject({ externalAccountId: "act_1" });
      expect(ads.accounts[adAccountId]).not.toHaveProperty("loginCustomerId");
      expect(ads.accounts[adAccountId]).not.toHaveProperty("defaultConversionAction");
    }),
  );
});
