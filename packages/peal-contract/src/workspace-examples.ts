import { DateTime } from "effect";

import { ActivityPageSchema } from "./activity.ts";
import type { ActivityEvent } from "./activity.ts";
import {
  ApiKeySchema,
  CreatedApiKeySchema,
  NewApiKeySchema,
} from "./api-keys.ts";
import type { ApiKey } from "./api-keys.ts";
import { BillingSchema, StandingSchema } from "./billing.ts";
import type { BillingAccount, PlanAllowances, Usage } from "./billing.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import { CredentialSchema } from "./credential.ts";
import { InvitationSchema, NewInvitationSchema } from "./invitations.ts";
import type { Invitation } from "./invitations.ts";
import { WorkspaceMemberSchema } from "./members.ts";
import {
  CreatedPartnerKeySchema,
  NewPartnerKeySchema,
  OpenPartnerSchema,
  PartnerChangeSchema,
  PartnerKeySchema,
  PartnerStandingSchema,
} from "./partner-account.ts";
import type { PartnerKey } from "./partner-account.ts";
import { PartnerHealthSchema } from "./partner-health.ts";
import {
  ChannelMoveSchema,
  CustomerWorkspaceChangeSchema,
  CustomerWorkspacePageSchema,
  CustomerWorkspaceSchema,
  MovedChannelSchema,
  NewCustomerWorkspaceSchema,
  PartnerOverviewSchema,
  PartnerSchema,
} from "./partner.ts";
import type { CustomerWorkspace, Partner, PartnerUsage } from "./partner.ts";
import {
  accountsCharge,
  accountsMonthly,
  freeAccountsOf,
  rateCard,
} from "./rate-card.ts";
import { TikTokAccountSchema } from "./tiktok.ts";
import {
  PartnerUsageReportSchema,
  WorkspaceUsageReportSchema,
} from "./usage.ts";
import type { TenantUsage, UsageDay, UsageTotals } from "./usage.ts";
import { WebhookPayloadSchema } from "./webhook-events.ts";
import type { WebhookPayload } from "./webhook-events.ts";
import {
  NewWebhookEndpointSchema,
  WebhookBulkRedeliverySchema,
  WebhookDeliveryPageSchema,
  WebhookDeliverySchema,
  WebhookEndpointChangeSchema,
  WebhookEndpointSchema,
  WebhookEndpointSecretSchema,
  WebhookRedeliveryRequestSchema,
} from "./webhooks.ts";
import type { WebhookDelivery, WebhookEndpoint } from "./webhooks.ts";
import { WorkspaceSecuritySchema } from "./workspaces.ts";

// Synthetic ids: workspaces and users are random UUIDs, everything else
// Peal issues a UUIDv7.
const workspaceId = "4f6c2a1e-8b3d-4e7a-9c21-5d0f3b8a6e14";
const postId = "019ad3c2-5e41-7b8a-9f02-3c6d1e7a4b58";
const channelId = "019a8f10-2c3d-7e4f-8a5b-6c7d8e9f0a1b";
const otherChannelId = "019a8f10-4d5e-7f60-9b1c-2d3e4f5a6b7c";
const targetId = "019ad3c2-5e52-7c1d-8e3f-4a5b6c7d8e9f";
const otherTargetId = "019ad3c2-5e53-7d2e-9f40-5b6c7d8e9fa0";
const mediaId = "019ad1f4-7a8b-7c9d-8e0f-1a2b3c4d5e6f";
const articleId = "019ad5e6-1b2c-7d3e-8f4a-5b6c7d8e9f01";
const endpointId = "019ac7b2-3d4e-7f5a-9b6c-7d8e9f0a1b2c";
const deliveryId = "019ae4b8-0c1d-7e2f-8a3b-4c5d6e7f8a9b";

const at = (instant: string) => DateTime.makeUnsafe(instant);

// What every payload holds beside its type and data.
const envelope = (n: number) => ({
  id: `019ae4b7-3c2d-7a10-9e4f-${n.toString(16).padStart(12, "5")}`,
  timestamp: at("2026-11-24T09:30:00Z"),
  version: 1 as const,
  workspaceExternalId: null,
});

const target = { channelId, platform: "mastodon" as const, targetId };

const onChannel = {
  ...target,
  parts: { count: 1, live: 1 },
  postId,
  round: 1,
  workspaceId,
};

const channel = { channelId, platform: "mastodon" as const, workspaceId };

const comment = {
  channelId,
  commentId: "019ae2a1-6b7c-7d8e-9f0a-1b2c3d4e5f60",
  postId,
  threadId: "019ae2a1-6b70-7a1b-8c2d-3e4f5a6b7c8d",
  workspaceId,
};

const review = {
  channelId,
  reviewId: "019ae2b3-7c8d-7e9f-8a0b-1c2d3e4f5a6b",
  threadId: "019ae2b3-7c80-7b1c-9d2e-3f4a5b6c7d8e",
  workspaceId,
};

const conversation = {
  channelId,
  conversationId: "019ae2c5-8d9e-7f0a-9b1c-2d3e4f5a6b7c",
  workspaceId,
};

const article = {
  articleId,
  channelId: otherChannelId,
  platform: "wordpress" as const,
  workspaceId,
};

const boost = (state: string) => ({
  adAccountId: "019ab6a5-9e0f-7a1b-8c2d-3e4f5a6b7c8d",
  boostId: "019ae3d7-0f1a-7b2c-9d3e-4f5a6b7c8d9e",
  budget: { amount: 5000, kind: "total" as const },
  committed: 5000,
  currency: "USD",
  endsAt: at("2026-12-01T09:00:00Z"),
  postId,
  reason: null,
  state,
  workspaceId,
});

const payloads: readonly (readonly [string, WebhookPayload])[] = [
  [
    "PostScheduled",
    {
      ...envelope(1),
      data: {
        postId,
        scheduledAt: at("2026-11-25T08:00:00Z"),
        targets: [target],
        timeZone: "Europe/Paris",
        workspaceId,
      },
      type: "post.scheduled",
    },
  ],
  [
    "PostUnscheduled",
    { ...envelope(2), data: { postId, workspaceId }, type: "post.unscheduled" },
  ],
  [
    "PostPublished",
    {
      ...envelope(3),
      data: {
        ...onChannel,
        permalink: "https://social.example.com/@harbourcoffee/113562004",
        publishedAt: at("2026-11-25T08:00:04Z"),
      },
      type: "post.published",
    },
  ],
  [
    "PostFailed",
    {
      ...envelope(4),
      data: {
        ...onChannel,
        failedAt: at("2026-11-25T08:00:06Z"),
        parts: { count: 1, live: 0 },
        reason: "rateLimited",
      },
      type: "post.failed",
    },
  ],
  [
    "PostUnconfirmed",
    {
      ...envelope(5),
      data: {
        ...onChannel,
        attemptedAt: at("2026-11-25T08:00:05Z"),
        parts: { count: 1, live: 0 },
        reason: "noResponse",
      },
      type: "post.unconfirmed",
    },
  ],
  [
    "PostCancelled",
    {
      ...envelope(6),
      data: {
        cancelledAt: at("2026-11-24T17:45:00Z"),
        postId,
        scope: "post",
        targets: [target],
        workspaceId,
      },
      type: "post.cancelled",
    },
  ],
  [
    "PostFinished",
    {
      ...envelope(7),
      data: {
        finishedAt: at("2026-11-25T08:00:09Z"),
        outcome: "partiallyPublished",
        postId,
        round: 1,
        targets: [
          {
            ...target,
            failureReason: null,
            permalink: "https://social.example.com/@harbourcoffee/113562004",
            status: "published",
          },
          {
            channelId: otherChannelId,
            failureReason: "rateLimited",
            permalink: null,
            platform: "bluesky",
            status: "failed",
            targetId: otherTargetId,
          },
        ],
        workspaceId,
      },
      type: "post.finished",
    },
  ],
  [
    "PostUnpublished",
    {
      ...envelope(8),
      data: {
        ...target,
        alreadyGone: false,
        postId,
        removedAt: at("2026-11-26T10:12:00Z"),
        workspaceId,
      },
      type: "post.unpublished",
    },
  ],
  [
    "PostUnpublishFailed",
    {
      ...envelope(9),
      data: {
        ...target,
        code: "unavailable",
        failedAt: at("2026-11-26T10:12:03Z"),
        postId,
        workspaceId,
      },
      type: "post.unpublish_failed",
    },
  ],
  [
    "PostEdited",
    {
      ...envelope(10),
      data: {
        ...target,
        editedAt: at("2026-11-25T11:20:00Z"),
        part: 0,
        postId,
        workspaceId,
      },
      type: "post.edited",
    },
  ],
  [
    "PostEditFailed",
    {
      ...envelope(11),
      data: {
        ...target,
        code: "postGone",
        failedAt: at("2026-11-25T11:20:02Z"),
        part: 0,
        postId,
        workspaceId,
      },
      type: "post.edit_failed",
    },
  ],
  [
    "PostApprovalRequested",
    {
      ...envelope(12),
      data: { postId, scheduledAt: at("2026-11-25T08:00:00Z"), workspaceId },
      type: "post.approval_requested",
    },
  ],
  [
    "PostApproved",
    {
      ...envelope(13),
      data: { by: "member", late: false, postId, workspaceId },
      type: "post.approved",
    },
  ],
  [
    "PostChangesRequested",
    {
      ...envelope(14),
      data: { by: "visitor", postId, workspaceId },
      type: "post.changes_requested",
    },
  ],
  [
    "ChannelConnected",
    {
      ...envelope(15),
      data: { ...channel, reconnected: false },
      type: "channel.connected",
    },
  ],
  [
    "ChannelDisconnected",
    { ...envelope(16), data: channel, type: "channel.disconnected" },
  ],
  [
    "ChannelReconnectNeeded",
    { ...envelope(17), data: channel, type: "channel.reconnect_needed" },
  ],
  [
    "ChannelDisabled",
    { ...envelope(18), data: channel, type: "channel.disabled" },
  ],
  [
    "ChannelEnabled",
    { ...envelope(19), data: channel, type: "channel.enabled" },
  ],
  [
    "ChannelExpiring",
    {
      ...envelope(20),
      data: { ...channel, expiresAt: at("2026-12-08T09:30:00Z") },
      type: "channel.expiring",
    },
  ],
  [
    "MediaReady",
    {
      ...envelope(21),
      data: { contentType: "image/png", mediaId, workspaceId },
      type: "media.ready",
    },
  ],
  [
    "MediaFailed",
    {
      ...envelope(22),
      data: { mediaId, reason: "unreadable", workspaceId },
      type: "media.failed",
    },
  ],
  [
    "CommentReceived",
    {
      ...envelope(23),
      data: { ...comment, receivedAt: "2026-11-25T09:14:00.000Z" },
      type: "comment.received",
    },
  ],
  [
    "CommentReplied",
    {
      ...envelope(24),
      data: {
        ...comment,
        permalink: "https://social.example.com/@harbourcoffee/113562391",
        repliedAt: "2026-11-25T09:40:00.000Z",
        replyId: "019ae2a1-9e0f-7a1b-8c2d-3e4f5a6b7c8d",
      },
      type: "comment.replied",
    },
  ],
  [
    "ReviewReceived",
    {
      ...envelope(25),
      data: { ...review, receivedAt: "2026-11-25T12:02:00.000Z" },
      type: "review.received",
    },
  ],
  [
    "ReviewReplied",
    {
      ...envelope(26),
      data: {
        ...review,
        repliedAt: "2026-11-25T14:30:00.000Z",
        replyId: "019ae2b3-a1b2-7c3d-9e4f-5a6b7c8d9e0f",
      },
      type: "review.replied",
    },
  ],
  [
    "MessageReceived",
    {
      ...envelope(27),
      data: {
        ...conversation,
        messageId: "019ae2c5-b2c3-7d4e-8f5a-6b7c8d9e0f1a",
        receivedAt: "2026-11-25T15:05:00.000Z",
      },
      type: "message.received",
    },
  ],
  [
    "MessageSent",
    {
      ...envelope(28),
      data: {
        ...conversation,
        messageId: "019ae2c5-c3d4-7e5f-9a6b-7c8d9e0f1a2b",
        sentAt: "2026-11-25T15:11:00.000Z",
      },
      type: "message.sent",
    },
  ],
  [
    "BoostStarted",
    { ...envelope(29), data: boost("active"), type: "boost.started" },
  ],
  [
    "BoostPaused",
    { ...envelope(30), data: boost("paused"), type: "boost.paused" },
  ],
  [
    "BoostResumed",
    { ...envelope(31), data: boost("active"), type: "boost.resumed" },
  ],
  [
    "BoostStopped",
    { ...envelope(32), data: boost("stopped"), type: "boost.stopped" },
  ],
  [
    "BoostEnded",
    { ...envelope(33), data: boost("ended"), type: "boost.ended" },
  ],
  [
    "BoostFailed",
    {
      ...envelope(34),
      data: { ...boost("failed"), committed: 0, reason: "budgetTooLow" },
      type: "boost.failed",
    },
  ],
  [
    "BoostUnconfirmed",
    { ...envelope(35), data: boost("unconfirmed"), type: "boost.unconfirmed" },
  ],
  [
    "BoostBudgetReached",
    { ...envelope(36), data: boost("active"), type: "boost.budget_reached" },
  ],
  [
    "ArticlePublished",
    {
      ...envelope(37),
      data: {
        ...article,
        permalink: "https://blog.example.com/2026/11/winter-menu",
        platformPostId: "4182",
        publishedAt: at("2026-11-25T07:00:03Z"),
        siteStatus: "publish",
      },
      type: "article.published",
    },
  ],
  [
    "ArticleFailed",
    {
      ...envelope(38),
      data: {
        ...article,
        code: "rest_cannot_create",
        failedAt: at("2026-11-25T07:00:02Z"),
        reason: "contentRejected",
      },
      type: "article.failed",
    },
  ],
  [
    "WebhookTest",
    {
      ...envelope(39),
      data: { endpointId, workspaceId },
      type: "webhook.test",
    },
  ],
];

const endpoint: WebhookEndpoint = {
  channelIds: [],
  createdAt: at("2026-11-03T14:20:00Z"),
  description: "Order desk",
  disabledAt: null,
  disabledReason: null,
  enabled: true,
  eventTypes: ["post.published", "post.failed"],
  failingSince: null,
  headerNames: ["X-Gateway-Token"],
  id: endpointId,
  previousSecretExpiresAt: null,
  scope: "workspace",
  updatedAt: at("2026-11-03T14:20:00Z"),
  url: "https://hooks.example.com/peal",
  workspaceIds: [],
};

const delivery: WebhookDelivery = {
  attempts: 1,
  completedAt: at("2026-11-25T08:00:05Z"),
  createdAt: at("2026-11-25T08:00:04Z"),
  durationMs: 182,
  endpointId,
  error: null,
  eventId: envelope(3).id,
  eventType: "post.published",
  failureReason: null,
  id: deliveryId,
  lastAttemptAt: at("2026-11-25T08:00:05Z"),
  nextAttemptAt: null,
  redeliveryOf: null,
  responseExcerpt: null,
  responseStatus: 200,
  status: "succeeded",
  workspaceExternalId: null,
  workspaceId,
};

const pendingRedelivery: WebhookDelivery = {
  ...delivery,
  attempts: 0,
  completedAt: null,
  createdAt: at("2026-11-26T09:00:00Z"),
  durationMs: null,
  id: "019ae9c1-1a2b-7c3d-8e4f-5a6b7c8d9e0f",
  lastAttemptAt: null,
  nextAttemptAt: at("2026-11-26T09:00:00Z"),
  redeliveryOf: deliveryId,
  responseStatus: null,
  status: "pending",
};

const ownerId = "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37";
const editorId = "b2d4f6a8-1c3e-4a5b-8d7f-0e2c4a6b8d90";
const partnerId = "019a2b3c-4d5e-7f60-8a1b-2c3d4e5f6a7b";
const homeWorkspaceId = "5e8a1c3f-7b2d-4e9a-b6c1-3f5d7e9a2b4c";
const customerWorkspaceId = "8a3c5e7f-9b1d-4f2a-a4c6-e8f0a2b4c6d8";

const apiKey: ApiKey = {
  createdAt: at("2026-11-04T10:00:00Z"),
  createdBy: { id: ownerId, name: "Ada Moreau" },
  expiresAt: at("2027-02-02T10:00:00Z"),
  id: "019a5f2e-8c1d-7a3b-9e4f-6a7b8c9d0e1f",
  name: "Order desk sync",
  permissions: ["post:read", "post:create", "post:schedule"],
  start: "peal_k3Xq",
};

const invitation: Invitation = {
  createdAt: at("2026-11-20T15:30:00Z"),
  email: "sam@example.com",
  expiresAt: at("2026-11-27T15:30:00Z"),
  id: "0f4d2b6a-8c1e-4a3f-9b5d-7e2c4a6f8b1d",
  inviterId: ownerId,
  role: "editor",
};

const activityEvent: ActivityEvent = {
  actor: { _tag: "apiKey", apiKeyId: apiKey.id },
  application: { id: apiKey.id, name: apiKey.name },
  errorCode: null,
  id: "019ae5c1-2d3e-7f4a-8b5c-6d7e8f9a0b1c",
  impersonated: false,
  objectIds: { postId },
  occurredAt: at("2026-11-24T09:12:00Z"),
  operation: "posts.schedule",
  requestId: "req_synthetic_7f3a2c",
  status: 200,
  via: "apiKey",
};

const partner: Partner = {
  accentColor: "#1D4ED8",
  createdAt: at("2026-10-01T08:00:00Z"),
  id: partnerId,
  logoUrl: "https://assets.example.com/brightloop-logo.png",
  name: "Brightloop",
  returnOrigins: ["https://app.example.com"],
  workspaceId: homeWorkspaceId,
};

const partnerUsage: PartnerUsage = {
  channels: 14,
  days: [{ channels: 14, day: "2026-11-23", workspaces: 6 }],
  workspaces: 6,
};

const customerWorkspace: CustomerWorkspace = {
  channels: 3,
  createdAt: at("2026-11-10T13:00:00Z"),
  externalId: "cust_4821",
  id: customerWorkspaceId,
  name: "Harbour Coffee",
};

const partnerKey: PartnerKey = {
  createdAt: at("2026-10-02T09:00:00Z"),
  createdBy: { id: ownerId, name: "Ada Moreau" },
  expiresAt: null,
  id: "019a2b3d-6f7a-7b8c-9d0e-1f2a3b4c5d6e",
  name: "Production backend",
  permissions: ["channel:read", "post:create", "post:schedule"],
  scopes: ["workspaces:read", "workspaces:write"],
  start: "peal_partner_Vb2",
};

// A workspace on per-account pricing with 4 accounts connected since the
// first of the month, read on the 24th: prices come from the rate card.
const connectedAccounts = 4;
const accountDays = connectedAccounts * 24;
const usd = (amount: number) => ({ amount, currency: "usd" });

const allowances: PlanAllowances = {
  assistantRequests: null,
  channels: null,
  mediaStorage: rateCard.storage.perAccount * connectedAccounts,
  members: null,
  scheduledPosts: null,
};

const freeAllowances: PlanAllowances = {
  assistantRequests: null,
  channels: freeAccountsOf(),
  mediaStorage: rateCard.storage.withoutPaymentMethod,
  members: null,
  scheduledPosts: null,
};

const usage: Usage = {
  assistantRequests: { resetsAt: at("2026-11-25T00:00:00Z"), used: 6 },
  channels: connectedAccounts,
  mediaStorage: 734_003_200,
  members: 3,
  scheduledPosts: { resetsAt: at("2026-12-01T00:00:00Z"), used: 41 },
};

const billingAccount: BillingAccount = {
  billingWorkspaceId: workspaceId,
  billingWorkspaceName: "Harbour Coffee",
  id: "019a3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
  otherWorkspaces: [],
  partner: false,
  payer: true,
  transfer: null,
  workspaces: 1,
};

const usageDay: UsageDay = {
  assistantImages: 0,
  assistantRequests: 6,
  billableAccounts: connectedAccounts,
  byPlatform: [{ platform: "mastodon", posts: 3 }],
  channels: connectedAccounts,
  day: "2026-11-23",
  mediaStorage: 734_003_200,
  members: 3,
  outboundMessages: 12,
  publishedPosts: 3,
};

const usageTotals: UsageTotals = {
  assistantImages: 0,
  billableAccountDays: accountDays,
  byPlatform: [{ platform: "mastodon", posts: 3 }],
  channelDays: connectedAccounts,
  daysCounted: 1,
  managedAds: 0,
  meteredPosts: [],
  outboundMessages: 12,
  publishedPosts: 3,
};

const tenantUsage: TenantUsage = {
  assistantImages: 0,
  assistantRequests: 6,
  byPlatform: [{ platform: "mastodon", posts: 3 }],
  channelDays: 3,
  channels: 3,
  daysCounted: 1,
  externalId: "cust_4821",
  home: false,
  managedAds: 0,
  mediaStorage: 52_428_800,
  meteredPosts: [],
  name: "Harbour Coffee",
  outboundMessages: 12,
  publishedPosts: 3,
  workspaceId: customerWorkspaceId,
};

const period = { from: "2026-11-23", to: "2026-11-23" };

const accountExamples: readonly ComponentExample[] = [
  example("WorkspaceMember", WorkspaceMemberSchema, {
    apiKeysAtStake: {
      removal: 1,
      roles: { admin: 0, contributor: 1, editor: 0, owner: 0, viewer: 1 },
    },
    email: "lea@example.com",
    joinedAt: at("2026-10-14T08:45:00Z"),
    name: "Léa Martin",
    role: "editor",
    twoStepEnabled: true,
    userId: editorId,
  }),
  example("Invitation", InvitationSchema, invitation),
  example("NewInvitation", NewInvitationSchema, {
    email: "sam@example.com",
    role: "editor",
  }),
  example("WorkspaceSecurity", WorkspaceSecuritySchema, {
    membersWithoutTwoStep: 1,
    twoStepRequired: false,
  }),
  example("ApiKey", ApiKeySchema, apiKey),
  example("NewApiKey", NewApiKeySchema, {
    expiresInDays: 90,
    name: "Order desk sync",
    permissions: ["post:read", "post:create", "post:schedule"],
  }),
  example("CreatedApiKey", CreatedApiKeySchema, {
    apiKey,
    key: "peal_k3Xq_synthetic_example_key",
  }),
  example("ActivityPage", ActivityPageSchema, {
    items: [activityEvent],
    nextCursor: null,
  }),
  example("Credential", CredentialSchema, {
    _tag: "apiKey",
    expiresAt: apiKey.expiresAt,
    id: apiKey.id,
    name: apiKey.name,
    permissions: apiKey.permissions,
    start: apiKey.start,
    workspace: { id: workspaceId, name: "Harbour Coffee" },
  }),
  example("TikTokAccount", TikTokAccountSchema, {
    posting: {
      _tag: "ready",
      creator: {
        avatarUrl: "https://media.example.com/avatars/harbourcoffee.jpg",
        commentDisabled: false,
        duetDisabled: false,
        maxVideoDurationMs: 600_000,
        nickname: "Harbour Coffee",
        privacyLevels: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
        stitchDisabled: false,
        username: "harbourcoffee",
      },
    },
    takesPhotos: true,
  }),
  example("Billing", BillingSchema, {
    account: billingAccount,
    accounts: {
      accountDays,
      connected: connectedAccounts,
      estimate: usd(accountsCharge(accountDays)),
      nextAccount: usd(
        accountsMonthly(connectedAccounts + 1) -
          accountsMonthly(connectedAccounts)
      ),
      pooled: connectedAccounts,
    },
    allowances,
    currency: "usd",
    enabled: true,
    estimate: usd(accountsCharge(accountDays)),
    meters: [
      {
        allowance: rateCard.meters.outboundMessages.allowance,
        billable: 0,
        ceiling: null,
        estimate: usd(0),
        group: null,
        meter: "outboundMessages",
        most: null,
        price: rateCard.prices.usd.meters.outboundMessages,
        priceConfirmed: true,
        resetsAt: at("2026-12-01T00:00:00Z"),
        used: 284,
      },
    ],
    paymentFailed: false,
    paymentMethod: true,
    plan: "payAsYouGo",
    plans: [
      { allowances: freeAllowances, plan: "free", price: null },
      { allowances, plan: "payAsYouGo", price: null },
    ],
    rateCard,
    subscription: {
      cancelAtPeriodEnd: false,
      currentPeriodEnd: at("2026-12-01T00:00:00Z"),
      endsAt: null,
      interval: "month",
      plan: "payAsYouGo",
      startedAt: at("2026-10-01T00:00:00Z"),
      status: "active",
      trialEnd: null,
    },
    trial: null,
    upcomingInvoice: null,
    usage,
    vatRate: rateCard.displayVatRate,
    withdrawableUntil: null,
    x: { reads: false, setAt: null },
  }),
  example("Standing", StandingSchema, {
    account: billingAccount,
    graceUntil: null,
    mustReduce: false,
    over: [],
    plan: "payAsYouGo",
    planWithRoom: null,
    scheduledPosts: 41,
  }),
  example("WorkspaceUsageReport", WorkspaceUsageReportSchema, {
    allowances,
    current: usage,
    days: [usageDay],
    period,
    plan: "payAsYouGo",
    sharedWith: null,
    totals: usageTotals,
  }),
  example("PartnerUsageReport", PartnerUsageReportSchema, {
    allowances,
    current: { channels: 14, workspaces: 6 },
    days: [
      {
        byPlatform: [{ platform: "mastodon", posts: 3 }],
        channels: 14,
        day: "2026-11-23",
        publishedPosts: 3,
        workspaces: 6,
      },
    ],
    period,
    plan: "payAsYouGo",
    totals: usageTotals,
    workspaces: { next: null, total: 6, workspaces: [tenantUsage] },
  }),
  example("Partner", PartnerSchema, partner),
  example("PartnerOverview", PartnerOverviewSchema, {
    partner,
    usage: partnerUsage,
  }),
  example("PartnerStanding", PartnerStandingSchema, {
    canOpen: true,
    partner,
    usage: partnerUsage,
  }),
  example("OpenPartner", OpenPartnerSchema, { name: "Brightloop" }),
  example("PartnerChange", PartnerChangeSchema, {
    accentColor: "#1D4ED8",
    returnOrigins: ["https://app.example.com"],
  }),
  example("PartnerKey", PartnerKeySchema, partnerKey),
  example("NewPartnerKey", NewPartnerKeySchema, {
    expiresInDays: 365,
    name: "Production backend",
    permissions: ["channel:read", "post:create", "post:schedule"],
    scopes: ["workspaces:read", "workspaces:write"],
  }),
  example("CreatedPartnerKey", CreatedPartnerKeySchema, {
    key: "peal_partner_Vb2_synthetic_example_key",
    partnerKey,
  }),
  example("PartnerHealth", PartnerHealthSchema, {
    account: { overPlan: false },
    next: null,
    total: 6,
    workspaces: [
      {
        channels: { connected: 3, off: 0, toReconnect: 1 },
        externalId: "cust_4821",
        id: customerWorkspaceId,
        inbox: { unanswered: 2 },
        name: "Harbour Coffee",
        posts: {
          awaitingApproval: 1,
          failedLast7Days: 0,
          mayApprove: true,
          scheduledNext7Days: 5,
          unconfirmedLast7Days: 0,
        },
      },
    ],
  }),
  example("CustomerWorkspace", CustomerWorkspaceSchema, customerWorkspace),
  example("CustomerWorkspacePage", CustomerWorkspacePageSchema, {
    next: null,
    total: 6,
    workspaces: [customerWorkspace],
  }),
  example("NewCustomerWorkspace", NewCustomerWorkspaceSchema, {
    externalId: "cust_4821",
    name: "Harbour Coffee",
  }),
  example("CustomerWorkspaceChange", CustomerWorkspaceChangeSchema, {
    name: "Harbour Coffee Roasters",
  }),
  example("MovedChannel", MovedChannelSchema, {
    channel: {
      avatarUrl: "https://media.example.com/avatars/harbourcoffee.jpg",
      connection: null,
      displayName: "Harbour Coffee",
      handle: "@harbourcoffee@social.example.com",
      id: "019ae7d2-4f5a-7b6c-8d7e-9f0a1b2c3d4e",
      label: null,
      platform: "mastodon",
      status: { _tag: "active" },
      tokenExpiresAt: null,
    },
    postsLeft: 2,
  }),
  example("ChannelMove", ChannelMoveSchema, {
    toWorkspaceId: "3d6f9b2e-4a7c-4e1d-8f3b-5c7e9a1d3f6b",
  }),
];

/** Examples of the workspace components. */
export const workspaceExamples: readonly ComponentExample[] = [
  ...accountExamples,
  ...payloads.map(([name, value]) =>
    example(`Webhook${name}Payload`, WebhookPayloadSchema, value)
  ),
  example("WebhookEndpoint", WebhookEndpointSchema, endpoint),
  example("WebhookEndpointSecret", WebhookEndpointSecretSchema, {
    endpoint,
    secret: "whsec_synthetic_c2FtcGxlLXNpZ25pbmctc2VjcmV0",
  }),
  example("NewWebhookEndpoint", NewWebhookEndpointSchema, {
    description: "Order desk",
    eventTypes: ["post.published", "post.failed"],
    headers: [{ name: "X-Gateway-Token", value: "synthetic-gateway-token" }],
    url: "https://hooks.example.com/peal",
  }),
  example("WebhookEndpointChange", WebhookEndpointChangeSchema, {
    channelIds: [channelId],
    eventTypes: ["post.published", "post.failed", "post.unconfirmed"],
  }),
  example("WebhookRedeliveryRequest", WebhookRedeliveryRequestSchema, {
    deliveryIds: [deliveryId],
  }),
  example("WebhookDelivery", WebhookDeliverySchema, delivery),
  example("WebhookDeliveryPage", WebhookDeliveryPageSchema, {
    items: [delivery],
    nextCursor: null,
  }),
  example("WebhookBulkRedelivery", WebhookBulkRedeliverySchema, {
    redelivered: [pendingRedelivery],
    remaining: 0,
    skipped: [
      {
        deliveryId: "019ae4b8-2e3f-7a4b-9c5d-6e7f8a9b0c1d",
        reason: "alreadySent",
      },
    ],
  }),
];
