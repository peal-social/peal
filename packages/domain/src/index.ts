export * from "./access/Access.model.ts";
export * from "./access/ApiKey.aggregate.ts";
export * from "./access/ApiKey.command.ts";
export * from "./access/ErasureCleanup.policy.ts";
export * from "./access/ErasureNotifier.external.ts";
export * from "./access/OAuthClient.aggregate.ts";
export * from "./access/OAuthClient.command.ts";
export * from "./access/Workspace.aggregate.ts";
export * from "./access/Workspace.command.ts";
export * from "./access/WorkspaceKeys.view.ts";
export * from "./access/WorkspaceMembers.view.ts";
export * from "./accounts/Accounts.model.ts";
export * from "./accounts/ConnectLink.aggregate.ts";
export * from "./accounts/ConnectLink.command.ts";
export * from "./accounts/ReconnectAlerts.external.ts";
export * from "./accounts/SocialAccount.aggregate.ts";
export * from "./accounts/SocialAccount.command.ts";
export * from "./accounts/TokenExpiryAlerting.policy.ts";
export * from "./accounts/WorkspaceChannels.view.ts";
export * from "./billing/Billing.model.ts";
export * from "./billing/BillingAccount.aggregate.ts";
export * from "./billing/BillingAccount.command.ts";
export * from "./billing/BillingSync.policy.ts";
export * from "./billing/PaymentProvider.external.ts";
export * from "./billing/WorkspaceEntitlements.view.ts";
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
