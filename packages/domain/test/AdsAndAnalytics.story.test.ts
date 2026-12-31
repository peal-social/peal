import { Story } from "@alchemy.run/domain/Story";
import type * as View from "@alchemy.run/domain/View";
import { describe, expect, it } from "@effect/vitest";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  PostId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  AdAccount,
  AdAccountChangeSettled,
  AdAccountCommittedSpendUpdated,
  AdAccountCleanedUp,
  AdAccountConnected,
  AdAccountCurrencyUnknown,
  AdAccountDisconnected,
  AdAccountMonthSpendSynced,
  AdAccountNotApprovedForWrites,
  AdAccountState,
  AdAccountWritesConfigured,
  AdAccountWriteStarted,
  AdSpendCeilingExceeded,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  DisconnectAdAccount,
  InvalidSpendCeiling,
  RecordAdAccountCleanup,
  ScrubDisconnectedAdAccount,
  SyncAdAccountMonthSpend,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeApproved,
  AdChangeCurrentBudgetRead,
  AdChangeExecutionFailed,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRollbackFailed,
  AdChangeRollbackRequested,
  AdChangeRolledBack,
  AdChangeVerified,
  ApproveAdChange,
  MarkAdChangeFailed,
  MarkAdChangeRollbackFailed,
  MarkAdChangeRolledBack,
  ProposalNotFound,
  ProposeAdChange,
  RollbackAdChange,
  rollbackChangeId,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import {
  AdExecutionError,
  AdExecutor,
  Ads,
  AdsHandlers,
  WorkspaceAds,
} from "../src/ads/Ads.model.ts";
import {
  AdCampaignSnapshot,
  Analytics,
  AnalyticsHandlers,
  CompactPostMetricSnapshot,
  ForgetOrganicPostMetrics,
  OrganicPostMetricsForgotten,
  OrganicPostMetricsRecorded,
  PaidCampaignSnapshotRecorded,
  PostMetricKey,
  PostMetricSnapshot,
  PruneExpiredOrganicPostMetrics,
  PurgeAdCampaignSnapshot,
  PurgePostMetricSnapshot,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  WorkspaceAnalytics,
  WorkspaceOrganicAnalytics,
  adCampaignSnapshotKey,
  workspacePaidCampaignKey,
} from "../src/analytics/Analytics.model.ts";
import { Peal } from "../src/Peal.model.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { humanMember, mcpMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";

const NoopPublishDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

let adWebhookTagSeq = 0;

const expectAdWebhooks = (subjectId: string, count: number, workspaceId: WorkspaceId = wsId) =>
  Array.from({ length: count }, () => {
    adWebhookTagSeq += 1;
    const tag = `ad_wh_${String(adWebhookTagSeq)}`;
    return [
      Story.call(tag, PublishDispatcher.emitWorkspaceEvent, { subjectId, workspaceId }),
      Story.returned(tag, PublishDispatcher.emitWorkspaceEvent, { queued: true }),
    ];
  }).flat();

/**
 * Peal reads the campaign's live budget for every proposal about an existing campaign. It answers a
 * paused campaign here, so only what Peal itself approved counts as committed.
 */
const expectBudgetRead = (
  proposalId: AdChangeProposalId,
  budgetRef: string,
  dailyBudgetCents: number,
  workspaceId: WorkspaceId,
  targetName?: string,
) => {
  const name = targetName === undefined ? {} : { targetName };
  adWebhookTagSeq += 1;
  const tag = `ad_read_${String(adWebhookTagSeq)}`;

  return [
    Story.call(tag, AdExecutor.readCampaignBudget, { proposalId, targetRef: budgetRef }),
    Story.succeed(tag, AdExecutor.readCampaignBudget, {
      active: false,
      budgetRef,
      dailyBudgetCents,
      ...name,
    }),
    Story.then(
      AdChangeProposal.ref(proposalId),
      new AdChangeCurrentBudgetRead({
        budgetRef,
        campaignActive: false,
        currentDailyBudgetCents: dailyBudgetCents,
        proposalId,
        ...name,
        workspaceId,
      }),
    ),
  ];
};

/** Peal reads the live budget again before it rolls one back. */
const expectRollbackStart = (
  proposalId: AdChangeProposalId,
  targetRef: string,
  dailyBudgetCents: number,
) => [
  Story.call(AdExecutor.readCampaignBudget, { proposalId, targetRef }),
  Story.succeed(AdExecutor.readCampaignBudget, {
    active: true,
    budgetRef: targetRef,
    dailyBudgetCents,
  }),
];

const nothingRuns = { budgets: [], readAtMs: 0 };

/** The first sync after an account is connected. It finds no campaign running. */
const expectFirstSync = (
  adAccountId: AdAccountId,
  workspaceId: WorkspaceId,
  currentMonthSpendCents = 0,
) => [
  Story.provide(CurrentActor, system("metrics-sync")),
  Story.when(
    new SyncAdAccountMonthSpend({
      adAccountId,
      currentMonthSpendCents,
      running: nothingRuns,
      workspaceId,
    }),
  ),
  Story.then(
    AdAccount.ref(adAccountId),
    new AdAccountMonthSpendSynced({
      activeDailyBudgetCents: 0,
      adAccountId,
      currentMonthSpendCents,
      running: nothingRuns,
      workspaceId,
    }),
  ),
];

const adsStory = Story.make(Ads, {
  layer: AdsHandlers.pipe(Layer.provide(NoopPublishDispatcher)),
  stub: [AdExecutor],
});

const analyticsStory = Story.make(Analytics, {
  layer: AnalyticsHandlers,
});

const wsId = WorkspaceId.make("ws_growth");
const ownerId = UserId.make("usr_owner");

describe("Ads Change Sheet & Analytics separation", () => {
  it.effect(
    "starts read-only, blocks agent self-approval and cap breaches, verifies live execution, and supports 1-click rollback",
    () => {
      const adAccountId = AdAccountId.make("ad_meta_1");
      const campaignId = AdCampaignId.make("camp_1");
      const proposalId = AdChangeProposalId.make("prop_budget_1");
      const adAccountRef = AdAccount.ref(adAccountId);
      const proposalRef = AdChangeProposal.ref(proposalId);

      const tightCeiling = {
        currency: "USD" as const,
        dailyBudgetCapCents: 5000,
        monthlySpendCeilingCents: 100_000,
      };
      const approvedCeiling = {
        currency: "USD" as const,
        dailyBudgetCapCents: 10_000,
        monthlySpendCeilingCents: 250_000,
      };

      return adsStory(
        Story.clock("2026-12-22T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Peal Meta Ads",
            externalAccountId: "act_123456",
            network: "meta",
            vaultRef: "vault:meta:ads:1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Peal Meta Ads",
            externalAccountId: "act_123456",
            network: "meta",
            vaultRef: "vault:meta:ads:1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
        ...expectFirstSync(adAccountId, wsId),
        // MCP agent with `ads:propose` proposes a budget change
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "claude-ads", ["ads:read", "ads:propose"]),
        ),
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId,
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 2500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            rationale: "7-day CPA dropped 32% below target.",
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeProposed({
            adAccountId,
            campaignId,
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 2500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedByCredentialId: "claude-ads",
            proposedByKind: "agent",
            proposedByUserId: ownerId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            rationale: "7-day CPA dropped 32% below target.",
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId }),
        ...expectBudgetRead(proposalId, "campaign:camp_1", 7500, wsId),
        ...expectAdWebhooks(proposalId, 1),
        // Agent can NEVER self-approve spend!
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 7500,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new HumanSessionRequired({ action: "approve an ad change proposal" })),
        // Human owner cannot approve while account is read-only (enforced from authoritative AdAccount state)
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 7500,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new AdAccountNotApprovedForWrites()),
        // Configure tight ceiling ($50/day cap) -> $75/day proposal is rejected against authoritative ceiling
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 100_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: tightCeiling,
            status: "writesApproved",
            workspaceId: wsId,
          }),
        ),
        // Saving the same caps again changes nothing
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 100_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(adAccountRef),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 7500,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new AdSpendCeilingExceeded({
            dailyBudgetCapCents: 5000,
            monthlySpendCeilingCents: 100_000,
            proposedDailyBudgetCents: 7500,
          }),
        ),
        // Cross-tenant workspace cannot overwrite this ad account
        Story.provide(CurrentActor, humanMember(WorkspaceId.make("ws_other"), ownerId, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Hijacked",
            externalAccountId: "act_hijack",
            network: "meta",
            vaultRef: "vault:hijack",
            workspaceId: WorkspaceId.make("ws_other"),
          }),
        ),
        Story.rejected(new Forbidden({ reason: "Ad account belongs to a different workspace." })),
        // Owner enables writes with sufficient ceiling, approves proposal -> live verified -> 1-click rollback
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 10 }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 250_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: approvedCeiling,
            status: "writesApproved",
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 7500,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeApproved({
            adAccountId,
            approvedBy: ownerId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 250_000,
            commitmentRef: "campaign:camp_1",
            currentDailyBudgetCents: 7500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_1", previousDailyBudgetCents: 7500 },
            changeId: proposalId,
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
          proposalId,
          proposedDailyBudgetCents: 7500,
          proposedValue: "$75.00/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "$75.00/day",
          previousValueSnapshot: "$50.00/day",
        }),
        Story.then(
          adAccountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: proposalId,
            workspaceId: wsId,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: proposalId,
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "$75.00/day",
            network: "meta",
            previousValueSnapshot: "$50.00/day",
            proposalId,
            workspaceId: wsId,
          }),
        ),
        ...expectAdWebhooks(proposalId, 4),
        Story.view(
          WorkspaceAds,
          wsId,
          (view) =>
            view.proposals[proposalId]?.status === "verified" &&
            view.proposals[proposalId]?.proposedDailyBudgetCents === 7500 &&
            view.proposals[proposalId]?.targetRef === "campaign:camp_1" &&
            view.proposals[proposalId]?.liveVerifiedValue === "$75.00/day" &&
            view.proposals[proposalId]?.previousValueSnapshot === "$50.00/day",
        ),
        Story.when(new RollbackAdChange({ adAccountId, proposalId, workspaceId: wsId })),
        Story.then(
          proposalRef,
          new AdChangeRollbackRequested({
            adAccountId,
            commitmentRef: "campaign:camp_1",
            currentDailyBudgetCents: 7500,
            expectedTargetDailyBudgetCents: 7500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            maxDailyBudgetCents: 7500,
            network: "meta",
            // The campaign counts for the budget the rollback puts back, until a sync reads it.
            previousTargetDailyBudgetCents: 7500,
            previousValueSnapshot: "$50.00/day",
            proposalId,
            requestedBy: ownerId,
            targetRef: "campaign:camp_1",
            twoPhase: true,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_1", previousDailyBudgetCents: 7500 },
            changeId: rollbackChangeId(proposalId),
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        ...expectRollbackStart(proposalId, "campaign:camp_1", 7500),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "$50.00/day",
          proposalId,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
        Story.succeed(AdExecutor.rollbackChange, { reverted: true }),
        Story.then(
          adAccountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: rollbackChangeId(proposalId),
            workspaceId: wsId,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: rollbackChangeId(proposalId),
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeRolledBack({
            adAccountId,
            network: "meta",
            proposalId,
            workspaceId: wsId,
          }),
        ),
        ...expectAdWebhooks(proposalId, 3),
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.proposals[proposalId]?.status).toBe("rolledBack");
          expect(view.accounts[adAccountId]?.committedDailyBudgetCents).toBe(7500);
        }),
      );
    },
  );

  it.effect(
    "syncs Day-1 native organic posts and Peal posts while keeping paid ad rows strictly separate",
    () => {
      const nativeKey = PostMetricKey.make("sa_ig_1:native_999");
      const campaignId = AdCampaignId.make("camp_boost_1");
      const publishedAt = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
      const syncedAt = DateTime.makeUnsafe("2026-12-15T12:00:00Z");
      const linkedPostId = PostId.make("post_boosted");

      const paidRow = {
        adAccountId: AdAccountId.make("ad_meta_1"),
        attributionWindow: "1d_view_7d_click" as const,
        campaignId,
        clicks: 240,
        conversionAction: "website_signup",
        conversions: 18,
        currency: "USD" as const,
        impressions: 12_000,
        linkedPostId,
        network: "meta" as const,
        spendCents: 15_000,
      };

      return analyticsStory(
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 54,
            comments: 19,
            externalPostId: "ig_native_999",
            impressions: 4100,
            likes: 310,
            metricKey: nativeKey,
            platform: "instagram",
            postId: null,
            publishedAt,
            saves: 42,
            shares: 12,
            socialAccountId: SocialAccountId.make("sa_ig_1"),
            source: "native",
            syncedAt,
            views: 4100,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(nativeKey),
          new OrganicPostMetricsRecorded({
            clicks: 54,
            comments: 19,
            externalPostId: "ig_native_999",
            impressions: 4100,
            likes: 310,
            metricKey: nativeKey,
            platform: "instagram",
            postId: null,
            publishedAt,
            saves: 42,
            shares: 12,
            socialAccountId: SocialAccountId.make("sa_ig_1"),
            source: "native",
            syncedAt,
            views: 4100,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: paidRow,
            syncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdCampaignSnapshot.ref(
            adCampaignSnapshotKey(wsId, { adAccountId: paidRow.adAccountId, campaignId }),
          ),
          new PaidCampaignSnapshotRecorded({
            row: paidRow,
            syncedAt,
            workspaceId: wsId,
          }),
        ),
        // Second workspace syncing identical external campaignId does NOT collide
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: paidRow,
            syncedAt,
            workspaceId: WorkspaceId.make("ws_other_tenant"),
          }),
        ),
        Story.then(
          AdCampaignSnapshot.ref(
            adCampaignSnapshotKey(WorkspaceId.make("ws_other_tenant"), {
              adAccountId: paidRow.adAccountId,
              campaignId,
            }),
          ),
          new PaidCampaignSnapshotRecorded({
            row: paidRow,
            syncedAt,
            workspaceId: WorkspaceId.make("ws_other_tenant"),
          }),
        ),
        // Second ad account in the SAME workspace with identical external campaignId does NOT collide
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: {
              ...paidRow,
              adAccountId: AdAccountId.make("ad_google_2"),
              network: "google",
              spendCents: 22_000,
            },
            syncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdCampaignSnapshot.ref(
            adCampaignSnapshotKey(wsId, {
              adAccountId: AdAccountId.make("ad_google_2"),
              campaignId,
            }),
          ),
          new PaidCampaignSnapshotRecorded({
            row: {
              ...paidRow,
              adAccountId: AdAccountId.make("ad_google_2"),
              network: "google",
              spendCents: 22_000,
            },
            syncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          const organic = view.organicPosts[nativeKey];
          const metaPaid =
            view.paidCampaigns[workspacePaidCampaignKey(paidRow.adAccountId, campaignId)];
          const googlePaid =
            view.paidCampaigns[
              workspacePaidCampaignKey(AdAccountId.make("ad_google_2"), campaignId)
            ];

          expect(organic?.source).toBe("native");
          expect(organic?.impressions).toBe(4100);
          expect(organic?.socialAccountId).toBe(SocialAccountId.make("sa_ig_1"));
          expect(organic?.syncedAt).toEqual(syncedAt);
          expect(metaPaid?.attributionWindow).toBe("1d_view_7d_click");
          expect(metaPaid?.spendCents).toBe(15_000);
          expect(googlePaid?.network).toBe("google");
          expect(googlePaid?.spendCents).toBe(22_000);
        }),
      );
    },
  );

  it.effect("records a sync only when it brings something new, whichever field it is", () => {
    const metricKey = PostMetricKey.make("sa_ig_1:ig_repeat");
    const synced = {
      clicks: null,
      comments: 0,
      externalPostId: "ig_repeat",
      impressions: 0,
      likes: 3,
      metricKey,
      platform: "instagram" as const,
      postId: null,
      publishedAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
      saves: 0,
      shares: 0,
      socialAccountId: SocialAccountId.make("sa_ig_1"),
      source: "native" as const,
      syncedAt: DateTime.makeUnsafe("2026-12-20T11:00:00Z"),
      views: 0,
      workspaceId: wsId,
    };
    const later = { ...synced, syncedAt: DateTime.makeUnsafe("2026-12-20T12:00:00Z") };
    const healed = { ...later, impressions: null };
    const quoted = { ...healed, quotes: 1 };
    const captioned = { ...quoted, caption: "Northstar opens", permalink: null };
    const redated = { ...captioned, publishedAt: DateTime.makeUnsafe("2026-12-20T10:00:01Z") };

    return analyticsStory(
      Story.provide(CurrentActor, system("analytics-sync")),
      Story.given(PostMetricSnapshot.ref(metricKey), new OrganicPostMetricsRecorded(synced)),
      Story.when(new RecordOrganicPostMetrics(later)),
      Story.then(PostMetricSnapshot.ref(metricKey)),
      ...[healed, quoted, captioned, redated].flatMap((next) => [
        Story.when(new RecordOrganicPostMetrics(next)),
        Story.then(PostMetricSnapshot.ref(metricKey), new OrganicPostMetricsRecorded(next)),
      ]),
      // The history folded into one event still holds every field.
      Story.compact(PostMetricSnapshot.ref(metricKey), CompactPostMetricSnapshot),
      Story.then(PostMetricSnapshot.ref(metricKey), new OrganicPostMetricsRecorded(redated)),
      Story.when(new RecordOrganicPostMetrics(redated)),
      Story.then(PostMetricSnapshot.ref(metricKey)),
    );
  });

  it.effect(
    "forgets organic post metrics, compacts and purges history without seq-1 collision on re-record, and enforces system-only authorization",
    () => {
      const targetKey = PostMetricKey.make("sa_yt_1:vid_expire_1");
      const keepKey = PostMetricKey.make("sa_ig_1:ig_keep_1");
      const otherWsId = WorkspaceId.make("ws_other_analytics");
      const publishedAt = DateTime.makeUnsafe("2026-11-01T10:00:00Z");
      const firstSyncedAt = DateTime.makeUnsafe("2026-11-01T12:00:00Z");
      const secondSyncedAt = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

      return analyticsStory(
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 12,
            comments: 8,
            externalPostId: "vid_expire_1",
            impressions: 900,
            likes: 120,
            metricKey: targetKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 4,
            shares: 6,
            socialAccountId: SocialAccountId.make("sa_yt_1"),
            source: "native",
            syncedAt: firstSyncedAt,
            views: 1500,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(targetKey),
          new OrganicPostMetricsRecorded({
            clicks: 12,
            comments: 8,
            externalPostId: "vid_expire_1",
            impressions: 900,
            likes: 120,
            metricKey: targetKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 4,
            shares: 6,
            socialAccountId: SocialAccountId.make("sa_yt_1"),
            source: "native",
            syncedAt: firstSyncedAt,
            views: 1500,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 5,
            comments: 3,
            externalPostId: "ig_keep_1",
            impressions: 400,
            likes: 45,
            metricKey: keepKey,
            platform: "instagram",
            postId: null,
            publishedAt,
            saves: 2,
            shares: 1,
            socialAccountId: SocialAccountId.make("sa_ig_1"),
            source: "native",
            syncedAt: firstSyncedAt,
            views: 420,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(keepKey),
          new OrganicPostMetricsRecorded({
            clicks: 5,
            comments: 3,
            externalPostId: "ig_keep_1",
            impressions: 400,
            likes: 45,
            metricKey: keepKey,
            platform: "instagram",
            postId: null,
            publishedAt,
            saves: 2,
            shares: 1,
            socialAccountId: SocialAccountId.make("sa_ig_1"),
            source: "native",
            syncedAt: firstSyncedAt,
            views: 420,
            workspaceId: wsId,
          }),
        ),
        // Regular workspace owner cannot invoke ForgetOrganicPostMetrics
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new ForgetOrganicPostMetrics({ metricKey: targetKey, workspaceId: wsId })),
        Story.rejected(
          new Forbidden({
            reason: "Only system workers may forget expired or revoked organic post metrics.",
          }),
        ),
        // MCP agent cannot invoke ForgetOrganicPostMetrics
        Story.provide(
          CurrentActor,
          mcpMember(wsId, ownerId, "owner", "mcp_agent_1", ["workspace:write"]),
        ),
        Story.when(new ForgetOrganicPostMetrics({ metricKey: targetKey, workspaceId: wsId })),
        Story.rejected(
          new Forbidden({
            reason: "Only system workers may forget expired or revoked organic post metrics.",
          }),
        ),
        // Cross-workspace ForgetOrganicPostMetrics is rejected even for system actor
        Story.provide(CurrentActor, system("analytics-retention")),
        Story.when(new ForgetOrganicPostMetrics({ metricKey: targetKey, workspaceId: otherWsId })),
        Story.rejected(
          new Forbidden({
            reason: "Metric snapshot belongs to a different workspace.",
          }),
        ),
        // System actor forgets the target metric snapshot cleanly
        Story.when(new ForgetOrganicPostMetrics({ metricKey: targetKey, workspaceId: wsId })),
        Story.then(
          PostMetricSnapshot.ref(targetKey),
          new OrganicPostMetricsForgotten({ metricKey: targetKey, workspaceId: wsId }),
        ),
        // Second forget on an already Absent aggregate is an idempotent no-op
        Story.when(new ForgetOrganicPostMetrics({ metricKey: targetKey, workspaceId: wsId })),
        Story.then(PostMetricSnapshot.ref(targetKey)),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          expect(view.organicPosts[targetKey]).toBeUndefined();
          expect(view.organicPosts[keepKey]?.likes).toBe(45);
        }),
        // Compact and purge the forgotten snapshot, then re-record with the same metricKey
        Story.compact(PostMetricSnapshot.ref(targetKey), CompactPostMetricSnapshot),
        Story.rewrite(PostMetricSnapshot.ref(targetKey), new PurgePostMetricSnapshot()),
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 2,
            comments: 4,
            externalPostId: "vid_expire_1",
            impressions: 350,
            likes: 64,
            metricKey: targetKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 1,
            shares: 2,
            socialAccountId: SocialAccountId.make("sa_yt_1"),
            source: "native",
            syncedAt: secondSyncedAt,
            views: 610,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(targetKey),
          new OrganicPostMetricsRecorded({
            clicks: 2,
            comments: 4,
            externalPostId: "vid_expire_1",
            impressions: 350,
            likes: 64,
            metricKey: targetKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 1,
            shares: 2,
            socialAccountId: SocialAccountId.make("sa_yt_1"),
            source: "native",
            syncedAt: secondSyncedAt,
            views: 610,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          expect(view.organicPosts[targetKey]?.views).toBe(610);
          expect(view.organicPosts[targetKey]?.likes).toBe(64);
          expect(view.organicPosts[targetKey]?.syncedAt).toEqual(secondSyncedAt);
          expect(view.organicPosts[keepKey]?.likes).toBe(45);
        }),
      );
    },
  );

  it.effect(
    "trims aged OrganicPostMetricsRecorded events on active posts via PruneExpiredOrganicPostMetrics while preserving current counts",
    () => {
      const activeKey = PostMetricKey.make("sa_yt_active:vid_aged_1");
      const publishedAt = DateTime.makeUnsafe("2026-10-01T10:00:00Z");
      const aged60d = DateTime.makeUnsafe("2026-10-20T12:00:00Z");
      const aged31d = DateTime.makeUnsafe("2026-11-18T12:00:00Z");
      const fresh0d = DateTime.makeUnsafe("2026-12-19T12:00:00Z");
      const cutoff29d = DateTime.makeUnsafe("2026-11-20T12:00:00Z");

      return analyticsStory(
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 2,
            comments: 1,
            externalPostId: "vid_aged_1",
            impressions: 100,
            likes: 10,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 0,
            shares: 1,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: aged60d,
            views: 100,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(activeKey),
          new OrganicPostMetricsRecorded({
            clicks: 2,
            comments: 1,
            externalPostId: "vid_aged_1",
            impressions: 100,
            likes: 10,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 0,
            shares: 1,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: aged60d,
            views: 100,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 4,
            comments: 3,
            externalPostId: "vid_aged_1",
            impressions: 300,
            likes: 30,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 1,
            shares: 2,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: aged31d,
            views: 350,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(activeKey),
          new OrganicPostMetricsRecorded({
            clicks: 4,
            comments: 3,
            externalPostId: "vid_aged_1",
            impressions: 300,
            likes: 30,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 1,
            shares: 2,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: aged31d,
            views: 350,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordOrganicPostMetrics({
            clicks: 8,
            comments: 6,
            externalPostId: "vid_aged_1",
            impressions: 550,
            likes: 75,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 3,
            shares: 5,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: fresh0d,
            views: 620,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          PostMetricSnapshot.ref(activeKey),
          new OrganicPostMetricsRecorded({
            clicks: 8,
            comments: 6,
            externalPostId: "vid_aged_1",
            impressions: 550,
            likes: 75,
            metricKey: activeKey,
            platform: "youtube",
            postId: null,
            publishedAt,
            saves: 3,
            shares: 5,
            socialAccountId: SocialAccountId.make("sa_yt_active"),
            source: "native",
            syncedAt: fresh0d,
            views: 620,
            workspaceId: wsId,
          }),
        ),
        Story.rewrite(
          PostMetricSnapshot.ref(activeKey),
          new PruneExpiredOrganicPostMetrics({ cutoff: cutoff29d }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          expect(view.organicPosts[activeKey]?.views).toBe(620);
          expect(view.organicPosts[activeKey]?.likes).toBe(75);
          expect(view.organicPosts[activeKey]?.syncedAt).toEqual(fresh0d);
        }),
      );
    },
  );

  it.effect(
    "prevents server-clock spoofing, cumulative multi-campaign cap bypasses, zero-budget resume, reconnect spend resets, and free-tier ad writes",
    () => {
      const adAccountId = AdAccountId.make("ad_meta_cap");
      const adAccountRef = AdAccount.ref(adAccountId);
      const propA = AdChangeProposalId.make("prop_cap_a");
      const propB = AdChangeProposalId.make("prop_cap_b");
      const propResumeZero = AdChangeProposalId.make("prop_resume_zero");

      return adsStory(
        // Dec 12 -> 20 remaining days in December (31 - 12 + 1 = 20)
        Story.clock("2026-12-12T10:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Cap Guard Meta",
            externalAccountId: "act_999",
            network: "meta",
            vaultRef: "vault:meta:cap",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Cap Guard Meta",
            externalAccountId: "act_999",
            network: "meta",
            vaultRef: "vault:meta:cap",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
        // Every plan allows writes, Free included: $50/day cap, $1,500/month ceiling
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, {
            entitlements: { activeSocialAccountCount: 0, maxSocialAccounts: 3 },
            remainingDaysInMonth: 20,
          }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 150_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 5000,
              monthlySpendCeilingCents: 150_000,
            },
            status: "writesApproved",
            workspaceId: wsId,
          }),
        ),
        // Sync $400 MTD spend; reconnecting MUST preserve MTD spend (not wipe to 0)
        Story.provide(CurrentActor, system("metrics-sync")),
        Story.when(
          new SyncAdAccountMonthSpend({
            adAccountId,
            currentMonthSpendCents: 40_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountMonthSpendSynced({
            adAccountId,
            currentMonthSpendCents: 40_000,
            workspaceId: wsId,
          }),
        ),
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 20 }),
        ),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Cap Guard Meta",
            externalAccountId: "act_999",
            network: "meta",
            vaultRef: "vault:meta:cap2",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountConnected({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Cap Guard Meta",
            externalAccountId: "act_999",
            network: "meta",
            vaultRef: "vault:meta:cap2",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
        Story.view(
          WorkspaceAds,
          wsId,
          (view) => view.accounts[adAccountId]?.currentMonthSpendCents === 40_000,
        ),
        // The next sync reads what runs again, and writes are back on
        ...expectFirstSync(adAccountId, wsId, 40_000),
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 20 }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 150_000,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 5000,
              monthlySpendCeilingCents: 150_000,
            },
            status: "writesApproved",
            workspaceId: wsId,
          }),
        ),
        // Propose $40/day on camp A ($400 + $40 * 20 = $1,200 <= $1,500) -> OK
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propA,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp A",
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propA,
            proposedByKind: "member",
            proposedByUserId: ownerId,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp A",
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propA }),
        ...expectBudgetRead(propA, "campaign:camp_a", 4000, wsId),
        ...expectAdWebhooks(propA, 1),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 4000,
            proposalId: propA,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeApproved({
            adAccountId,
            approvedBy: ownerId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 5000,
            ceilingMonthlySpendCents: 150_000,
            commitmentRef: "campaign:camp_a",
            currentDailyBudgetCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId: propA,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_a", previousDailyBudgetCents: 4000 },
            changeId: propA,
            committedDailyBudgetCents: 4000,
            targetDailyBudgetCents: 4000,
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
          proposalId: propA,
          proposedDailyBudgetCents: 4000,
          proposedValue: "$40.00/day",
          targetRef: "campaign:camp_a",
          workspaceId: wsId,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "$40.00/day",
          previousValueSnapshot: "$0/day",
        }),
        Story.then(
          adAccountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: propA,
            workspaceId: wsId,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: propA,
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "$40.00/day",
            network: "meta",
            previousValueSnapshot: "$0/day",
            proposalId: propA,
            workspaceId: wsId,
          }),
        ),
        ...expectAdWebhooks(propA, 4),
        // Propose $40/day on camp B -> cumulative ($400 + ($40+$40)*20 = $2,000 > $1,500) MUST reject
        // even if caller tries to spoof remainingDaysInMonth: 1!
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propB,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp B",
            targetRef: "campaign:camp_b",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propB),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: propB,
            proposedByKind: "member",
            proposedByUserId: ownerId,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp B",
            targetRef: "campaign:camp_b",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propB }),
        ...expectBudgetRead(propB, "campaign:camp_b", 4000, wsId),
        ...expectAdWebhooks(propB, 1),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 4000,
            proposalId: propB,
            remainingDaysInMonth: 1,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new AdSpendCeilingExceeded({
            dailyBudgetCapCents: 5000,
            monthlySpendCeilingCents: 150_000,
            proposedDailyBudgetCents: 4000,
          }),
        ),
        // Zero-budget resumeCampaign cannot slip past spend cap checks
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "PAUSED",
            estimatedDailySpendDeltaCents: 0,
            field: "status",
            kind: "resumeCampaign",
            linkedPostId: null,
            network: "meta",
            proposalId: propResumeZero,
            proposedDailyBudgetCents: 0,
            proposedValue: "ACTIVE",
            rationale: "Resume campaign",
            targetRef: "campaign:camp_paused",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propResumeZero),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "PAUSED",
            estimatedDailySpendDeltaCents: 0,
            field: "status",
            kind: "resumeCampaign",
            linkedPostId: null,
            network: "meta",
            proposalId: propResumeZero,
            proposedByKind: "member",
            proposedByUserId: ownerId,
            proposedDailyBudgetCents: 0,
            proposedValue: "ACTIVE",
            rationale: "Resume campaign",
            targetRef: "campaign:camp_paused",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propResumeZero }),
        ...expectBudgetRead(propResumeZero, "campaign:camp_paused", 0, wsId),
        ...expectAdWebhooks(propResumeZero, 1),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 0,
            proposalId: propResumeZero,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason:
              "Resuming a campaign or boosting a post requires specifying a positive daily budget so spend caps can be verified.",
          }),
        ),
      );
    },
  );

  it.effect("replaces same-campaign committed budget without double-counting", () => {
    const wsId = WorkspaceId.make("ws_ads_same_target");
    const ownerId = UserId.make("usr_owner_same");
    const adAccountId = AdAccountId.make("ad_same_1");
    const propInitial = AdChangeProposalId.make("prop_same_initial");
    const propRaise = AdChangeProposalId.make("prop_same_raise");
    const accountRef = AdAccount.ref(adAccountId);

    return adsStory(
      Story.provide(CurrentActor, system("oauth")),
      Story.when(
        new ConnectAdAccount({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Same Target Ads",
          externalAccountId: "act_same_1",
          network: "meta",
          vaultRef: "vault:same_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountConnected({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Same Target Ads",
          externalAccountId: "act_same_1",
          network: "meta",
          vaultRef: "vault:same_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ adAccountId }),
      ...expectFirstSync(adAccountId, wsId),
      // A whole month left, $100/day cap, $2,790/mo ceiling
      Story.provide(
        CurrentActor,
        humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 31 }),
      ),
      Story.when(
        new ConfigureAdAccountWrites({
          adAccountId,
          dailyBudgetCapCents: 10_000,
          enableWrites: true,
          monthlySpendCeilingCents: 279_000,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountWritesConfigured({
          adAccountId,
          ceiling: {
            currency: "USD",
            dailyBudgetCapCents: 10_000,
            monthlySpendCeilingCents: 279_000,
          },
          status: "writesApproved",
          workspaceId: wsId,
        }),
      ),
      // 1. Set camp_1 to $50/day ($1,550 projected <= $2,790)
      Story.when(
        new ProposeAdChange({
          adAccountId,
          campaignId: null,
          currentValue: "$25/day",
          estimatedDailySpendDeltaCents: 2500,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId: propInitial,
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          rationale: "Set camp_1 to $50/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propInitial),
        new AdChangeProposed({
          adAccountId,
          campaignId: null,
          currentValue: "$25/day",
          estimatedDailySpendDeltaCents: 2500,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId: propInitial,
          proposedByKind: "member",
          proposedByUserId: ownerId,
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          rationale: "Set camp_1 to $50/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propInitial }),
      ...expectBudgetRead(propInitial, "campaign:camp_1", 5000, wsId),
      ...expectAdWebhooks(propInitial, 1, wsId),
      Story.when(
        new ApproveAdChange({
          adAccountId,
          expectedDailyBudgetCents: 5000,
          proposalId: propInitial,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propInitial),
        new AdChangeApproved({
          adAccountId,
          approvedBy: ownerId,
          approvedWithinCeiling: true,
          ceilingDailyBudgetCapCents: 10_000,
          ceilingMonthlySpendCents: 279_000,
          commitmentRef: "campaign:camp_1",
          currentDailyBudgetCents: 5000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
          previousTargetDailyBudgetCents: 0,
          proposalId: propInitial,
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountCommittedSpendUpdated({
          adAccountId,
          budgetChange: { budgetRef: "campaign:camp_1", previousDailyBudgetCents: 5000 },
          changeId: propInitial,
          committedDailyBudgetCents: 5000,
          targetDailyBudgetCents: 5000,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.call(AdExecutor.applyAndVerify, {
        adAccountId,
        field: "dailyBudgetCents",
        kind: "updateBudget",
        network: "meta",
        proposalId: propInitial,
        proposedDailyBudgetCents: 5000,
        proposedValue: "$50.00/day",
        targetRef: "campaign:camp_1",
        workspaceId: wsId,
      }),
      Story.succeed(AdExecutor.applyAndVerify, {
        liveVerifiedValue: "$50.00/day",
        previousValueSnapshot: "$25.00/day",
      }),
      Story.then(
        accountRef,
        new AdAccountWriteStarted({
          adAccountId,
          changeId: propInitial,
          workspaceId: wsId,
        }),
        new AdAccountChangeSettled({
          adAccountId,
          budgetChanged: true,
          changeId: propInitial,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propInitial),
        new AdChangeVerified({
          adAccountId,
          liveVerifiedValue: "$50.00/day",
          network: "meta",
          previousValueSnapshot: "$25.00/day",
          proposalId: propInitial,
          workspaceId: wsId,
        }),
      ),
      ...expectAdWebhooks(propInitial, 4, wsId),
      // 2. Update SAME camp_1 to $60/day: replaces $50 -> $60 ($1,860 projected <= $2,790).
      // Previously double-counted ($50 + $60 = $110 -> $3,410 > $2,790) and falsely rejected!
      Story.when(
        new ProposeAdChange({
          adAccountId,
          campaignId: null,
          currentValue: "$50/day",
          estimatedDailySpendDeltaCents: 1000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId: propRaise,
          proposedDailyBudgetCents: 6000,
          proposedValue: "$60.00/day",
          rationale: "Adjust same campaign to $60/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propRaise),
        new AdChangeProposed({
          adAccountId,
          campaignId: null,
          currentValue: "$50/day",
          estimatedDailySpendDeltaCents: 1000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId: propRaise,
          proposedByKind: "member",
          proposedByUserId: ownerId,
          proposedDailyBudgetCents: 6000,
          proposedValue: "$60.00/day",
          rationale: "Adjust same campaign to $60/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propRaise }),
      ...expectBudgetRead(propRaise, "campaign:camp_1", 6000, wsId),
      ...expectAdWebhooks(propRaise, 1, wsId),
      Story.when(
        new ApproveAdChange({
          adAccountId,
          expectedDailyBudgetCents: 6000,
          proposalId: propRaise,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propRaise),
        new AdChangeApproved({
          adAccountId,
          approvedBy: ownerId,
          approvedWithinCeiling: true,
          ceilingDailyBudgetCapCents: 10_000,
          ceilingMonthlySpendCents: 279_000,
          commitmentRef: "campaign:camp_1",
          currentDailyBudgetCents: 6000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
          previousTargetDailyBudgetCents: 5000,
          proposalId: propRaise,
          proposedDailyBudgetCents: 6000,
          proposedValue: "$60.00/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountCommittedSpendUpdated({
          adAccountId,
          budgetChange: { budgetRef: "campaign:camp_1", previousDailyBudgetCents: 6000 },
          changeId: propRaise,
          committedDailyBudgetCents: 6000,
          targetDailyBudgetCents: 6000,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.call(AdExecutor.applyAndVerify, {
        adAccountId,
        field: "dailyBudgetCents",
        kind: "updateBudget",
        network: "meta",
        proposalId: propRaise,
        proposedDailyBudgetCents: 6000,
        proposedValue: "$60.00/day",
        targetRef: "campaign:camp_1",
        workspaceId: wsId,
      }),
      Story.succeed(AdExecutor.applyAndVerify, {
        liveVerifiedValue: "$60.00/day",
        previousValueSnapshot: "$50.00/day",
      }),
      Story.then(
        accountRef,
        new AdAccountWriteStarted({
          adAccountId,
          changeId: propRaise,
          workspaceId: wsId,
        }),
        new AdAccountChangeSettled({
          adAccountId,
          budgetChanged: true,
          changeId: propRaise,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propRaise),
        new AdChangeVerified({
          adAccountId,
          liveVerifiedValue: "$60.00/day",
          network: "meta",
          previousValueSnapshot: "$50.00/day",
          proposalId: propRaise,
          workspaceId: wsId,
        }),
      ),
      ...expectAdWebhooks(propRaise, 4, wsId),
    );
  });

  it.effect("allows pauseCampaign even when MTD spend exceeds monthly ceiling", () => {
    const wsId = WorkspaceId.make("ws_ads_pause_overcap");
    const ownerId = UserId.make("usr_owner_pause");
    const adAccountId = AdAccountId.make("ad_pause_1");
    const propPause = AdChangeProposalId.make("prop_pause_overcap");
    const accountRef = AdAccount.ref(adAccountId);

    return adsStory(
      Story.provide(CurrentActor, system("oauth")),
      Story.when(
        new ConnectAdAccount({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Overcap Ads",
          externalAccountId: "act_pause_1",
          network: "meta",
          vaultRef: "vault:pause_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountConnected({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Overcap Ads",
          externalAccountId: "act_pause_1",
          network: "meta",
          vaultRef: "vault:pause_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ adAccountId }),
      Story.provide(
        CurrentActor,
        humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 10 }),
      ),
      Story.when(
        new ConfigureAdAccountWrites({
          adAccountId,
          dailyBudgetCapCents: 10_000,
          enableWrites: true,
          monthlySpendCeilingCents: 90_000,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountWritesConfigured({
          adAccountId,
          ceiling: {
            currency: "USD",
            dailyBudgetCapCents: 10_000,
            monthlySpendCeilingCents: 90_000,
          },
          status: "writesApproved",
          workspaceId: wsId,
        }),
      ),
      // MTD spend ($1,000) already exceeds monthly ceiling ($900)
      Story.provide(CurrentActor, system("metrics")),
      Story.when(
        new SyncAdAccountMonthSpend({
          adAccountId,
          currentMonthSpendCents: 100_000,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountMonthSpendSynced({
          adAccountId,
          currentMonthSpendCents: 100_000,
          workspaceId: wsId,
        }),
      ),
      Story.provide(
        CurrentActor,
        humanMember(wsId, ownerId, "owner", false, { remainingDaysInMonth: 10 }),
      ),
      Story.when(
        new ProposeAdChange({
          adAccountId,
          campaignId: null,
          currentValue: "ACTIVE",
          estimatedDailySpendDeltaCents: -6000,
          field: "status",
          kind: "pauseCampaign",
          linkedPostId: null,
          network: "meta",
          proposalId: propPause,
          proposedDailyBudgetCents: 0,
          proposedValue: "PAUSED",
          rationale: "Stop runaway spend immediately",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propPause),
        new AdChangeProposed({
          adAccountId,
          campaignId: null,
          currentValue: "ACTIVE",
          estimatedDailySpendDeltaCents: -6000,
          field: "status",
          kind: "pauseCampaign",
          linkedPostId: null,
          network: "meta",
          proposalId: propPause,
          proposedByKind: "member",
          proposedByUserId: ownerId,
          proposedDailyBudgetCents: 0,
          proposedValue: "PAUSED",
          rationale: "Stop runaway spend immediately",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propPause }),
      ...expectBudgetRead(propPause, "campaign:camp_1", 0, wsId),
      ...expectAdWebhooks(propPause, 1, wsId),
      Story.when(
        new ApproveAdChange({
          adAccountId,
          expectedDailyBudgetCents: 0,
          proposalId: propPause,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propPause),
        new AdChangeApproved({
          adAccountId,
          approvedBy: ownerId,
          approvedWithinCeiling: true,
          ceilingDailyBudgetCapCents: 10_000,
          ceilingMonthlySpendCents: 90_000,
          commitmentRef: "campaign:camp_1",
          currentDailyBudgetCents: 0,
          field: "status",
          kind: "pauseCampaign",
          network: "meta",
          previousTargetDailyBudgetCents: 0,
          proposalId: propPause,
          proposedDailyBudgetCents: 0,
          proposedValue: "PAUSED",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AdAccountCommittedSpendUpdated({
          adAccountId,
          changeId: propPause,
          committedDailyBudgetCents: 0,
          targetDailyBudgetCents: 0,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.call(AdExecutor.applyAndVerify, {
        adAccountId,
        field: "status",
        kind: "pauseCampaign",
        network: "meta",
        proposalId: propPause,
        proposedDailyBudgetCents: 0,
        proposedValue: "PAUSED",
        targetRef: "campaign:camp_1",
        workspaceId: wsId,
      }),
      Story.succeed(AdExecutor.applyAndVerify, {
        liveVerifiedValue: "PAUSED",
        previousValueSnapshot: "ACTIVE",
      }),
      Story.then(
        accountRef,
        new AdAccountWriteStarted({
          adAccountId,
          changeId: propPause,
          workspaceId: wsId,
        }),
        new AdAccountChangeSettled({
          adAccountId,
          budgetChanged: true,
          changeId: propPause,
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        AdChangeProposal.ref(propPause),
        new AdChangeVerified({
          adAccountId,
          liveVerifiedValue: "PAUSED",
          network: "meta",
          previousValueSnapshot: "ACTIVE",
          proposalId: propPause,
          workspaceId: wsId,
        }),
      ),
      ...expectAdWebhooks(propPause, 4, wsId),
    );
  });

  it.effect(
    "prevents SyncAdAccountMonthSpend spend-ceiling desync, allows pause/neg-keyword at $0 cap, and releases committed spend on execution failure",
    () => {
      const workspace = WorkspaceId.make("ws_ads_tla_guards");
      const owner = UserId.make("usr_owner_tla");
      const adAccountId = AdAccountId.make("ad_tla_1");
      const accountRef = AdAccount.ref(adAccountId);
      const propA = AdChangeProposalId.make("prop_tla_a");
      const propB = AdChangeProposalId.make("prop_tla_b");
      const propFail = AdChangeProposalId.make("prop_tla_fail");
      const propPauseZeroCap = AdChangeProposalId.make("prop_tla_pause_0");
      const propNegZeroCap = AdChangeProposalId.make("prop_tla_neg_0");
      const propBudgetZeroCap = AdChangeProposalId.make("prop_tla_budget_0");
      const staleRead = {
        budgets: [{ dailyBudgetCents: 2000, targetRef: "campaign:camp_a" }],
        readAtMs: 0,
      };

      return adsStory(
        Story.provide(CurrentActor, system("oauth")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "TLA Guard Ads",
            externalAccountId: "act_tla_1",
            network: "google",
            vaultRef: "vault:tla_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "TLA Guard Ads",
            externalAccountId: "act_tla_1",
            network: "google",
            vaultRef: "vault:tla_1",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ adAccountId }),
        ...expectFirstSync(adAccountId, workspace),
        Story.provide(
          CurrentActor,
          humanMember(workspace, owner, "owner", false, { remainingDaysInMonth: 10 }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 500_000,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 10_000,
              monthlySpendCeilingCents: 500_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        // Approve camp A ($50/day) and camp B ($50/day) -> committed = $100/day
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propA,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            rationale: "Fund camp A",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propA,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            rationale: "Fund camp A",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propA }),
        ...expectBudgetRead(propA, "campaign:camp_a", 5000, workspace),
        ...expectAdWebhooks(propA, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 5000,
            proposalId: propA,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 500_000,
            commitmentRef: "campaign:camp_a",
            currentDailyBudgetCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "google",
            previousTargetDailyBudgetCents: 0,
            proposalId: propA,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_a", previousDailyBudgetCents: 5000 },
            changeId: propA,
            committedDailyBudgetCents: 5000,
            targetDailyBudgetCents: 5000,
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "google",
          proposalId: propA,
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          targetRef: "campaign:camp_a",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "$50.00/day",
          previousValueSnapshot: "$0/day",
        }),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: propA,
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: propA,
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "$50.00/day",
            network: "google",
            previousValueSnapshot: "$0/day",
            proposalId: propA,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(propA, 4, workspace),
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propB,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            rationale: "Fund camp B",
            targetRef: "campaign:camp_b",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propB),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propB,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            rationale: "Fund camp B",
            targetRef: "campaign:camp_b",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propB }),
        ...expectBudgetRead(propB, "campaign:camp_b", 5000, workspace),
        ...expectAdWebhooks(propB, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 5000,
            proposalId: propB,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propB),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 500_000,
            commitmentRef: "campaign:camp_b",
            currentDailyBudgetCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "google",
            previousTargetDailyBudgetCents: 0,
            proposalId: propB,
            proposedDailyBudgetCents: 5000,
            proposedValue: "$50.00/day",
            targetRef: "campaign:camp_b",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_b", previousDailyBudgetCents: 5000 },
            changeId: propB,
            committedDailyBudgetCents: 10_000,
            targetDailyBudgetCents: 5000,
            targetRef: "campaign:camp_b",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "google",
          proposalId: propB,
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          targetRef: "campaign:camp_b",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "$50.00/day",
          previousValueSnapshot: "$0/day",
        }),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: propB,
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: propB,
            targetRef: "campaign:camp_b",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propB),
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "$50.00/day",
            network: "google",
            previousValueSnapshot: "$0/day",
            proposalId: propB,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(propB, 4, workspace),
        // A sync that read 2000 before these changes were over MUST NOT replace the 10_000
        Story.provide(CurrentActor, system("metrics")),
        Story.when(
          new SyncAdAccountMonthSpend({
            adAccountId,
            currentMonthSpendCents: 15_000,
            running: staleRead,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountMonthSpendSynced({
            activeDailyBudgetCents: 10_000,
            adAccountId,
            currentMonthSpendCents: 15_000,
            running: staleRead,
            workspaceId: workspace,
          }),
        ),
        // Execution failure releases committed spend for camp C (was $0 -> $40 -> failed -> restored $0)
        Story.provide(
          CurrentActor,
          humanMember(workspace, owner, "owner", false, { remainingDaysInMonth: 10 }),
        ),
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propFail,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Fund camp C",
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propFail),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propFail,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Fund camp C",
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propFail }),
        ...expectBudgetRead(propFail, "campaign:camp_c", 4000, workspace),
        ...expectAdWebhooks(propFail, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 4000,
            proposalId: propFail,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propFail),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 500_000,
            commitmentRef: "campaign:camp_c",
            currentDailyBudgetCents: 4000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "google",
            previousTargetDailyBudgetCents: 0,
            proposalId: propFail,
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_c", previousDailyBudgetCents: 4000 },
            changeId: propFail,
            committedDailyBudgetCents: 14_000,
            targetDailyBudgetCents: 4000,
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "google",
          proposalId: propFail,
          proposedDailyBudgetCents: 4000,
          proposedValue: "$40.00/day",
          targetRef: "campaign:camp_c",
          workspaceId: workspace,
        }),
        Story.fail(
          AdExecutor.applyAndVerify,
          new AdExecutionError({
            nothingWritten: true,
            reason: "Google Ads API rejected campaign budget",
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: propFail,
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: false,
            changeId: propFail,
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propFail),
          new AdChangeExecutionFailed({
            adAccountId,
            commitmentRef: "campaign:camp_c",
            errorMessage: "Google Ads API rejected campaign budget",
            expectedTargetDailyBudgetCents: 4000,
            kind: "updateBudget",
            network: "google",
            previousTargetDailyBudgetCents: 0,
            proposalId: propFail,
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(propFail, 4, workspace),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            committedDailyBudgetCents: 10_000,
            targetDailyBudgetCents: 0,
            targetRef: "campaign:camp_c",
            workspaceId: workspace,
          }),
        ),
        // Owner drops daily cap and monthly ceiling to $0 (emergency freeze)
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 0,
            enableWrites: true,
            monthlySpendCeilingCents: 0,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 0,
              monthlySpendCeilingCents: 0,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        // Even at $0 daily cap with non-zero proposedDailyBudgetCents, addNegativeKeyword & pauseCampaign succeed!
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "",
            estimatedDailySpendDeltaCents: 0,
            field: "negativeKeywords",
            kind: "addNegativeKeyword",
            linkedPostId: null,
            network: "google",
            proposalId: propNegZeroCap,
            proposedDailyBudgetCents: 5000,
            proposedValue: "free download",
            rationale: "Stop wasted clicks",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propNegZeroCap),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "",
            estimatedDailySpendDeltaCents: 0,
            field: "negativeKeywords",
            kind: "addNegativeKeyword",
            linkedPostId: null,
            network: "google",
            proposalId: propNegZeroCap,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 5000,
            proposedValue: "free download",
            rationale: "Stop wasted clicks",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propNegZeroCap }),
        ...expectAdWebhooks(propNegZeroCap, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 5000,
            proposalId: propNegZeroCap,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propNegZeroCap),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 0,
            ceilingMonthlySpendCents: 0,
            commitmentRef: "campaign:camp_a",
            currentDailyBudgetCents: 0,
            field: "negativeKeywords",
            kind: "addNegativeKeyword",
            network: "google",
            proposalId: propNegZeroCap,
            proposedDailyBudgetCents: 5000,
            proposedValue: "free download",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "negativeKeywords",
          kind: "addNegativeKeyword",
          network: "google",
          proposalId: propNegZeroCap,
          proposedDailyBudgetCents: 5000,
          proposedValue: "free download",
          targetRef: "campaign:camp_a",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "free download",
          previousValueSnapshot: "",
        }),
        Story.then(
          AdChangeProposal.ref(propNegZeroCap),
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "free download",
            network: "google",
            previousValueSnapshot: "",
            proposalId: propNegZeroCap,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(propNegZeroCap, 4, workspace),
        // Pausing camp A at $0 cap succeeds AND preserves camp B's $50/day (committed drops 10_000 -> 5000)
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "ACTIVE",
            estimatedDailySpendDeltaCents: -5000,
            field: "status",
            kind: "pauseCampaign",
            linkedPostId: null,
            network: "google",
            proposalId: propPauseZeroCap,
            proposedDailyBudgetCents: 5000,
            proposedValue: "PAUSED",
            rationale: "Emergency stop camp A",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propPauseZeroCap),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "ACTIVE",
            estimatedDailySpendDeltaCents: -5000,
            field: "status",
            kind: "pauseCampaign",
            linkedPostId: null,
            network: "google",
            proposalId: propPauseZeroCap,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 5000,
            proposedValue: "PAUSED",
            rationale: "Emergency stop camp A",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propPauseZeroCap }),
        ...expectBudgetRead(propPauseZeroCap, "campaign:camp_a", 5000, workspace),
        ...expectAdWebhooks(propPauseZeroCap, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 5000,
            proposalId: propPauseZeroCap,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propPauseZeroCap),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 0,
            ceilingMonthlySpendCents: 0,
            commitmentRef: "campaign:camp_a",
            currentDailyBudgetCents: 5000,
            field: "status",
            kind: "pauseCampaign",
            network: "google",
            previousTargetDailyBudgetCents: 5000,
            proposalId: propPauseZeroCap,
            proposedDailyBudgetCents: 5000,
            proposedValue: "PAUSED",
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            changeId: propPauseZeroCap,
            // Camp A counts until the pause ran
            committedDailyBudgetCents: 10_000,
            targetDailyBudgetCents: 0,
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "status",
          kind: "pauseCampaign",
          network: "google",
          proposalId: propPauseZeroCap,
          proposedDailyBudgetCents: 5000,
          proposedValue: "PAUSED",
          targetRef: "campaign:camp_a",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "PAUSED",
          previousValueSnapshot: "ACTIVE",
        }),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: propPauseZeroCap,
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: propPauseZeroCap,
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            committedDailyBudgetCents: 5000,
            targetDailyBudgetCents: 0,
            targetRef: "campaign:camp_a",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propPauseZeroCap),
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "PAUSED",
            network: "google",
            previousValueSnapshot: "ACTIVE",
            proposalId: propPauseZeroCap,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(propPauseZeroCap, 4, workspace),
        // Spend-bearing updateBudget STILL rejects at $0 cap
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 100,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propBudgetZeroCap,
            proposedDailyBudgetCents: 100,
            proposedValue: "$1.00/day",
            rationale: "Blocked during freeze",
            targetRef: "campaign:camp_d",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          AdChangeProposal.ref(propBudgetZeroCap),
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "$0/day",
            estimatedDailySpendDeltaCents: 100,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "google",
            proposalId: propBudgetZeroCap,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 100,
            proposedValue: "$1.00/day",
            rationale: "Blocked during freeze",
            targetRef: "campaign:camp_d",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId: propBudgetZeroCap }),
        ...expectBudgetRead(propBudgetZeroCap, "campaign:camp_d", 100, workspace),
        ...expectAdWebhooks(propBudgetZeroCap, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 100,
            proposalId: propBudgetZeroCap,
            workspaceId: workspace,
          }),
        ),
        Story.rejected(
          new AdSpendCeilingExceeded({
            dailyBudgetCapCents: 0,
            monthlySpendCeilingCents: 0,
            proposedDailyBudgetCents: 100,
          }),
        ),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.accounts[adAccountId]?.committedDailyBudgetCents).toBe(5000);
          expect(view.proposals[propFail]?.status).toBe("failed");
          expect(view.proposals[propPauseZeroCap]?.status).toBe("verified");
          expect(view.proposals[propNegZeroCap]?.status).toBe("verified");
        }),
      );
    },
  );

  it.effect(
    "refuses writes for legacy unknown-currency AdAccount until backfilled with JPY, and decodes pre-upgrade state without currency",
    () => {
      const workspace = WorkspaceId.make("ws_ads_currency_guard");
      const owner = UserId.make("usr_owner_curr");
      const adAccountId = AdAccountId.make("ad_jpy_legacy");
      const accountRef = AdAccount.ref(adAccountId);
      const proposalId = AdChangeProposalId.make("prop_jpy_1");
      const proposalRef = AdChangeProposal.ref(proposalId);

      // Verify pre-upgrade persisted AdAccountState without `currency` still decodes cleanly!
      const legacyStateDecoded = Schema.decodeSync(Schema.fromJsonString(AdAccountState))(
        JSON.stringify({
          _tag: "Connected",
          adAccountId: "ad_jpy_legacy",
          ceiling: {
            currency: "USD",
            dailyBudgetCapCents: 0,
            monthlySpendCeilingCents: 0,
          },
          committedDailyBudgetCents: 0,
          committedTargetBudgets: [],
          currentMonthSpendCents: 0,
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Legacy Tokyo Ads",
          externalAccountId: "act_jpy_99",
          network: "meta",
          status: "connectedReadOnly",
          vaultRef: "vault:legacy",
          workspaceId: "ws_ads_currency_guard",
        }),
      );
      expect(legacyStateDecoded._tag).toBe("Connected");
      if (legacyStateDecoded._tag === "Connected") {
        expect(legacyStateDecoded.currency).toBeUndefined();
      }

      return adsStory(
        Story.provide(CurrentActor, system("oauth")),
        // Connect without currency (legacy/unknown)
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Tokyo Ads",
            externalAccountId: "act_jpy_99",
            network: "meta",
            vaultRef: "vault:legacy",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Tokyo Ads",
            externalAccountId: "act_jpy_99",
            network: "meta",
            vaultRef: "vault:legacy",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ adAccountId }),
        // Owner cannot enable writes while currency is unknown
        Story.provide(
          CurrentActor,
          humanMember(workspace, owner, "owner", false, { remainingDaysInMonth: 10 }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 155_000,
            workspaceId: workspace,
          }),
        ),
        Story.rejected(new AdAccountCurrencyUnknown()),
        // Backfill native JPY currency via MetricsSyncWorker
        Story.provide(CurrentActor, system("metrics-sync")),
        Story.when(
          new SyncAdAccountMonthSpend({
            adAccountId,
            currency: "JPY",
            currentMonthSpendCents: 12_000,
            running: nothingRuns,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountMonthSpendSynced({
            activeDailyBudgetCents: 0,
            adAccountId,
            currency: "JPY",
            currentMonthSpendCents: 12_000,
            running: nothingRuns,
            workspaceId: workspace,
          }),
        ),
        // Now owner can enable writes and ceiling carries JPY!
        Story.provide(
          CurrentActor,
          humanMember(workspace, owner, "owner", false, { remainingDaysInMonth: 10 }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            monthlySpendCeilingCents: 155_000,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "JPY",
              dailyBudgetCapCents: 5000,
              monthlySpendCeilingCents: 155_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: "3000",
            estimatedDailySpendDeltaCents: 2000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedDailyBudgetCents: 5000,
            proposedValue: "5000",
            rationale: "Raise Tokyo budget to 5000 JPY",
            targetRef: "camp_tokyo_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "3000",
            estimatedDailySpendDeltaCents: 2000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 5000,
            proposedValue: "5000",
            rationale: "Raise Tokyo budget to 5000 JPY",
            targetRef: "camp_tokyo_1",
            workspaceId: workspace,
          }),
        ),
        Story.replied({ proposalId }),
        ...expectBudgetRead(proposalId, "camp_tokyo_1", 5000, workspace),
        ...expectAdWebhooks(proposalId, 1, workspace),
        Story.when(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: 5000,
            proposalId,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 5000,
            ceilingMonthlySpendCents: 155_000,
            commitmentRef: "camp_tokyo_1",
            currentDailyBudgetCents: 5000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId,
            proposedDailyBudgetCents: 5000,
            proposedValue: "5000",
            targetRef: "camp_tokyo_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "camp_tokyo_1", previousDailyBudgetCents: 5000 },
            changeId: proposalId,
            committedDailyBudgetCents: 5000,
            targetDailyBudgetCents: 5000,
            targetRef: "camp_tokyo_1",
            workspaceId: workspace,
          }),
        ),
        Story.call(AdExecutor.applyAndVerify, {
          adAccountId,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
          proposalId,
          proposedDailyBudgetCents: 5000,
          proposedValue: "5000",
          targetRef: "camp_tokyo_1",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.applyAndVerify, {
          liveVerifiedValue: "5000",
          previousValueSnapshot: "3000",
        }),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: proposalId,
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: proposalId,
            targetRef: "camp_tokyo_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeVerified({
            adAccountId,
            liveVerifiedValue: "5000",
            network: "meta",
            previousValueSnapshot: "3000",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(proposalId, 4, workspace),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.accounts[adAccountId]?.currency).toBe("JPY");
          expect(view.accounts[adAccountId]?.ceiling.currency).toBe("JPY");
          expect(view.proposals[proposalId]?.status).toBe("verified");
          expect(view.proposals[proposalId]?.approvedBy).toBe(owner);
        }),
      );
    },
  );

  it.live(
    "returns a proposal to verified via AdChangeRollbackFailed when rollback exhausts retries so owner can retry rollback cleanly",
    () => {
      const workspace = WorkspaceId.make("ws_ads_rollback_retry");
      const owner = UserId.make("usr_owner_rb");
      const adAccountId = AdAccountId.make("ad_rb_1");
      const proposalId = AdChangeProposalId.make("prop_rb_1");
      const accountRef = AdAccount.ref(adAccountId);
      const proposalRef = AdChangeProposal.ref(proposalId);

      return adsStory(
        Story.given(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "EUR",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "EU Meta Ads",
            externalAccountId: "act_eu_rb",
            network: "meta",
            vaultRef: "vault:eu_rb",
            workspaceId: workspace,
          }),
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "EUR",
              dailyBudgetCapCents: 10_000,
              monthlySpendCeilingCents: 200_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
        ),
        Story.given(
          proposalRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "5000",
            estimatedDailySpendDeltaCents: 2500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 7500,
            proposedValue: "7500",
            rationale: "Scale EU campaign",
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 10_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 5000,
            proposalId,
            proposedDailyBudgetCents: 7500,
            proposedValue: "7500",
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
          new AdChangeVerified({
            liveVerifiedValue: "7500",
            previousValueSnapshot: "5000",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        Story.provide(CurrentActor, humanMember(workspace, owner, "owner")),
        // First rollback attempt fails all 3 retries (1 initial + 2 retries from policyRetrySchedule)
        Story.when(new RollbackAdChange({ adAccountId, proposalId, workspaceId: workspace })),
        Story.then(
          proposalRef,
          new AdChangeRollbackRequested({
            adAccountId,
            commitmentRef: "campaign:camp_eu_1",
            currentDailyBudgetCents: 7500,
            expectedTargetDailyBudgetCents: 7500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            // Approved before Peal recorded the budget it replaced, so it may only go down.
            maxDailyBudgetCents: 7500,
            network: "meta",
            previousTargetDailyBudgetCents: 7500,
            previousValueSnapshot: "5000",
            proposalId,
            requestedBy: owner,
            targetRef: "campaign:camp_eu_1",
            twoPhase: true,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_eu_1", previousDailyBudgetCents: 7500 },
            changeId: rollbackChangeId(proposalId),
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
        ),
        ...expectRollbackStart(proposalId, "campaign:camp_eu_1", 7500),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "5000",
          proposalId,
          targetRef: "campaign:camp_eu_1",
          workspaceId: workspace,
        }),
        Story.fail(
          AdExecutor.rollbackChange,
          new AdExecutionError({ reason: "Meta API 503 outage" }),
        ),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "5000",
          proposalId,
          targetRef: "campaign:camp_eu_1",
          workspaceId: workspace,
        }),
        Story.fail(
          AdExecutor.rollbackChange,
          new AdExecutionError({ reason: "Meta API 503 outage" }),
        ),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "5000",
          proposalId,
          targetRef: "campaign:camp_eu_1",
          workspaceId: workspace,
        }),
        Story.fail(
          AdExecutor.rollbackChange,
          new AdExecutionError({ reason: "Meta API 503 outage" }),
        ),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: rollbackChangeId(proposalId),
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            changeId: rollbackChangeId(proposalId),
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeRollbackFailed({
            adAccountId,
            errorMessage: "Meta API 503 outage",
            network: "meta",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(proposalId, 2, workspace),
        // Proposal returned to verified (NOT stuck in rolledBack!), committed spend stays 7500
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[proposalId]?.status).toBe("verified");
          expect(view.accounts[adAccountId]?.committedDailyBudgetCents).toBe(7500);
        }),
        // Owner retries rollback cleanly and now Meta succeeds -> rolledBack
        Story.when(new RollbackAdChange({ adAccountId, proposalId, workspaceId: workspace })),
        Story.then(
          proposalRef,
          new AdChangeRollbackRequested({
            adAccountId,
            commitmentRef: "campaign:camp_eu_1",
            currentDailyBudgetCents: 7500,
            expectedTargetDailyBudgetCents: 7500,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            // Approved before Peal recorded the budget it replaced, so it may only go down.
            maxDailyBudgetCents: 7500,
            network: "meta",
            previousTargetDailyBudgetCents: 7500,
            previousValueSnapshot: "5000",
            proposalId,
            requestedBy: owner,
            targetRef: "campaign:camp_eu_1",
            twoPhase: true,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          accountRef,
          new AdAccountCommittedSpendUpdated({
            adAccountId,
            budgetChange: { budgetRef: "campaign:camp_eu_1", previousDailyBudgetCents: 7500 },
            changeId: rollbackChangeId(proposalId),
            committedDailyBudgetCents: 7500,
            targetDailyBudgetCents: 7500,
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
        ),
        ...expectRollbackStart(proposalId, "campaign:camp_eu_1", 7500),
        Story.call(AdExecutor.rollbackChange, {
          adAccountId,
          field: "dailyBudgetCents",
          network: "meta",
          previousValueSnapshot: "5000",
          proposalId,
          targetRef: "campaign:camp_eu_1",
          workspaceId: workspace,
        }),
        Story.succeed(AdExecutor.rollbackChange, { reverted: true }),
        Story.then(
          accountRef,
          new AdAccountWriteStarted({
            adAccountId,
            changeId: rollbackChangeId(proposalId),
            workspaceId: workspace,
          }),
          new AdAccountChangeSettled({
            adAccountId,
            budgetChanged: true,
            changeId: rollbackChangeId(proposalId),
            targetRef: "campaign:camp_eu_1",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeRolledBack({
            adAccountId,
            network: "meta",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(proposalId, 3, workspace),
        // Peal doesn't know what it restored, so the highest it can be counts until the next sync.
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[proposalId]?.status).toBe("rolledBack");
          expect(view.accounts[adAccountId]?.committedDailyBudgetCents).toBe(7500);
        }),
      );
    },
  );

  it.live(
    "ConfigureAdAccountWrites validates currency match and preserves read-only ceiling currency for unknown-currency accounts",
    () => {
      const workspace = WorkspaceId.make("ws_ads_ccy_cfg");
      const owner = UserId.make("usr_ads_ccy_cfg");
      const jpyAccountId = AdAccountId.make("ad_cfg_jpy");
      const unknownAccountId = AdAccountId.make("ad_cfg_unknown");
      const jpyAccountRef = AdAccount.ref(jpyAccountId);
      const unknownAccountRef = AdAccount.ref(unknownAccountId);

      return adsStory(
        Story.provide(CurrentActor, humanMember(workspace, owner, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId: jpyAccountId,
            currency: "JPY",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Tokyo Ads",
            externalAccountId: "act_cfg_jpy",
            network: "meta",
            vaultRef: "vault:cfg:jpy",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          jpyAccountRef,
          new AdAccountConnected({
            adAccountId: jpyAccountId,
            currency: "JPY",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Tokyo Ads",
            externalAccountId: "act_cfg_jpy",
            network: "meta",
            vaultRef: "vault:cfg:jpy",
            workspaceId: workspace,
          }),
        ),
        // Mismatched currency fails with InvalidSpendCeiling
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId: jpyAccountId,
            currency: "EUR",
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 100_000,
            workspaceId: workspace,
          }),
        ),
        Story.rejected(new InvalidSpendCeiling()),
        // Matching currency succeeds and stores JPY ceiling
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId: jpyAccountId,
            currency: "JPY",
            dailyBudgetCapCents: 10_000,
            enableWrites: true,
            monthlySpendCeilingCents: 100_000,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          jpyAccountRef,
          new AdAccountWritesConfigured({
            adAccountId: jpyAccountId,
            ceiling: {
              currency: "JPY",
              dailyBudgetCapCents: 10_000,
              monthlySpendCeilingCents: 100_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        // Unknown-currency account allows read-only configuration with USD fallback ceiling
        Story.when(
          new ConnectAdAccount({
            adAccountId: unknownAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Unknown",
            externalAccountId: "act_cfg_unknown",
            network: "meta",
            vaultRef: "vault:cfg:unknown",
            workspaceId: workspace,
          }),
        ),
        Story.then(
          unknownAccountRef,
          new AdAccountConnected({
            adAccountId: unknownAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Unknown",
            externalAccountId: "act_cfg_unknown",
            network: "meta",
            vaultRef: "vault:cfg:unknown",
            workspaceId: workspace,
          }),
        ),
        Story.when(
          new ConfigureAdAccountWrites({
            adAccountId: unknownAccountId,
            currency: "USD",
            dailyBudgetCapCents: 500,
            enableWrites: false,
            monthlySpendCeilingCents: 1_000,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          unknownAccountRef,
          new AdAccountWritesConfigured({
            adAccountId: unknownAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 500,
              monthlySpendCeilingCents: 1_000,
            },
            status: "connectedReadOnly",
            workspaceId: workspace,
          }),
        ),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.accounts[jpyAccountId]?.ceiling.currency).toBe("JPY");
          expect(view.accounts[unknownAccountId]?.ceiling.currency).toBe("USD");
          expect(view.accounts[unknownAccountId]?.currency).toBeUndefined();
        }),
      );
    },
  );

  it.live(
    "MarkAdChangeFailed ignores non-approved proposals and MarkAdChangeRollbackFailed enforces existence and workspace ownership",
    () => {
      const workspace = WorkspaceId.make("ws_ads_rb_guards");
      const otherWs = WorkspaceId.make("ws_ads_rb_other");
      const owner = UserId.make("usr_ads_rb_guards");
      const adAccountId = AdAccountId.make("ad_rb_guards");
      const proposalId = AdChangeProposalId.make("acp_rb_guards");
      const missingProposalId = AdChangeProposalId.make("acp_rb_missing");
      const accountRef = AdAccount.ref(adAccountId);
      const proposalRef = AdChangeProposal.ref(proposalId);

      return adsStory(
        Story.given(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Guard Ads",
            externalAccountId: "act_rb_guards",
            network: "meta",
            vaultRef: "vault:rb:guards",
            workspaceId: workspace,
          }),
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 20_000,
              monthlySpendCeilingCents: 200_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        Story.given(
          proposalRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "5000",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedByKind: "member",
            proposedByUserId: owner,
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            rationale: "Guard test",
            targetRef: "campaign:cmp_guard",
            workspaceId: workspace,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 20_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            targetRef: "campaign:cmp_guard",
            workspaceId: workspace,
          }),
          new AdChangeVerified({
            liveVerifiedValue: "6000",
            previousValueSnapshot: "5000",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        Story.provide(CurrentActor, system("ads-worker")),
        // Missing proposal -> ProposalNotFound
        Story.when(
          new MarkAdChangeRollbackFailed({
            errorMessage: "upstream 503",
            proposalId: missingProposalId,
            workspaceId: workspace,
          }),
        ),
        Story.rejected(new ProposalNotFound()),
        // Wrong workspace -> ProposalNotFound
        Story.when(
          new MarkAdChangeRollbackFailed({
            errorMessage: "wrong workspace",
            proposalId,
            workspaceId: otherWs,
          }),
        ),
        Story.rejected(new ProposalNotFound()),
        // MarkAdChangeFailed on already-verified proposal is a no-op
        Story.when(
          new MarkAdChangeFailed({
            errorMessage: "late failure",
            proposalId,
            workspaceId: workspace,
          }),
        ),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[proposalId]?.status).toBe("verified");
        }),
      );
    },
  );

  it.live(
    "replays pre-#1114 AdChangeRollbackRequested (without twoPhase) as rolledBack while twoPhase: true evolves to executing",
    () => {
      const workspace = WorkspaceId.make("ws_rb_legacy_replay");
      const owner = UserId.make("usr_rb_legacy_owner");
      const adAccountId = AdAccountId.make("adacct_rb_legacy");
      const legacyProposalId = AdChangeProposalId.make("prop_rb_legacy");
      const twoPhaseProposalId = AdChangeProposalId.make("prop_rb_two_phase");
      const accountRef = AdAccount.ref(adAccountId);
      const legacyRef = AdChangeProposal.ref(legacyProposalId);
      const twoPhaseRef = AdChangeProposal.ref(twoPhaseProposalId);

      return adsStory(
        Story.given(
          accountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Replay Meta",
            externalAccountId: "act_rb_replay",
            network: "meta",
            vaultRef: "vault:rb:replay",
            workspaceId: workspace,
          }),
          new AdAccountWritesConfigured({
            adAccountId,
            ceiling: {
              currency: "USD",
              dailyBudgetCapCents: 20_000,
              monthlySpendCeilingCents: 200_000,
            },
            status: "writesApproved",
            workspaceId: workspace,
          }),
        ),
        // 1. Legacy pre-#1114 stream: ends at AdChangeRollbackRequested WITHOUT `twoPhase`
        Story.given(
          legacyRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "5000",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: legacyProposalId,
            proposedByKind: "member",
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            rationale: "Legacy rollback replay",
            targetRef: "campaign:cmp_legacy",
            workspaceId: workspace,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 20_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId: legacyProposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            targetRef: "campaign:cmp_legacy",
            workspaceId: workspace,
          }),
          new AdChangeVerified({
            liveVerifiedValue: "6000",
            previousValueSnapshot: "5000",
            proposalId: legacyProposalId,
            workspaceId: workspace,
          }),
          new AdChangeRollbackRequested({
            adAccountId,
            expectedTargetDailyBudgetCents: 6000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            previousValueSnapshot: "5000",
            proposalId: legacyProposalId,
            requestedBy: owner,
            targetRef: "campaign:cmp_legacy",
            workspaceId: workspace,
          }),
        ),
        // 2. New two-phase stream: AdChangeRollbackRequested WITH `twoPhase: true`
        Story.given(
          twoPhaseRef,
          new AdChangeProposed({
            adAccountId,
            campaignId: null,
            currentValue: "5000",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "meta",
            proposalId: twoPhaseProposalId,
            proposedByKind: "member",
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            rationale: "Two-phase rollback replay",
            targetRef: "campaign:cmp_two_phase",
            workspaceId: workspace,
          }),
          new AdChangeApproved({
            adAccountId,
            approvedBy: owner,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 20_000,
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            proposalId: twoPhaseProposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "6000",
            targetRef: "campaign:cmp_two_phase",
            workspaceId: workspace,
          }),
          new AdChangeVerified({
            liveVerifiedValue: "6000",
            previousValueSnapshot: "5000",
            proposalId: twoPhaseProposalId,
            workspaceId: workspace,
          }),
          new AdChangeRollbackRequested({
            adAccountId,
            expectedTargetDailyBudgetCents: 6000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
            previousTargetDailyBudgetCents: 0,
            previousValueSnapshot: "5000",
            proposalId: twoPhaseProposalId,
            requestedBy: owner,
            targetRef: "campaign:cmp_two_phase",
            twoPhase: true,
            workspaceId: workspace,
          }),
        ),
        Story.provide(CurrentActor, humanMember(workspace, owner, "owner")),
        // WorkspaceAds view reflects legacy -> rolledBack and twoPhase -> executing
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[legacyProposalId]?.status).toBe("rolledBack");
          expect(view.proposals[twoPhaseProposalId]?.status).toBe("executing");
        }),
        // Aggregate state for legacy proposal is rolledBack: MarkAdChangeRollbackFailed is a no-op
        // (would revert to verified if aggregate had erroneously evolved to executing!)
        Story.provide(CurrentActor, system("ads-worker")),
        Story.when(
          new MarkAdChangeRollbackFailed({
            errorMessage: "should be ignored on already-rolledBack legacy stream",
            proposalId: legacyProposalId,
            workspaceId: workspace,
          }),
        ),
        Story.provide(CurrentActor, humanMember(workspace, owner, "owner")),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[legacyProposalId]?.status).toBe("rolledBack");
        }),
        // Aggregate state for twoPhase proposal is executing (rollbackInFlight: true):
        // MarkAdChangeRolledBack completes the transition to rolledBack
        Story.provide(CurrentActor, system("ads-worker")),
        Story.when(
          new MarkAdChangeRolledBack({
            proposalId: twoPhaseProposalId,
            workspaceId: workspace,
          }),
        ),
        Story.then(
          twoPhaseRef,
          new AdChangeRolledBack({
            adAccountId,
            network: "meta",
            proposalId: twoPhaseProposalId,
            workspaceId: workspace,
          }),
        ),
        ...expectAdWebhooks(twoPhaseProposalId, 2, workspace),
        Story.provide(CurrentActor, humanMember(workspace, owner, "owner")),
        Story.view(WorkspaceAds, workspace, (view) => {
          expect(view.proposals[twoPhaseProposalId]?.status).toBe("rolledBack");
        }),
      );
    },
  );

  it.effect(
    "purges a paid campaign snapshot via PurgeAdCampaignSnapshot and allows re-recording the same campaign afterward",
    () => {
      const adAccountId = AdAccountId.make("ad_tt_purge_1");
      const keepAccountId = AdAccountId.make("ad_meta_keep_1");
      const campaignId = AdCampaignId.make("camp_purge_1");
      const keepCampaignId = AdCampaignId.make("camp_keep_1");
      const firstSyncedAt = DateTime.makeUnsafe("2026-12-10T10:00:00Z");
      const secondSyncedAt = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

      const firstRow = {
        adAccountId,
        attributionWindow: "7d_click" as const,
        campaignId,
        clicks: 120,
        conversionAction: "purchase",
        conversions: 8,
        currency: "USD" as const,
        impressions: 9000,
        linkedPostId: null,
        network: "tiktok" as const,
        spendCents: 14_500,
      };
      const keepRow = {
        adAccountId: keepAccountId,
        attributionWindow: "1d_view_7d_click" as const,
        campaignId: keepCampaignId,
        clicks: 50,
        conversionAction: "purchase",
        conversions: 3,
        currency: "USD" as const,
        impressions: 4000,
        linkedPostId: null,
        network: "meta" as const,
        spendCents: 5000,
      };
      const rerecordedRow = {
        ...firstRow,
        clicks: 42,
        conversions: 2,
        impressions: 2100,
        spendCents: 3200,
      };

      const targetRef = AdCampaignSnapshot.ref(
        adCampaignSnapshotKey(wsId, { adAccountId, campaignId }),
      );
      const keepRef = AdCampaignSnapshot.ref(
        adCampaignSnapshotKey(wsId, { adAccountId: keepAccountId, campaignId: keepCampaignId }),
      );

      return analyticsStory(
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: firstRow,
            syncedAt: firstSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          targetRef,
          new PaidCampaignSnapshotRecorded({
            row: firstRow,
            syncedAt: firstSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: keepRow,
            syncedAt: firstSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          keepRef,
          new PaidCampaignSnapshotRecorded({
            row: keepRow,
            syncedAt: firstSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          expect(
            view.paidCampaigns[workspacePaidCampaignKey(adAccountId, campaignId)]?.spendCents,
          ).toBe(14_500);
          expect(
            view.paidCampaigns[workspacePaidCampaignKey(keepAccountId, keepCampaignId)]?.spendCents,
          ).toBe(5000);
        }),
        // Purge the disconnected campaign snapshot -> removes its row from WorkspaceAnalytics while sibling stays
        Story.rewrite(targetRef, new PurgeAdCampaignSnapshot()),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          expect(
            view.paidCampaigns[workspacePaidCampaignKey(adAccountId, campaignId)],
          ).toBeUndefined();
          expect(
            view.paidCampaigns[workspacePaidCampaignKey(keepAccountId, keepCampaignId)]?.spendCents,
          ).toBe(5000);
        }),
        // Re-record the SAME campaign after purge without seq-1 collision
        Story.provide(CurrentActor, system("analytics-sync")),
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: rerecordedRow,
            syncedAt: secondSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          targetRef,
          new PaidCampaignSnapshotRecorded({
            row: rerecordedRow,
            syncedAt: secondSyncedAt,
            workspaceId: wsId,
          }),
        ),
        // The same results with another campaign status are news. The same row again is not.
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: { ...rerecordedRow, campaignName: "Spring sale", campaignStatus: "paused" },
            syncedAt: secondSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          targetRef,
          new PaidCampaignSnapshotRecorded({
            row: { ...rerecordedRow, campaignName: "Spring sale", campaignStatus: "paused" },
            syncedAt: secondSyncedAt,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordPaidCampaignSnapshot({
            row: { ...rerecordedRow, campaignName: "Spring sale", campaignStatus: "paused" },
            syncedAt: DateTime.makeUnsafe("2026-12-21T12:00:00Z"),
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          const rerecorded = view.paidCampaigns[workspacePaidCampaignKey(adAccountId, campaignId)];
          expect(rerecorded?.spendCents).toBe(3200);
          expect(rerecorded?.campaignStatus).toBe("paused");
          expect(rerecorded?.clicks).toBe(42);
          expect(
            view.paidCampaigns[workspacePaidCampaignKey(keepAccountId, keepCampaignId)]?.spendCents,
          ).toBe(5000);
        }),
      );
    },
  );

  it.effect(
    "scrubs disconnected ad account spend, displayName, and externalAccountId via ScrubDisconnectedAdAccount while keeping Change Sheets intact",
    () => {
      const adAccountId = AdAccountId.make("ad_scrub_story_1");
      const campaignId = AdCampaignId.make("camp_scrub_1");
      const proposalId = AdChangeProposalId.make("prop_scrub_1");
      const adAccountRef = AdAccount.ref(adAccountId);
      const proposalRef = AdChangeProposal.ref(proposalId);

      return adsStory(
        Story.clock("2026-12-22T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "7d_click",
            defaultConversionAction: "Northstar lead",
            displayName: "Northstar Secret TikTok Account",
            externalAccountId: "tt_adv_99887766",
            loginCustomerId: "mcc_1",
            network: "tiktok",
            vaultRef: "vault:tiktok:ads:1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountConnected({
            adAccountId,
            currency: "USD",
            defaultAttributionWindow: "7d_click",
            defaultConversionAction: "Northstar lead",
            displayName: "Northstar Secret TikTok Account",
            externalAccountId: "tt_adv_99887766",
            loginCustomerId: "mcc_1",
            network: "tiktok",
            vaultRef: "vault:tiktok:ads:1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
        Story.provide(CurrentActor, system("metrics-sync")),
        Story.when(
          new SyncAdAccountMonthSpend({
            adAccountId,
            currency: "USD",
            currentMonthSpendCents: 87_650,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          adAccountRef,
          new AdAccountMonthSpendSynced({
            adAccountId,
            currency: "USD",
            currentMonthSpendCents: 87_650,
            workspaceId: wsId,
          }),
        ),
        // Propose a Change Sheet so we prove it stays valid after scrubbing the disconnected account
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ProposeAdChange({
            adAccountId,
            campaignId,
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "tiktok",
            proposalId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "$60.00/day",
            rationale: "Keep Change Sheet history after disconnect",
            targetRef: "camp_scrub_1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          proposalRef,
          new AdChangeProposed({
            adAccountId,
            campaignId,
            currentValue: "$50.00/day",
            estimatedDailySpendDeltaCents: 1000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            linkedPostId: null,
            network: "tiktok",
            proposalId,
            proposedByKind: "member",
            proposedByUserId: ownerId,
            proposedDailyBudgetCents: 6000,
            proposedValue: "$60.00/day",
            rationale: "Keep Change Sheet history after disconnect",
            targetRef: "camp_scrub_1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId }),
        ...expectBudgetRead(proposalId, "camp_scrub_1", 6000, wsId, "Northstar spring sale"),
        ...expectAdWebhooks(proposalId, 1),
        // Disconnect the ad account
        Story.when(new DisconnectAdAccount({ adAccountId, workspaceId: wsId })),
        Story.then(adAccountRef, new AdAccountDisconnected({ adAccountId, workspaceId: wsId })),
        // Before scrub: spend and displayName are still present in WorkspaceAds
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.accounts[adAccountId]?.status).toBe("disconnected");
          expect(view.accounts[adAccountId]?.currentMonthSpendCents).toBe(87_650);
          expect(view.accounts[adAccountId]).toMatchObject({
            defaultAttributionWindow: "7d_click",
            defaultConversionAction: "Northstar lead",
            displayName: "Northstar Secret TikTok Account",
            externalAccountId: "tt_adv_99887766",
            loginCustomerId: "mcc_1",
          });
          expect(view.proposals[proposalId]?.targetName).toBe("Northstar spring sale");
        }),
        // ScrubDisconnectedAdAccount removes month spend and replaces displayName & externalAccountId
        Story.rewrite(adAccountRef, new ScrubDisconnectedAdAccount()),
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.accounts[adAccountId]?.status).toBe("disconnected");
          expect(view.accounts[adAccountId]?.currentMonthSpendCents).toBe(0);
          expect(view.accounts[adAccountId]?.displayName).toBe("Disconnected ad account");
          expect(view.accounts[adAccountId]?.defaultConversionAction).toBeUndefined();
          expect(view.accounts[adAccountId]?.loginCustomerId).toBeUndefined();
          // Change Sheet stays intact and still points to the ad account
          expect(view.proposals[proposalId]?.adAccountId).toBe(adAccountId);
          expect(view.proposals[proposalId]?.status).toBe("pendingApproval");
        }),
        // The list of the PostgreSQL runtime learns it from an event, and only from Peal itself
        Story.when(new RecordAdAccountCleanup({ adAccountId, workspaceId: wsId })),
        Story.rejected(
          new Forbidden({
            reason: "Only system workers may record that an ad account was cleaned up.",
          }),
        ),
        Story.provide(CurrentActor, system("domain-paid-retention")),
        Story.when(new RecordAdAccountCleanup({ adAccountId, workspaceId: wsId })),
        Story.then(
          adAccountRef,
          new AdAccountCleanedUp({
            adAccountId,
            committedDailyBudgetCents: 0,
            currency: "USD",
            workspaceId: wsId,
          }),
        ),
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.accounts[adAccountId]?.externalAccountId).toBeUndefined();
          expect(view.proposals[proposalId]?.targetName).toBeUndefined();
          expect(view.proposals[proposalId]?.targetRef).toBe("camp_scrub_1");
        }),
        // Second scrub is an idempotent no-op
        Story.rewrite(adAccountRef, new ScrubDisconnectedAdAccount()),
        Story.view(WorkspaceAds, wsId, (view) => {
          expect(view.accounts[adAccountId]?.displayName).toBe("Disconnected ad account");
          expect(view.accounts[adAccountId]?.currentMonthSpendCents).toBe(0);
        }),
      );
    },
  );

  it("ensures the two analytics views are the sole Peal consumers of PostMetricSnapshot and AdCampaignSnapshot", () => {
    const excludedAggregates = new Set<View.Source>([PostMetricSnapshot, AdCampaignSnapshot]);
    const isSourceList = (
      value: View.Source | readonly View.Source[],
    ): value is readonly View.Source[] => Array.isArray(value);
    const hasExcludedSource = (from: View.Source | readonly View.Source[]): boolean =>
      isSourceList(from)
        ? from.some((source) => excludedAggregates.has(source))
        : excludedAggregates.has(from);

    const consumers: string[] = [];

    for (const view of Peal.definitions.views) {
      if (hasExcludedSource(view.definition.from)) {
        consumers.push(`view:${view.viewName}`);
      }
    }

    for (const policy of Peal.definitions.policies) {
      if (hasExcludedSource(policy.definition.from)) {
        consumers.push(`policy:${policy.policyName}`);
      }
    }

    for (const projection of Peal.definitions.projections) {
      if (hasExcludedSource(projection.definition.from)) {
        consumers.push(`projection:${projection.projectionName}`);
      }
    }

    const pealModel: {
      readonly definitions: typeof Peal.definitions;
      readonly sagas?: readonly { readonly sagaName: string }[];
    } = Peal;
    expect(pealModel.sagas ?? []).toHaveLength(0);
    expect(Peal.definitions.streams).toHaveLength(0);
    // `BackupScope` leaves out both views together with the aggregates they read.
    expect(consumers).toEqual([
      `view:${WorkspaceAnalytics.viewName}`,
      `view:${WorkspaceOrganicAnalytics.viewName}`,
    ]);
  });
});
