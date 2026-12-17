import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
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
import {
  AdAccount,
  AdAccountCommittedSpendUpdated,
  AdAccountConnected,
  AdAccountMonthSpendSynced,
  AdAccountWritesConfigured,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  SyncAdAccountMonthSpend,
} from "../src/ads/AdAccount.aggregate.ts";
import {
  AdAccountNotApprovedForWrites,
  AdChangeApproved,
  AdChangeProposal,
  AdChangeProposed,
  AdChangeRollbackRequested,
  AdChangeVerified,
  AdSpendCeilingExceeded,
  ApproveAdChange,
  ProposeAdChange,
  RollbackAdChange,
} from "../src/ads/AdChangeProposal.aggregate.ts";
import { AdExecutor, Ads, AdsHandlers, WorkspaceAds } from "../src/ads/Ads.model.ts";
import {
  AdCampaignSnapshot,
  Analytics,
  AnalyticsHandlers,
  OrganicPostMetricsRecorded,
  PaidCampaignSnapshotRecorded,
  PostMetricKey,
  PostMetricSnapshot,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  WorkspaceAnalytics,
  adCampaignSnapshotKey,
} from "../src/analytics/Analytics.model.ts";
import { humanMember, mcpMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";

const adsStory = Story.make(Ads, {
  layer: AdsHandlers,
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
        monthlySpendCeilingCents: 200_000,
      };

      return adsStory(
        Story.clock("2026-12-22T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConnectAdAccount({
            adAccountId,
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
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Peal Meta Ads",
            externalAccountId: "act_123456",
            network: "meta",
            vaultRef: "vault:meta:ads:1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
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
            proposedByKind: "agent",
            proposedDailyBudgetCents: 7500,
            proposedValue: "$75.00/day",
            rationale: "7-day CPA dropped 32% below target.",
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId }),
        // Agent can NEVER self-approve spend!
        Story.when(
          new ApproveAdChange({
            adAccountId,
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
        Story.when(
          new ApproveAdChange({
            adAccountId,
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
            monthlySpendCeilingCents: 200_000,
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
            ceilingMonthlySpendCents: 200_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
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
          proposalRef,
          new AdChangeVerified({
            liveVerifiedValue: "$75.00/day",
            previousValueSnapshot: "$50.00/day",
            proposalId,
            workspaceId: wsId,
          }),
        ),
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
        Story.when(new RollbackAdChange({ proposalId, workspaceId: wsId })),
        Story.then(
          proposalRef,
          new AdChangeRollbackRequested({
            adAccountId,
            field: "dailyBudgetCents",
            network: "meta",
            previousValueSnapshot: "$50.00/day",
            proposalId,
            requestedBy: ownerId,
            targetRef: "campaign:camp_1",
            workspaceId: wsId,
          }),
        ),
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
        Story.view(
          WorkspaceAds,
          wsId,
          (view) => view.proposals[proposalId]?.status === "rolledBack",
        ),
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
          AdCampaignSnapshot.ref(adCampaignSnapshotKey(wsId, paidRow.adAccountId, campaignId)),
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
            adCampaignSnapshotKey(
              WorkspaceId.make("ws_other_tenant"),
              paidRow.adAccountId,
              campaignId,
            ),
          ),
          new PaidCampaignSnapshotRecorded({
            row: paidRow,
            syncedAt,
            workspaceId: WorkspaceId.make("ws_other_tenant"),
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceAnalytics, wsId, (view) => {
          const organic = view.organicPosts[nativeKey];
          const paid = view.paidCampaigns[campaignId];

          return (
            organic?.source === "native" &&
            organic.impressions === 4100 &&
            paid?.attributionWindow === "1d_view_7d_click" &&
            paid.spendCents === 15_000
          );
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
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Cap Guard Meta",
            externalAccountId: "act_999",
            network: "meta",
            vaultRef: "vault:meta:cap",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ adAccountId }),
        // Free-tier plan blocks enabling ad writes
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, {
            entitlements: {
              activeSocialAccountCount: 0,
              adsWriteApprovalEnabled: false,
              clientConnectLinksIncluded: false,
              maxSocialAccounts: 3,
            },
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
        Story.rejected(
          new Forbidden({
            reason: "Ad write approvals require the Pro plan or higher (or self-hosted mode).",
          }),
        ),
        // Pro plan allows configuring writes: $50/day cap, $1,500/month ceiling (20 server-computed days remaining)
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
        // Re-enable writes after reconnect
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
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp A",
            targetRef: "campaign:camp_a",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propA }),
        Story.when(new ApproveAdChange({ adAccountId, proposalId: propA, workspaceId: wsId })),
        Story.then(
          AdChangeProposal.ref(propA),
          new AdChangeApproved({
            adAccountId,
            approvedBy: ownerId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: 5000,
            ceilingMonthlySpendCents: 150_000,
            field: "dailyBudgetCents",
            kind: "updateBudget",
            network: "meta",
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
          AdChangeProposal.ref(propA),
          new AdChangeVerified({
            liveVerifiedValue: "$40.00/day",
            previousValueSnapshot: "$0/day",
            proposalId: propA,
            workspaceId: wsId,
          }),
        ),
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
            proposedDailyBudgetCents: 4000,
            proposedValue: "$40.00/day",
            rationale: "Scale camp B",
            targetRef: "campaign:camp_b",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propB }),
        Story.when(
          new ApproveAdChange({
            adAccountId,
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
            proposedDailyBudgetCents: 0,
            proposedValue: "ACTIVE",
            rationale: "Resume campaign",
            targetRef: "campaign:camp_paused",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ proposalId: propResumeZero }),
        Story.when(
          new ApproveAdChange({
            adAccountId,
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
          defaultAttributionWindow: "1d_view_7d_click",
          displayName: "Same Target Ads",
          externalAccountId: "act_same_1",
          network: "meta",
          vaultRef: "vault:same_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ adAccountId }),
      // 10 days left in month, $100/day cap, $900/mo ceiling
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
      // 1. Set camp_1 to $50/day ($500 projected <= $900)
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
          proposedDailyBudgetCents: 5000,
          proposedValue: "$50.00/day",
          rationale: "Set camp_1 to $50/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propInitial }),
      Story.when(
        new ApproveAdChange({
          adAccountId,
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
          ceilingMonthlySpendCents: 90_000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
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
        AdChangeProposal.ref(propInitial),
        new AdChangeVerified({
          liveVerifiedValue: "$50.00/day",
          previousValueSnapshot: "$25.00/day",
          proposalId: propInitial,
          workspaceId: wsId,
        }),
      ),
      // 2. Update SAME camp_1 to $60/day: replaces $50 -> $60 ($600 projected <= $900).
      // Previously double-counted ($50 + $60 = $110 -> $1100 > $900) and falsely rejected!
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
          proposedDailyBudgetCents: 6000,
          proposedValue: "$60.00/day",
          rationale: "Adjust same campaign to $60/day",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propRaise }),
      Story.when(
        new ApproveAdChange({
          adAccountId,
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
          ceilingMonthlySpendCents: 90_000,
          field: "dailyBudgetCents",
          kind: "updateBudget",
          network: "meta",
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
        AdChangeProposal.ref(propRaise),
        new AdChangeVerified({
          liveVerifiedValue: "$60.00/day",
          previousValueSnapshot: "$50.00/day",
          proposalId: propRaise,
          workspaceId: wsId,
        }),
      ),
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
          proposedDailyBudgetCents: 0,
          proposedValue: "PAUSED",
          rationale: "Stop runaway spend immediately",
          targetRef: "campaign:camp_1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ proposalId: propPause }),
      Story.when(
        new ApproveAdChange({
          adAccountId,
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
          field: "status",
          kind: "pauseCampaign",
          network: "meta",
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
        AdChangeProposal.ref(propPause),
        new AdChangeVerified({
          liveVerifiedValue: "PAUSED",
          previousValueSnapshot: "ACTIVE",
          proposalId: propPause,
          workspaceId: wsId,
        }),
      ),
    );
  });
});
