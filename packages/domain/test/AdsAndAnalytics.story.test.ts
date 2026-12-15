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
  AdAccountConnected,
  AdAccountWritesConfigured,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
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
} from "../src/analytics/Analytics.model.ts";
import { humanMember, mcpMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { HumanSessionRequired } from "../src/shared/Rejections.ts";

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
            accountStatus: "writesApproved",
            ceiling: approvedCeiling,
            currentMonthSpendCents: 20_000,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new HumanSessionRequired({ action: "approve an ad change proposal" })),
        // Human owner cannot approve while account is read-only or above spend cap
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ApproveAdChange({
            accountStatus: "connectedReadOnly",
            ceiling: approvedCeiling,
            currentMonthSpendCents: 20_000,
            proposalId,
            remainingDaysInMonth: 10,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new AdAccountNotApprovedForWrites()),
        Story.when(
          new ApproveAdChange({
            accountStatus: "writesApproved",
            ceiling: tightCeiling,
            currentMonthSpendCents: 20_000,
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
        // Owner enables writes with ceiling, approves proposal -> live verified -> 1-click rollback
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
            accountStatus: "writesApproved",
            ceiling: approvedCeiling,
            currentMonthSpendCents: 20_000,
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
            proposedValue: "$75.00/day",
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
        Story.view(WorkspaceAds, wsId, (view) => view.proposals[proposalId]?.status === "verified"),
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
          AdCampaignSnapshot.ref(campaignId),
          new PaidCampaignSnapshotRecorded({
            row: paidRow,
            syncedAt,
            workspaceId: wsId,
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
});
