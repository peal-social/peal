import { assert, describe, it } from "@effect/vitest";
import type { AdChangeProposalId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { adAccountId, makeAdsWorld } from "../../domain/test/support/adNetwork.ts";
import { applyAdsViewData } from "../src/api/DomainRpcClient.ts";
import { App } from "../src/App.ts";
import { AppMessage } from "../src/app/handlers/shared.ts";
import {
  resolveProposalBlocker,
  resolveProposalWarnings,
} from "../src/features/ads/AdProposalCheck.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleAdAccount, SampleChangeProposal } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const workspace = makeEmptyWorkspaceRecord({ id: "ws_check", name: "Check", slug: "check" });

/** What the app says about a proposal, and what the server's own decision then answers. */
const compare = (
  world: ReturnType<typeof makeAdsWorld>,
  proposalId: AdChangeProposalId,
  seenDailyBudgetCents: number,
) =>
  Effect.gen(function* () {
    const view = yield* world.view;
    const { adAccounts, changeProposals } = applyAdsViewData(workspace, workspace, view);
    const proposal = changeProposals.find((shown) => shown.id === proposalId);
    const account = adAccounts.find((shown) => shown.id === adAccountId);
    if (proposal === undefined) {
      return yield* Effect.die("The app doesn't show the proposal");
    }
    const refused = yield* world.approve(proposalId, { seenDailyBudgetCents });
    yield* world.settle;

    return {
      blocked: resolveProposalBlocker(proposal, account)?.title ?? null,
      refused,
      warned: resolveProposalWarnings(proposal, account, 31).map((warning) => warning.title),
    };
  });

const proposeBudget = (
  world: ReturnType<typeof makeAdsWorld>,
  id: string,
  dailyBudgetCents: number,
) => world.propose({ dailyBudgetCents, id, kind: "updateBudget", targetRef: "camp_1" });

describe("the app and the server on the same ad change", () => {
  it.effect("allow 60 after 100 became 150, because 60 is within 50% of 100", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ max24hBudgetDeltaPct: 50 });
      const raised = yield* proposeBudget(world, "prop_150", 15_000);
      const first = yield* compare(world, raised, 15_000);
      assert.deepEqual(first, {
        blocked: null,
        refused: null,
        warned: [],
      });

      const lowered = yield* proposeBudget(world, "prop_60", 6000);
      const second = yield* compare(world, lowered, 6000);
      assert.deepEqual(second, {
        blocked: null,
        refused: null,
        warned: ["May change too much in 24 hours"],
      });
      assert.strictEqual(world.network.get("camp_1")?.dailyBudgetCents, 6000);
    }).pipe(Effect.provide(world.layer));
  });

  it.effect("refuse to lower 300 to 200 under a daily cap of 100", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 30_000 } });

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({ dailyBudgetCapCents: 10_000 });
      const lowered = yield* proposeBudget(world, "prop_200", 20_000);

      const answer = yield* compare(world, lowered, 20_000);
      assert.deepEqual(answer, {
        blocked: "Exceeds spend ceiling",
        refused: "AdSpendCeilingExceeded",
        warned: [],
      });
      assert.strictEqual(world.network.get("camp_1")?.dailyBudgetCents, 30_000);
    }).pipe(Effect.provide(world.layer));
  });

  // Reading retries on the real clock before it gives up.
  it.live("refuse a budget change while the current budget isn't read", () => {
    const world = makeAdsWorld({ camp_1: { active: true, dailyBudgetCents: 10_000 } });
    world.hooks.failReads = true;

    return Effect.gen(function* () {
      yield* world.connect;
      yield* world.configure({});
      const unread = yield* proposeBudget(world, "prop_unread", 10_500);
      const { blocked, refused } = yield* compare(world, unread, 10_500);

      assert.strictEqual(blocked, "Current budget not confirmed");
      assert.strictEqual(refused, "AdBudgetUnverified");
    }).pipe(Effect.provide(world.layer));
  });
});

describe("ad proposal checks", () => {
  const account: SampleAdAccount = {
    currency: null,
    currentMonthSpendCents: 0,
    dailyBudgetCapCents: 0,
    id: "ad_check",
    monthlySpendCeilingCents: 0,
    name: "Synthetic ads",
    network: "meta",
    status: "writesApproved",
  };
  const pause: SampleChangeProposal = {
    adAccountId: "ad_check",
    campaignId: null,
    currentValue: "Active",
    estimatedDailySpendDeltaCents: 0,
    field: "campaign",
    id: "prop_pause",
    kind: "pauseCampaign",
    linkedPostId: null,
    network: "meta",
    proposedByKind: "agent",
    proposedByLabel: "an agent",
    proposedDailyBudgetCents: 0,
    proposedValue: "Paused",
    rationale: "Synthetic rationale",
    status: "pendingApproval",
    targetRef: "camp_1",
    verificationNote: null,
  };

  it("lets an owner pause a campaign without a known currency or any room, as the server does", () => {
    assert.isNull(resolveProposalBlocker(pause, account));
    assert.deepEqual(resolveProposalWarnings(pause, account, 31), []);
    assert.isNotNull(resolveProposalBlocker(pause, { ...account, status: "connectedReadOnly" }));
    assert.isNotNull(resolveProposalBlocker({ ...pause, kind: "resumeCampaign" }, account));
  });
});

describe("approving an ad change in the app", () => {
  /** Approves a change to the sample campaign, under a daily cap of 100, and returns what happened. */
  const approveUnderCap = (currentDailyBudgetCents: number, proposedDailyBudgetCents: number) =>
    Effect.gen(function* () {
      const story = yield* Story.make(App, {
        route: AppRoute.Ads({ params: { workspace: "northstar" } }),
      });
      const snapshot = makeInitialWorkspaceSnapshot();
      story.loaded("persistedWorkspace", snapshot);
      story.send(
        AppMessage.BrowserSessionHydrated({
          authenticated: true,
          billingEnabled: true,
          email: "maya@northstar.example",
          githubEnabled: false,
          googleEnabled: false,
          name: "Maya Chen",
          oauthProviders: null,
          sessionEpoch: story.model.sessionEpoch,
          sessions: [],
          twoFactorEnabled: false,
          userId: "usr_ad_check",
          workspaces: snapshot.workspaces.map((shown) => ({
            ...shown,
            adAccounts: shown.adAccounts.map((account) => ({
              ...account,
              dailyBudgetCapCents: 10_000,
              status: "writesApproved" as const,
            })),
            changeProposals: shown.changeProposals.map((proposal) =>
              proposal.kind === "updateBudget"
                ? { ...proposal, currentDailyBudgetCents, proposedDailyBudgetCents }
                : proposal,
            ),
          })),
        }),
      );
      story.send(AppMessage.ApprovedAdProposal({ proposalId: "chg_meta_boost_01" }));

      const approved = story.model.snapshot.workspaces
        .flatMap((shown) => shown.changeProposals)
        .find((proposal) => proposal.id === "chg_meta_boost_01");

      return {
        budget: approved?.proposedDailyBudgetCents,
        status: approved?.status,
        toast: story.model.toasts.at(-1)?.title,
      };
    }).pipe(
      Effect.provide([
        Router.memory({ routes: AppRoute, url: "/northstar/ads" }),
        WorkspaceSnapshotQuery.layerSample,
        makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
      ]),
    );

  it.effect("follows the card: a warning goes through, a budget above the cap doesn't", () =>
    Effect.gen(function* () {
      const warned = yield* approveUnderCap(15_000, 6000);
      assert.deepEqual(warned, {
        budget: 6000,
        status: "verified",
        toast: "Change approved and live",
      });
      const blocked = yield* approveUnderCap(30_000, 20_000);
      assert.deepEqual(blocked, {
        budget: 20_000,
        status: "pendingApproval",
        toast: "Exceeds spend ceiling",
      });
    }),
  );
});
