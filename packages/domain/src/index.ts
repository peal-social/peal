export * from "./Apis.api.ts";
export * from "./Peal.model.ts";
export * from "./PublicRest.api.ts";
export * from "./access/Access.model.ts";
export * from "./access/ApiKey.aggregate.ts";
export * from "./access/ApiKey.command.ts";
export * from "./access/ErasureCleanup.policy.ts";
export * from "./access/ErasureNotifier.external.ts";
export * from "./access/MemberAddress.ts";
export * from "./access/OAuthClient.aggregate.ts";
export * from "./access/OAuthClient.command.ts";
export * from "./access/Workspace.aggregate.ts";
export * from "./access/Workspace.command.ts";
export * from "./access/WorkspaceKeys.view.ts";
export * from "./access/WorkspaceMembers.view.ts";
export * from "./accounts/Accounts.model.ts";
export * from "./accounts/AccountWebhooks.policy.ts";
export * from "./accounts/ConnectLink.aggregate.ts";
export * from "./accounts/ConnectLink.command.ts";
export * from "./accounts/ReconnectAlerts.external.ts";
export * from "./accounts/SocialAccount.aggregate.ts";
export * from "./accounts/SocialAccount.command.ts";
export * from "./accounts/TokenExpiryAlerting.policy.ts";
export * from "./accounts/WorkspaceConnections.view.ts";
export * from "./ads/AdAccount.aggregate.ts";
export * from "./ads/AdChangeProposal.aggregate.ts";
export * from "./ads/AdChangeWebhooks.policy.ts";
export * from "./ads/AdExecutor.external.ts";
export * from "./ads/Ads.model.ts";
export * from "./ads/WorkspaceAdsLimit.ts";
export * from "./analytics/Analytics.model.ts";
export * from "./billing/Billing.model.ts";
export * from "./billing/BillingAccount.aggregate.ts";
export * from "./billing/BillingAccount.command.ts";
export * from "./billing/BillingSync.policy.ts";
export * from "./billing/PaymentProvider.external.ts";
export * from "./billing/WorkspaceEntitlements.view.ts";
export * from "./publishing/MediaAsset.aggregate.ts";
export * from "./publishing/MediaAsset.command.ts";
export * from "./publishing/MediaLibrary.middleware.ts";
export * from "./publishing/MediaWebhooks.policy.ts";
export * from "./publishing/Post.aggregate.ts";
export * from "./publishing/Post.command.ts";
export * from "./publishing/PublishDispatcher.external.ts";
export * from "./publishing/Publishing.model.ts";
export * from "./publishing/QueueAndWebhooks.aggregate.ts";
export * from "./publishing/StoredMedia.middleware.ts";
export * from "./publishing/WorkspacePostsLimit.ts";
export * from "./publishing/WorkspaceQueueSlots.view.ts";
export * from "./publishing/WorkspaceWebhooks.view.ts";
export * from "./reviews/Reviews.model.ts";
export * from "./reviews/ReviewWebhooks.policy.ts";
export * from "./shared/index.ts";

/** V2 domain models (`access`, `accounts`, `publishing`, `reviews`, `ads`, `analytics`, `billing`). */
export const domainModels = [
  "access",
  "accounts",
  "publishing",
  "reviews",
  "ads",
  "analytics",
  "billing",
] as const;

export type DomainModelName = (typeof domainModels)[number];
