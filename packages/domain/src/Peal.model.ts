import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { AccessHandlers } from "./access/Access.model.ts";
import { ApiKey } from "./access/ApiKey.aggregate.ts";
import { ErasureCleanup } from "./access/ErasureCleanup.policy.ts";
import { OAuthClient } from "./access/OAuthClient.aggregate.ts";
import { Workspace } from "./access/Workspace.aggregate.ts";
import { WorkspaceKeys } from "./access/WorkspaceKeys.view.ts";
import { WorkspaceMembers } from "./access/WorkspaceMembers.view.ts";
import { AccountsHandlers } from "./accounts/Accounts.model.ts";
import { AccountWebhooks } from "./accounts/AccountWebhooks.policy.ts";
import { ConnectLink } from "./accounts/ConnectLink.aggregate.ts";
import {
  ScrubDisconnectedSocialAccount,
  SocialAccount,
} from "./accounts/SocialAccount.aggregate.ts";
import { TokenExpiryAlerting } from "./accounts/TokenExpiryAlerting.policy.ts";
import { WorkspaceConnections } from "./accounts/WorkspaceConnections.view.ts";
import { AdAccount, ScrubDisconnectedAdAccount } from "./ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  ApproveAdChangeDecision,
  RollbackAdChangeDecision,
} from "./ads/AdChangeProposal.aggregate.ts";
import { AdChangeWebhooks } from "./ads/AdChangeWebhooks.policy.ts";
import { AdChangeExecution, AdsHandlers, WorkspaceAds } from "./ads/Ads.model.ts";
import {
  AdCampaignSnapshot,
  AnalyticsHandlers,
  CompactPostMetricSnapshot,
  PostMetricSnapshot,
  PruneExpiredOrganicPostMetrics,
  PurgeAdCampaignSnapshot,
  PurgePostMetricSnapshot,
  WorkspaceAnalytics,
  WorkspaceOrganicAnalytics,
} from "./analytics/Analytics.model.ts";
import { BillingHandlers } from "./billing/Billing.model.ts";
import { BillingAccount } from "./billing/BillingAccount.aggregate.ts";
import { BillingSync } from "./billing/BillingSync.policy.ts";
import { WorkspaceEntitlements } from "./billing/WorkspaceEntitlements.view.ts";
import { MediaAsset } from "./publishing/MediaAsset.aggregate.ts";
import { MediaWebhooks } from "./publishing/MediaWebhooks.policy.ts";
import { Post } from "./publishing/Post.aggregate.ts";
import {
  PublishingHandlers,
  PublishNotifications,
  WorkspacePosts,
} from "./publishing/Publishing.model.ts";
import {
  Queue,
  ScrubWebhookEndpointSecret,
  WebhookEndpoint,
} from "./publishing/QueueAndWebhooks.aggregate.ts";
import { WorkspaceQueueSlots } from "./publishing/WorkspaceQueueSlots.view.ts";
import { WorkspaceWebhooks } from "./publishing/WorkspaceWebhooks.view.ts";
import {
  RecordReviewDecisionDecision,
  ReviewBatch,
  ReviewsHandlers,
  WorkspaceReviews,
} from "./reviews/Reviews.model.ts";
import { ReviewWebhooks } from "./reviews/ReviewWebhooks.policy.ts";

/**
 * Unified Peal V2 domain model composing all 7 bounded contexts into one deployable
 * `@alchemy.run/domain` model for `toHttpApi`, `toCli`, `toMcp`, and `EffectUI`.
 *
 * Every view declares `events: []`. A view that emits stores a copy of its whole state for each
 * event it takes in, for good, and nothing here reads them.
 */
export class Peal extends Domain.Model("Peal", {
  aggregates: [
    Workspace,
    ApiKey,
    OAuthClient,
    SocialAccount,
    ConnectLink,
    BillingAccount,
    MediaAsset,
    Post,
    Queue,
    WebhookEndpoint,
    ReviewBatch,
    AdAccount,
    AdChangeProposal,
    PostMetricSnapshot,
    AdCampaignSnapshot,
  ],
  compactions: [CompactPostMetricSnapshot],
  decisions: [ApproveAdChangeDecision, RollbackAdChangeDecision, RecordReviewDecisionDecision],
  policies: [
    ErasureCleanup,
    TokenExpiryAlerting,
    AccountWebhooks,
    BillingSync,
    PublishNotifications,
    MediaWebhooks,
    ReviewWebhooks,
    AdChangeExecution,
    AdChangeWebhooks,
  ],
  rewrites: [
    PurgePostMetricSnapshot,
    PruneExpiredOrganicPostMetrics,
    PurgeAdCampaignSnapshot,
    ScrubDisconnectedAdAccount,
    ScrubDisconnectedSocialAccount,
    ScrubWebhookEndpointSecret,
  ],
  views: [
    WorkspaceMembers,
    WorkspaceKeys,
    WorkspaceConnections,
    WorkspaceEntitlements,
    WorkspacePosts,
    WorkspaceQueueSlots,
    WorkspaceWebhooks,
    WorkspaceReviews,
    WorkspaceAds,
    WorkspaceAnalytics,
    WorkspaceOrganicAnalytics,
  ],
}) {}

/** Combined live view and policy handlers for the unified `Peal` domain model. */
export const PealHandlers = Layer.mergeAll(
  AccessHandlers,
  AccountsHandlers,
  BillingHandlers,
  PublishingHandlers,
  ReviewsHandlers,
  AdsHandlers,
  AnalyticsHandlers,
);
