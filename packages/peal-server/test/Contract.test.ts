import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AdNetworkSchema } from "peal-contract/ad-network";
import * as AdRules from "peal-contract/AdRulesGroup";
import * as Ads from "peal-contract/AdsGroup";
import * as AnalyticsExport from "peal-contract/AnalyticsGroup";
import * as AuditLogs from "peal-contract/AuditLogsGroup";
import * as Automations from "peal-contract/AutomationsGroup";
import * as Comments from "peal-contract/CommentsGroup";
import { retentionPeriods } from "peal-contract/data-processing";
import * as Messages from "peal-contract/MessagesGroup";
import * as Posts from "peal-contract/PostsGroup";
import * as Sequences from "peal-contract/SequencesGroup";
import * as ShortLinks from "peal-contract/ShortLinksGroup";
import * as Validate from "peal-contract/ValidateGroup";
import { WebhookEventSchema } from "peal-contract/WebhookEvents";
import * as Webhooks from "peal-contract/WebhooksGroup";
import * as Workflows from "peal-contract/WorkflowsGroup";
import { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { FailureReason } from "peal-domain-ads/Boost/BoostState";
import { maxRunDays, maxStartAheadDays, Violation } from "peal-domain-ads/Boost/Plan";
import { maxAge, maxCountries, minAge, SpecialAdCategory } from "peal-domain-ads/Boost/Targeting";
import { Standing } from "peal-domain-ads/Ceiling/CeilingState";
import { Mode } from "peal-domain-ads/Mode";
import { maxAmount } from "peal-domain-ads/Money";
import { Network } from "peal-domain-ads/Network";
import { maxCampaigns } from "peal-domain-ads/Reads/CampaignInsights.query";
import { ObjectStatus } from "peal-domain-ads/Reads/Insights";
import { maxBoosts } from "peal-domain-ads/Reads/PostInsights.query";
import { maxRangeDays as maxAdsInsightsRangeDays } from "peal-domain-ads/Reads/Totals";
import { PostSource } from "peal-domain-analytics/Metrics";
import { UntrackReason } from "peal-domain-analytics/Post/UntrackPost.command";
import * as AnalyticsRange from "peal-domain-analytics/Range";
import * as AnalyticsRetention from "peal-domain-analytics/Retention";
import { defaultDeltaPageSize, maxDeltaPageSize } from "peal-domain-analytics/Snapshots";
import * as AnalyticsBestTimes from "peal-domain-analytics/SocialAccount/BestTimes";
import { minimumCorrelationWeeks } from "peal-domain-analytics/Workspace/PostingFrequency.query";
import { EntryActor, Surface } from "peal-domain-audit-logs/Entry";
import * as AuditLogList from "peal-domain-audit-logs/List.query";
import { retentionDays } from "peal-domain-audit-logs/Retention";
import * as AutomationsPage from "peal-domain-automations/Page";
import { maxReplyLength } from "peal-domain-inbox/Comment/Reply";
import { maxMessageLength } from "peal-domain-inbox/Conversation/Message";
import { maxButtons, maxCards, maxQuickReplies } from "peal-domain-inbox/Conversation/RichPayload";
import * as InboxPage from "peal-domain-inbox/Page";
import * as LegalRetention from "peal-domain-legal/Retention";
import { maxImportLength } from "peal-domain-publishing/Import/ImportPosts.command";
import { maxFilterIds } from "peal-domain-publishing/Post/List.query";
import { TextUnitSchema } from "peal-domain-publishing/Rules/PostText";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as ClickRange from "peal-domain-short-links/Clicks/ClickRange";
import * as ShortLinkList from "peal-domain-short-links/Clicks/List.query";
import { maxHeaderNameLength, maxHeaderValueLength } from "peal-domain-webhooks/Endpoint/Headers";
import { DisabledReason } from "peal-domain-webhooks/Endpoint/Listing";
import { maxUrlLength } from "peal-domain-webhooks/Endpoint/Url";
import { bodyOf } from "peal-domain-webhooks/Event/Body";
import { type Payload, SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { sampleOf } from "peal-domain-webhooks/Event/Samples";
import * as WebhookLimits from "peal-domain-webhooks/Limits";
import {
  defaultExternalSyncMaxPosts,
  externalSyncLimitPerMinute,
  maxAccountsPerManualSync,
  maxExternalSyncMaxPosts,
} from "../src/Analytics/ExternalSync.ts";
import { liveInsightRequestsPerMinute } from "../src/Analytics/LiveInsights.ts";

// peal-contract depends on no model, so what it promises repeats what
// the models do. Each value here is declared in both: this file is where the
// two must agree, and the list of what the public API repeats of the domain.
describe("the contract keeps the models' promises", () => {
  it("the short links' limits", () => {
    expect({
      defaultShortLinkPageSize: ShortLinks.defaultShortLinkPageSize,
      maxShortLinkPageSize: ShortLinks.maxShortLinkPageSize,
      defaultClickRangeDays: ShortLinks.defaultClickRangeDays,
      maxClickRangeDays: ShortLinks.maxClickRangeDays,
    }).toStrictEqual({
      defaultShortLinkPageSize: ShortLinkList.defaultPageSize,
      maxShortLinkPageSize: ShortLinkList.maxPageSize,
      defaultClickRangeDays: ClickRange.defaultClickRangeDays,
      maxClickRangeDays: ClickRange.maxClickRangeDays,
    });
  });

  it("the analytics' ranges, best-times bounds, untrack reasons, and tag filter limit", () => {
    expect(AnalyticsExport.maxExportRangeDays).toBe(AnalyticsRange.maxRangeDays);
    expect(AnalyticsExport.maxAnalyticsRangeDays).toBe(AnalyticsRange.maxRangeDays);
    expect(AnalyticsExport.bestTimePeriods).toStrictEqual(AnalyticsBestTimes.Period.literals);
    expect(AnalyticsExport.bestTimeMinimumPosts).toBe(AnalyticsBestTimes.minimumPosts);
    expect(AnalyticsExport.bestTimeMinimumPostsPerHour).toBe(
      AnalyticsBestTimes.minimumPostsPerHour,
    );
    expect(AnalyticsExport.AnalyticsWeekdaySchema.literals).toStrictEqual(
      AnalyticsBestTimes.Weekday.literals,
    );
    expect(AnalyticsExport.AnalyticsUntrackReasonSchema.literals).toStrictEqual(
      UntrackReason.literals,
    );
    expect(AnalyticsExport.AnalyticsPostSourceSchema.literals).toStrictEqual(PostSource.literals);
    expect(AnalyticsExport.maxAnalyticsTagFilter).toBe(maxFilterIds);
    expect(AnalyticsExport.externalSyncLimitPerMinute).toBe(externalSyncLimitPerMinute);
    expect(AnalyticsExport.defaultExternalSyncMaxPosts).toBe(defaultExternalSyncMaxPosts);
    expect(AnalyticsExport.maxExternalSyncMaxPosts).toBe(maxExternalSyncMaxPosts);
    expect(AnalyticsExport.maxAccountsPerManualSync).toBe(maxAccountsPerManualSync);
    expect(AnalyticsExport.defaultAnalyticsDeltaPageSize).toBe(defaultDeltaPageSize);
    expect(AnalyticsExport.maxAnalyticsDeltaPageSize).toBe(maxDeltaPageSize);
    expect(AnalyticsExport.postingFrequencyMinimumCorrelationWeeks).toBe(minimumCorrelationWeeks);
    expect(AnalyticsExport.liveInsightRequestsPerMinute).toBe(liveInsightRequestsPerMinute);
  });

  it("the audit logs' limits and retention", () => {
    expect({
      defaultAuditLogPageSize: AuditLogs.defaultAuditLogPageSize,
      maxAuditLogPageSize: AuditLogs.maxAuditLogPageSize,
      auditLogRetentionDays: AuditLogs.auditLogRetentionDays,
      maxActorFilterLength: AuditLogs.maxActorFilterLength,
      maxActionFilterLength: AuditLogs.maxActionFilterLength,
    }).toStrictEqual({
      defaultAuditLogPageSize: AuditLogList.defaultPageSize,
      maxAuditLogPageSize: AuditLogList.maxPageSize,
      auditLogRetentionDays: retentionDays,
      maxActorFilterLength: AuditLogList.maxActorFilterLength,
      maxActionFilterLength: AuditLogList.maxActionFilterLength,
    });
  });

  it("the legal model's retention periods are the registry's", () => {
    const { registryEntry, retention } = LegalRetention;
    expect({
      [registryEntry.identity]: retention.identity,
      [registryEntry.account]: retention.account,
      [registryEntry.connections]: retention.connections,
      [registryEntry.requests]: retention.requests,
    }).toStrictEqual({
      legalIdentity: retentionPeriods.legalIdentity,
      legalAccount: retentionPeriods.legalAccount,
      legalConnections: retentionPeriods.legalConnections,
      legalDisclosures: retentionPeriods.legalDisclosures,
    });
  });

  it("the analytics model's retention is the registry's", () => {
    expect({
      analytics: AnalyticsRetention.keptForDays,
      analyticsLinkedIn: AnalyticsRetention.capDays.linkedin,
      analyticsPinterest: AnalyticsRetention.capDays.pinterest,
      analyticsGoogleBusiness: AnalyticsRetention.capDays.googleBusiness,
    }).toStrictEqual({
      analytics: retentionPeriods.analytics.days,
      analyticsLinkedIn: retentionPeriods.analyticsLinkedIn.days,
      analyticsPinterest: retentionPeriods.analyticsPinterest.days,
      analyticsGoogleBusiness: retentionPeriods.analyticsGoogleBusiness.days,
    });
  });

  it("an audit log's surfaces", () => {
    expect(AuditLogs.AuditLogSurfaceSchema.literals).toStrictEqual(Surface.literals);
  });

  it("an audit log's actors: each the model records is one the contract answers", () => {
    const actors: ReadonlyArray<EntryActor> = [
      { type: "user", id: UserId.make("user-synthetic-1") },
      { type: "apiKey", id: "key-synthetic-1" },
    ];
    for (const actor of actors) {
      const encoded = Schema.encodeSync(EntryActor)(actor);
      expect(Schema.decodeSync(AuditLogs.AuditLogActorSchema)(encoded)).toStrictEqual(encoded);
    }
  });

  it("writes each event's body as the document describes it", () => {
    const at = DateTime.makeUnsafe("2026-11-30T09:00:00Z");
    const read = Schema.decodeUnknownSync(Schema.toCodecJson(WebhookEventSchema));
    const payloads: ReadonlyArray<Payload> = [
      ...SubscribableType.literals.map((type) => sampleOf(type, at)),
      { type: "webhook.test", data: { endpointId: "ep-synthetic" } },
    ];
    for (const payload of payloads) {
      const body = Effect.runSync(
        bodyOf({
          eventId: EventId.make(`Post/post-synthetic:${payload.type}`),
          workspaceId: WorkspaceId.make("ws-synthetic"),
          occurredAt: at,
          payload,
          sample: payload.type !== "webhook.test",
        }),
      );
      expect(read(JSON.parse(body), { onExcessProperty: "error" }).type).toBe(payload.type);
    }
  });

  it("the validation text units and import limits match publishing's rules", () => {
    expect(Validate.TextUnitSchema.literals).toStrictEqual(TextUnitSchema.literals);
    expect(Posts.maxImportLength).toBe(maxImportLength);
  });

  it("the webhooks' event types, limits and reasons", () => {
    expect(Webhooks.webhookEventTypes.map(({ type }) => type)).toStrictEqual(
      SubscribableType.literals,
    );
    expect(Webhooks.WebhookDisabledReasonSchema.literals).toStrictEqual(DisabledReason.literals);
    expect({
      maxWebhooks: Webhooks.maxWebhooks,
      maxWebhookSocialAccounts: Webhooks.maxWebhookSocialAccounts,
      maxWebhookDescriptionLength: Webhooks.maxWebhookDescriptionLength,
      maxWebhookHeaders: Webhooks.maxWebhookHeaders,
      maxWebhookHeaderNameLength: Webhooks.maxWebhookHeaderNameLength,
      maxWebhookHeaderValueLength: Webhooks.maxWebhookHeaderValueLength,
      maxWebhookUrlLength: Webhooks.maxWebhookUrlLength,
      webhookTestsPerHour: Webhooks.webhookTestsPerHour,
    }).toStrictEqual({
      maxWebhooks: WebhookLimits.maxEndpoints,
      maxWebhookSocialAccounts: WebhookLimits.maxSocialAccountFilter,
      maxWebhookDescriptionLength: WebhookLimits.maxDescriptionLength,
      maxWebhookHeaders: WebhookLimits.maxHeaders,
      maxWebhookHeaderNameLength: maxHeaderNameLength,
      maxWebhookHeaderValueLength: maxHeaderValueLength,
      maxWebhookUrlLength: maxUrlLength,
      webhookTestsPerHour: WebhookLimits.manualSendsPerHour,
    });
  });

  it("the ads' networks, statuses, standings, boost rules and money limits", () => {
    expect(AdNetworkSchema.literals).toStrictEqual(Network.literals);
    expect(Ads.AdNetworkModeSchema.literals).toStrictEqual(Mode.literals);
    expect(Ads.AdAccountStatusSchema.literals).toStrictEqual(AccountStatus.literals);
    expect(Ads.AdCommitmentStandingSchema.literals).toStrictEqual(Standing.literals);
    expect(Ads.BoostFailureReasonSchema.literals).toStrictEqual(FailureReason.literals);
    expect(Ads.BoostViolationSchema.literals).toStrictEqual(Violation.literals);
    expect(Ads.SpecialAdCategorySchema.literals).toStrictEqual(SpecialAdCategory.literals);
    expect(Ads.AdCampaignStatusSchema.literals).toStrictEqual(ObjectStatus.literals);
    expect({
      maxAdMoneyAmount: Ads.maxAdMoneyAmount,
      maxBoostCountries: Ads.maxBoostCountries,
      minBoostAge: Ads.minBoostAge,
      maxBoostAge: Ads.maxBoostAge,
      maxBoostRunDays: Ads.maxBoostRunDays,
      maxBoostStartAheadDays: Ads.maxBoostStartAheadDays,
      maxInsightsRangeDays: Ads.maxInsightsRangeDays,
      maxCampaignInsights: Ads.maxCampaignInsights,
      maxPostInsightsBoosts: Ads.maxPostInsightsBoosts,
    }).toStrictEqual({
      maxAdMoneyAmount: maxAmount,
      maxBoostCountries: maxCountries,
      minBoostAge: minAge,
      maxBoostAge: maxAge,
      maxBoostRunDays: maxRunDays,
      maxBoostStartAheadDays: maxStartAheadDays,
      maxInsightsRangeDays: maxAdsInsightsRangeDays,
      maxCampaignInsights: maxCampaigns,
      maxPostInsightsBoosts: maxBoosts,
    });
  });

  it("the comments' limits", () => {
    expect({
      defaultCommentPageSize: Comments.defaultCommentPageSize,
      maxCommentPageSize: Comments.maxCommentPageSize,
      maxCommentReplyLength: Comments.maxCommentReplyLength,
    }).toStrictEqual({
      defaultCommentPageSize: InboxPage.defaultPageSize,
      maxCommentPageSize: InboxPage.maxPageSize,
      maxCommentReplyLength: maxReplyLength,
    });
  });

  it("the messages' limits", () => {
    expect({
      defaultConversationPageSize: Messages.defaultConversationPageSize,
      maxConversationPageSize: Messages.maxConversationPageSize,
      maxMessageLength: Messages.maxMessageLength,
      maxMessageButtons: Messages.maxMessageButtons,
      maxMessageQuickReplies: Messages.maxMessageQuickReplies,
      maxMessageCards: Messages.maxMessageCards,
    }).toStrictEqual({
      defaultConversationPageSize: InboxPage.defaultPageSize,
      maxConversationPageSize: InboxPage.maxPageSize,
      maxMessageLength,
      maxMessageButtons: maxButtons,
      maxMessageQuickReplies: maxQuickReplies,
      maxMessageCards: maxCards,
    });
  });

  it("the automations' page limits", () => {
    expect({
      defaultAutomationsPageSize: Automations.defaultAutomationsPageSize,
      maxAutomationsPageSize: Automations.maxAutomationsPageSize,
      defaultSequencesPageSize: Sequences.defaultSequencesPageSize,
      maxSequencesPageSize: Sequences.maxSequencesPageSize,
      defaultWorkflowsPageSize: Workflows.defaultWorkflowsPageSize,
      maxWorkflowsPageSize: Workflows.maxWorkflowsPageSize,
      defaultAdRulesPageSize: AdRules.defaultAdRulesPageSize,
      maxAdRulesPageSize: AdRules.maxAdRulesPageSize,
    }).toStrictEqual({
      defaultAutomationsPageSize: AutomationsPage.defaultPageSize,
      maxAutomationsPageSize: AutomationsPage.maxPageSize,
      defaultSequencesPageSize: AutomationsPage.defaultPageSize,
      maxSequencesPageSize: AutomationsPage.maxPageSize,
      defaultWorkflowsPageSize: AutomationsPage.defaultPageSize,
      maxWorkflowsPageSize: AutomationsPage.maxPageSize,
      defaultAdRulesPageSize: AutomationsPage.defaultPageSize,
      maxAdRulesPageSize: AutomationsPage.maxPageSize,
    });
  });
});
