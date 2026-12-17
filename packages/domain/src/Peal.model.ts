import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { AccessHandlers } from "./access/Access.model.ts";
import { ApiKey } from "./access/ApiKey.aggregate.ts";
import { ErasureCleanup } from "./access/ErasureCleanup.policy.ts";
import { Workspace } from "./access/Workspace.aggregate.ts";
import { WorkspaceKeys } from "./access/WorkspaceKeys.view.ts";
import { WorkspaceMembers } from "./access/WorkspaceMembers.view.ts";
import { AccountsHandlers } from "./accounts/Accounts.model.ts";
import { ConnectLink } from "./accounts/ConnectLink.aggregate.ts";
import { SocialAccount } from "./accounts/SocialAccount.aggregate.ts";
import { TokenExpiryAlerting } from "./accounts/TokenExpiryAlerting.policy.ts";
import { WorkspaceConnections } from "./accounts/WorkspaceConnections.view.ts";
import { AdAccount } from "./ads/AdAccount.aggregate.ts";
import { AdChangeProposal, ApproveAdChangeDecision } from "./ads/AdChangeProposal.aggregate.ts";
import { AdChangeExecution, AdsHandlers, WorkspaceAds } from "./ads/Ads.model.ts";
import {
  AdCampaignSnapshot,
  AnalyticsHandlers,
  PostMetricSnapshot,
  WorkspaceAnalytics,
} from "./analytics/Analytics.model.ts";
import { BillingHandlers } from "./billing/Billing.model.ts";
import { BillingAccount } from "./billing/BillingAccount.aggregate.ts";
import { BillingSync } from "./billing/BillingSync.policy.ts";
import { WorkspaceEntitlements } from "./billing/WorkspaceEntitlements.view.ts";
import {
  OperationalProjection,
  OperationalProjectionNoop,
  WorkspaceNotifications,
  WorkspaceNotificationsNoop,
} from "./OperationalProjection.ts";
import { MediaAsset } from "./publishing/MediaAsset.aggregate.ts";
import { Post } from "./publishing/Post.aggregate.ts";
import {
  PublishingHandlers,
  PublishNotifications,
  WorkspacePosts,
} from "./publishing/Publishing.model.ts";
import { Queue, WebhookEndpoint } from "./publishing/QueueAndWebhooks.aggregate.ts";
import { ReviewBatch, ReviewsHandlers, WorkspaceReviews } from "./reviews/Reviews.model.ts";

/**
 * Unified Peal V2 domain model composing all 7 bounded contexts into one deployable
 * `@alchemy.run/domain` model for `toHttpApi`, `toCli`, `toMcp`, and `EffectUI`.
 */
export class Peal extends Domain.Model("Peal", {
  aggregates: [
    Workspace,
    ApiKey,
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
  decisions: [ApproveAdChangeDecision],
  policies: [
    ErasureCleanup,
    TokenExpiryAlerting,
    BillingSync,
    PublishNotifications,
    AdChangeExecution,
    WorkspaceNotifications,
  ],
  projections: [OperationalProjection],
  views: [
    WorkspaceMembers,
    WorkspaceKeys,
    WorkspaceConnections,
    WorkspaceEntitlements,
    WorkspacePosts,
    WorkspaceReviews,
    WorkspaceAds,
    WorkspaceAnalytics,
  ],
}) {}

/** Pure domain view and policy handlers across the 7 bounded contexts. */
export const PealCoreHandlers = Layer.mergeAll(
  AccessHandlers,
  AccountsHandlers,
  BillingHandlers,
  PublishingHandlers,
  ReviewsHandlers,
  AdsHandlers,
  AnalyticsHandlers,
);

/** Default `Peal` handlers with no-op operational projection & notification hooks for pure domain/CLI tests. */
export const PealHandlers = Layer.mergeAll(
  PealCoreHandlers,
  OperationalProjectionNoop,
  WorkspaceNotificationsNoop,
);
