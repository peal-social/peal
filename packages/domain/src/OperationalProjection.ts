import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import { ApiKey } from "./access/ApiKey.aggregate.ts";
import { ApiKeyIssued, ApiKeyRevoked } from "./access/ApiKey.command.ts";
import { Workspace } from "./access/Workspace.aggregate.ts";
import {
  InvitationAccepted,
  MemberInvited,
  MemberRemoved,
  MemberRoleChanged,
  WorkspaceCreated,
} from "./access/Workspace.command.ts";
import { ConnectLink } from "./accounts/ConnectLink.aggregate.ts";
import { ConnectLinkCreated, ConnectLinkRevoked } from "./accounts/ConnectLink.command.ts";
import { SocialAccount } from "./accounts/SocialAccount.aggregate.ts";
import {
  SocialAccountDisconnected,
  XAnalyticsOptInUpdated,
} from "./accounts/SocialAccount.command.ts";
import { AdAccount, AdAccountDisconnected } from "./ads/AdAccount.aggregate.ts";
import { AdChangeProposal, AdChangeProposed } from "./ads/AdChangeProposal.aggregate.ts";
import { BillingAccount } from "./billing/BillingAccount.aggregate.ts";
import {
  BillingInitialized,
  ByoXAppStatusUpdated,
  PlanTierChanged,
  SubscriptionCanceled,
} from "./billing/BillingAccount.command.ts";
import {
  WebhookEndpoint,
  WebhookEndpointRegistered,
  WebhookEndpointRevoked,
} from "./publishing/QueueAndWebhooks.aggregate.ts";
import { ReviewBatch, ReviewBatchCreated, ReviewBatchRevoked } from "./reviews/Reviews.model.ts";

/**
 * Durable event-sourced projection synchronizing domain state into server-side
 * operational tables (`OperationalStore`) and encrypted OAuth credentials (`TokenVault`)
 * across every transport (`/v1/*`, `/rpc`, `/api/mcp`, CLI, and in-process calls).
 */
export class OperationalProjection extends Domain.Projection("OperationalProjection", {
  from: [
    Workspace,
    ApiKey,
    SocialAccount,
    ConnectLink,
    BillingAccount,
    WebhookEndpoint,
    ReviewBatch,
    AdAccount,
  ],
  key: WorkspaceId,
  keyOf: {
    AdAccountDisconnected: ({ event }) => event.workspaceId,
    ApiKeyIssued: ({ event }) => event.workspaceId,
    ApiKeyRevoked: ({ event }) => event.workspaceId,
    BillingInitialized: ({ event }) => event.workspaceId,
    ByoXAppStatusUpdated: ({ event }) => event.workspaceId,
    ConnectLinkCreated: ({ event }) => event.workspaceId,
    ConnectLinkRevoked: ({ event }) => event.workspaceId,
    PlanTierChanged: ({ event }) => event.workspaceId,
    ReviewBatchCreated: ({ event }) => event.workspaceId,
    ReviewBatchRevoked: ({ event }) => event.workspaceId,
    SocialAccountDisconnected: ({ event }) => event.workspaceId,
    SubscriptionCanceled: ({ event }) => event.workspaceId,
    WebhookEndpointRegistered: ({ event }) => event.workspaceId,
    WebhookEndpointRevoked: ({ event }) => event.workspaceId,
    Workspace: ({ source }) => source.id,
    XAnalyticsOptInUpdated: ({ event }) => event.workspaceId,
  },
  on: [
    WorkspaceCreated,
    InvitationAccepted,
    MemberRoleChanged,
    MemberRemoved,
    ApiKeyIssued,
    ApiKeyRevoked,
    SocialAccountDisconnected,
    XAnalyticsOptInUpdated,
    ConnectLinkCreated,
    ConnectLinkRevoked,
    BillingInitialized,
    PlanTierChanged,
    SubscriptionCanceled,
    ByoXAppStatusUpdated,
    WebhookEndpointRegistered,
    WebhookEndpointRevoked,
    ReviewBatchCreated,
    ReviewBatchRevoked,
    AdAccountDisconnected,
  ],
}) {}

/** No-op implementation for CLI/unit harnesses that host `Peal` without an `OperationalStore`. */
export const OperationalProjectionNoop = OperationalProjection.toLayer(
  Effect.succeed(() => Effect.void),
);

/**
 * Durable workspace lifecycle & transactional notification policy:
 * - Initializes `BillingAccount` when a new workspace is created
 * - Sends `workspaceInvitation` email on `MemberInvited`
 * - Sends `adChangePendingApproval` email to workspace owners on `AdChangeProposed`
 */
export class WorkspaceNotifications extends Domain.Policy("WorkspaceNotifications", {
  from: [Workspace, AdChangeProposal],
  key: WorkspaceId,
  keyOf: {
    AdChangeProposed: ({ event }) => event.workspaceId,
    Workspace: ({ source }) => source.id,
  },
  on: [WorkspaceCreated, MemberInvited, AdChangeProposed],
}) {}

/** No-op implementation for CLI/unit harnesses that host `Peal` without `Mailer`. */
export const WorkspaceNotificationsNoop = WorkspaceNotifications.toLayer(
  Effect.succeed(() => Effect.void),
);
