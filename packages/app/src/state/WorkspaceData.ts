import {
  AdAccountStatus,
  AdCampaignStatus,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  AttributionWindow,
  AttributionWindowSource,
  Iso4217Currency,
} from "@peal/shared/Ads";
import { MediaType, SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import { PlanTier, socialAccountLimit, XBillingMode } from "@peal/shared/Pricing";
import { TikTokPrivacyLevelSchema, YouTubePrivacySchema } from "@peal/shared/TargetOptions";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Query } from "effect/ui";
import { PublishedMetaTarget } from "./BoostTargets.ts";
import { moveDemoDatesToToday } from "./DemoDates.ts";
import { PreservedPostParts } from "./PreservedPostParts.ts";
import { ReviewContent } from "./ReviewContent.ts";
import { TargetOptionsByKey } from "./TargetSettings.ts";

export const ConnectionHealth = Schema.Literals(["connected", "expiringSoon", "reconnectRequired"]);
export type ConnectionHealth = typeof ConnectionHealth.Type;

export const SampleConnection = Schema.Struct({
  expiresInDays: Schema.NullOr(Schema.Finite),
  /** The network's own id for the account. */
  externalAccountId: Schema.optional(Schema.String),
  handle: Schema.String,
  health: ConnectionHealth,
  id: Schema.String,
  loginKind: Schema.optional(Schema.NullOr(SocialLoginKind)),
  name: Schema.String,
  /** Over the plan limit: connected, but not publishing. */
  paused: Schema.optional(Schema.Boolean),
  platform: SocialPlatform,
  xAnalyticsOptIn: Schema.Boolean,
});
export type SampleConnection = typeof SampleConnection.Type;

export const PostStatus = Schema.Literals([
  "draft",
  "inReview",
  "approved",
  "scheduled",
  "published",
  "failed",
]);
export type PostStatus = typeof PostStatus.Type;

export const TargetFirstComment = Schema.Struct({
  firstComment: Schema.String,
  platform: SocialPlatform,
  socialAccountId: Schema.String,
});
export type TargetFirstComment = typeof TargetFirstComment.Type;

export const ComposerTikTokOptions = Schema.Struct({
  allowComment: Schema.optional(Schema.Boolean),
  allowDuet: Schema.optional(Schema.Boolean),
  allowStitch: Schema.optional(Schema.Boolean),
  brandContent: Schema.optional(Schema.Boolean),
  brandOrganic: Schema.optional(Schema.Boolean),
  commercialContent: Schema.optional(Schema.Boolean),
  photoTitle: Schema.optional(Schema.String),
  privacyLevel: Schema.optional(Schema.Union([Schema.Literal(""), TikTokPrivacyLevelSchema])),
});
export type ComposerTikTokOptions = typeof ComposerTikTokOptions.Type;

export const ComposerThreadsOptions = Schema.Struct({
  locationId: Schema.optional(Schema.String),
  /** Known from the search only. Threads keeps the id, so a reopened post shows the id. */
  locationName: Schema.optional(Schema.String),
});
export type ComposerThreadsOptions = typeof ComposerThreadsOptions.Type;

export const ComposerYouTubeOptions = Schema.Struct({
  madeForKids: Schema.optional(Schema.Boolean),
  privacy: Schema.optional(YouTubePrivacySchema),
});
export type ComposerYouTubeOptions = typeof ComposerYouTubeOptions.Type;

/** What a network said about one account's copy of a post, when it wasn't a plain success. */
export const TargetDeliveryNote = Schema.Struct({
  accountId: Schema.String,
  /** Why it didn't go out. */
  failureReason: Schema.NullOr(Schema.String),
  platform: SocialPlatform,
  /** What went wrong after it went out, such as a first comment the network refused. */
  warnings: Schema.Array(Schema.String),
});
export type TargetDeliveryNote = typeof TargetDeliveryNote.Type;

export const SamplePost = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  canRetry: Schema.optional(Schema.Boolean),
  dayOfWeek: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  deliveryNotes: Schema.optional(Schema.Array(TargetDeliveryNote)),
  draftPreservedOnFailure: Schema.Boolean,
  failureReason: Schema.NullOr(Schema.String),
  firstComment: Schema.String,
  firstCommentSynced: Schema.optional(Schema.Boolean),
  id: Schema.String,
  instagramFormat: Schema.Literals(["feed", "reel", "story"]),
  linkedAdCampaignId: Schema.NullOr(Schema.String),
  /** Where the post is live, one address for each account it reached. */
  liveLinks: Schema.optional(
    Schema.Array(Schema.Struct({ platform: SocialPlatform, url: Schema.String })),
  ),
  liveVerified: Schema.Boolean,
  liveVerifiedNote: Schema.NullOr(Schema.String),
  mediaIds: Schema.Array(Schema.String),
  partsSynced: Schema.optional(Schema.Boolean),
  platforms: Schema.Array(SocialPlatform),
  preservedParts: Schema.optional(PreservedPostParts),
  publishedMetaTargets: Schema.optional(Schema.Array(PublishedMetaTarget)),
  /** Set while the post matches the server's copy; an approval needs it. */
  reviewContent: Schema.optional(ReviewContent),
  scheduledAt: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledAtLabel: Schema.String,
  sortOrder: Schema.Finite,
  status: PostStatus,
  targetFirstComments: Schema.optional(Schema.Array(TargetFirstComment)),
  targetIdByKey: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** Every network setting of each account, as saved. The composer shows only some of them. */
  targetOptionsByKey: Schema.optional(TargetOptionsByKey),
  text: Schema.String,
  threadFollowUp: Schema.String,
  threadsOptions: Schema.optional(ComposerThreadsOptions),
  tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
  tiktokOptions: Schema.optional(ComposerTikTokOptions),
  title: Schema.String,
  titleDerived: Schema.optional(Schema.Boolean),
  titleSynced: Schema.optional(Schema.Boolean),
  xOverrideText: Schema.String,
  xReplyRemoved: Schema.optional(Schema.Boolean),
  xThreadFollowUpOverride: Schema.optional(Schema.String),
  youtubeOptions: Schema.optional(ComposerYouTubeOptions),
});
export type SamplePost = typeof SamplePost.Type;

export const SampleMediaAsset = Schema.Struct({
  altText: Schema.String,
  /**
   * Set once a person edits `altText` in the media library: what each post with this file held then,
   * by post ID. A post that still holds it takes the edited text when it is next saved.
   */
  altTextReplaces: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  byteSize: Schema.Finite,
  contentType: MediaType,
  dimensions: Schema.String,
  durationLabel: Schema.NullOr(Schema.String),
  durationMs: Schema.optional(Schema.Finite),
  filename: Schema.String,
  height: Schema.optional(Schema.Finite),
  id: Schema.String,
  publicUrl: Schema.optional(Schema.String),
  width: Schema.optional(Schema.Finite),
  zeroRecompression: Schema.Boolean,
});
export type SampleMediaAsset = typeof SampleMediaAsset.Type;

export const SampleAdAccount = Schema.Struct({
  currency: Schema.NullOr(Iso4217Currency),
  currentMonthSpendCents: Schema.Finite,
  dailyBudgetCapCents: Schema.Finite,
  /** The ad network's own id for the account. */
  externalAccountId: Schema.optional(Schema.String),
  id: Schema.String,
  /** The Google Ads manager account it is reached through. */
  loginCustomerId: Schema.optional(Schema.String),
  max24hBudgetDeltaPct: Schema.optional(Schema.Finite),
  monthlySpendCeilingCents: Schema.Finite,
  name: Schema.String,
  network: AdNetwork,
  status: AdAccountStatus,
});
export type SampleAdAccount = typeof SampleAdAccount.Type;

export const SampleAdCampaign = Schema.Struct({
  adAccountId: Schema.String,
  attributionWindow: AttributionWindow,
  attributionWindowSource: Schema.optional(AttributionWindowSource),
  clicks: Schema.Finite,
  conversionAction: Schema.String,
  conversions: Schema.Finite,
  currency: Schema.optional(Iso4217Currency),
  dailyBudgetCents: Schema.optional(Schema.NullOr(Schema.Finite)),
  id: Schema.String,
  impressions: Schema.Finite,
  linkedPostId: Schema.NullOr(Schema.String),
  name: Schema.String,
  network: AdNetwork,
  spendCents: Schema.Finite,
  status: Schema.optional(Schema.NullOr(AdCampaignStatus)),
});
export type SampleAdCampaign = typeof SampleAdCampaign.Type;

export const SampleChangeProposal = Schema.Struct({
  adAccountId: Schema.String,
  campaignId: Schema.NullOr(Schema.String),
  /** Read from the ad network. Absent until Peal has read it, `0` without a daily budget. */
  currentDailyBudgetCents: Schema.optional(Schema.Finite),
  currentValue: Schema.String,
  /** Worked out by the server. Absent while it hasn't read the budget this depends on. */
  estimatedDailySpendDeltaCents: Schema.optional(Schema.Finite),
  /** Why the change failed, or why nobody knows whether it ran. */
  failureReason: Schema.optional(Schema.NullOr(Schema.String)),
  field: Schema.String,
  id: Schema.String,
  kind: AdChangeKind,
  /** Why the last rollback failed. The change itself still runs. */
  lastRollbackError: Schema.optional(Schema.NullOr(Schema.String)),
  linkedPostId: Schema.NullOr(Schema.String),
  network: AdNetwork,
  /** `null` for proposals made before Peal kept who sent them. */
  proposedByKind: Schema.NullOr(AdProposalActorKind),
  proposedByLabel: Schema.String,
  proposedDailyBudgetCents: Schema.Finite,
  proposedValue: Schema.String,
  rationale: Schema.String,
  status: AdChangeStatus,
  /** What the ad network calls the campaign. */
  targetName: Schema.optional(Schema.String),
  targetRef: Schema.String,
  verificationNote: Schema.NullOr(Schema.String),
});
export type SampleChangeProposal = typeof SampleChangeProposal.Type;

/** `null` when the network doesn't report the number, which is not the same as `0`. */
const ReportedCount = Schema.NullOr(Schema.Finite);

export const SampleOrganicMetric = Schema.Struct({
  clicks: Schema.optional(ReportedCount),
  comments: ReportedCount,
  impressions: ReportedCount,
  likes: ReportedCount,
  /** Tells apart the rows of one Peal post published to several accounts of a network. */
  metricKey: Schema.optional(Schema.String),
  origin: Schema.Literals(["peal", "native"]),
  permalink: Schema.optional(Schema.String),
  platform: SocialPlatform,
  postId: Schema.String,
  postTitle: Schema.String,
  /** The day it went out, or empty when the network didn't say. */
  publishedDate: Schema.String,
  quotes: Schema.optional(ReportedCount),
  reach: Schema.optional(ReportedCount),
  saves: Schema.optional(ReportedCount),
  shares: ReportedCount,
  views: ReportedCount,
});
export type SampleOrganicMetric = typeof SampleOrganicMetric.Type;

export const SampleTeamMember = Schema.Struct({
  email: Schema.String,
  id: Schema.String,
  name: Schema.String,
  role: Schema.Literals(["owner", "editor", "approver"]),
});
export type SampleTeamMember = typeof SampleTeamMember.Type;

export const SampleInvitation = Schema.Struct({
  email: Schema.String,
  id: Schema.String,
  role: Schema.Literals(["owner", "editor", "approver"]),
  /** Until when it can be accepted, as the invitations list says it. */
  validity: Schema.String,
});
export type SampleInvitation = typeof SampleInvitation.Type;

export const SampleInvoice = Schema.Struct({
  amountCents: Schema.Finite,
  date: Schema.String,
  id: Schema.String,
  period: Schema.String,
  status: Schema.Literals(["paid", "upcoming"]),
});
export type SampleInvoice = typeof SampleInvoice.Type;

export const SampleSamlConfig = Schema.Struct({
  acsUrl: Schema.String,
  certificate: Schema.optional(Schema.String),
  domain: Schema.String,
  domainVerified: Schema.optional(Schema.Boolean),
  enabled: Schema.Boolean,
  entityId: Schema.String,
  entryPoint: Schema.optional(Schema.String),
  issuer: Schema.optional(Schema.String),
  metadataUrl: Schema.String,
  verificationToken: Schema.optional(Schema.String),
});
export type SampleSamlConfig = typeof SampleSamlConfig.Type;

export const SampleScimConfig = Schema.Struct({
  enabled: Schema.Boolean,
  endpointUrl: Schema.String,
  lastSyncAt: Schema.String,
  syncedGroups: Schema.Finite,
  tokenPrefix: Schema.String,
});
export type SampleScimConfig = typeof SampleScimConfig.Type;

export const SampleAuditLog = Schema.Struct({
  action: Schema.String,
  actor: Schema.String,
  actorKind: Schema.Literals(["human", "agent", "system"]),
  category: Schema.Literals(["ads", "auth", "keys", "connections", "workspace"]),
  id: Schema.String,
  ip: Schema.String,
  target: Schema.String,
  timestamp: Schema.String,
});
export type SampleAuditLog = typeof SampleAuditLog.Type;

export const SampleApiKey = Schema.Struct({
  createdAt: Schema.String,
  id: Schema.String,
  lastUsedAt: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(Schema.String),
});
export type SampleApiKey = typeof SampleApiKey.Type;

export const SampleOAuthApp = Schema.Struct({
  clientId: Schema.String,
  createdAt: Schema.String,
  id: Schema.String,
  name: Schema.String,
  redirectUri: Schema.String,
  scopes: Schema.Array(Schema.String),
  status: Schema.Literals(["active", "revoked"]),
});
export type SampleOAuthApp = typeof SampleOAuthApp.Type;

export const SampleWebhookEndpoint = Schema.Struct({
  active: Schema.Boolean,
  events: Schema.Array(Schema.String),
  id: Schema.String,
  lastDeliveryStatus: Schema.String,
  /** Peal made a new secret but couldn't remove this endpoint, so it still gets events. */
  replaced: Schema.optional(Schema.Boolean),
  signingSecret: Schema.String,
  url: Schema.String,
});
export type SampleWebhookEndpoint = typeof SampleWebhookEndpoint.Type;

export const SampleDeveloperLog = Schema.Struct({
  endpoint: Schema.String,
  id: Schema.String,
  kind: Schema.Literals(["api", "webhook"]),
  latencyMs: Schema.Finite,
  method: Schema.String,
  requestSummary: Schema.String,
  responseSummary: Schema.String,
  statusCode: Schema.Finite,
  timestamp: Schema.String,
});
export type SampleDeveloperLog = typeof SampleDeveloperLog.Type;

export const SampleReviewDecision = Schema.Struct({
  comment: Schema.String,
  decidedAt: Schema.NullOr(Schema.String),
  decision: Schema.Literals(["pending", "approved", "changesRequested"]),
  postId: Schema.String,
  reviewerName: Schema.NullOr(Schema.String),
});
export type SampleReviewDecision = typeof SampleReviewDecision.Type;

export const SampleUserSession = Schema.Struct({
  current: Schema.Boolean,
  device: Schema.String,
  id: Schema.String,
  ip: Schema.String,
  lastActive: Schema.String,
  location: Schema.String,
});
export type SampleUserSession = typeof SampleUserSession.Type;

export const SampleNotificationPrefs = Schema.Struct({
  adProposals: Schema.Boolean,
  expiringTokens: Schema.Boolean,
  publishingFailures: Schema.Boolean,
  reviewDecisions: Schema.Boolean,
  weeklyDigest: Schema.Boolean,
});
export type SampleNotificationPrefs = typeof SampleNotificationPrefs.Type;

export const SampleAccountProfile = Schema.Struct({
  avatarInitials: Schema.String,
  defaultWorkspaceSlug: Schema.String,
  email: Schema.String,
  githubConnected: Schema.Boolean,
  githubHandle: Schema.String,
  googleConnected: Schema.Boolean,
  googleEmail: Schema.String,
  id: Schema.optional(Schema.String),
  mfaEnabled: Schema.Boolean,
  name: Schema.String,
  notifications: SampleNotificationPrefs,
  sessions: Schema.Array(SampleUserSession),
});
export type SampleAccountProfile = typeof SampleAccountProfile.Type;

export const SampleConnectLink = Schema.Struct({
  expiresAtLabel: Schema.String,
  id: Schema.String,
  label: Schema.String,
  maxUses: Schema.Finite,
  uses: Schema.Finite,
});
export type SampleConnectLink = typeof SampleConnectLink.Type;

export const SampleReviewBatchDecision = Schema.Struct({
  comment: Schema.NullOr(Schema.String),
  /** Only the start of the comment is here. The whole of it comes with the batch's details. */
  commentTruncated: Schema.optional(Schema.Boolean),
  decidedAt: Schema.String,
  decision: Schema.Literals(["approved", "changesRequested"]),
  /** The post changed after this answer, so it no longer counts. */
  outdated: Schema.Boolean,
  postId: Schema.String,
  reviewerName: Schema.String,
  revision: Schema.optional(Schema.Finite),
});
export type SampleReviewBatchDecision = typeof SampleReviewBatchDecision.Type;

export const SampleReviewBatchSummary = Schema.Struct({
  /** Absent when the list doesn't hold every answer, so nothing claims there are none. */
  approvedCount: Schema.optional(Schema.Finite),
  changesRequestedCount: Schema.optional(Schema.Finite),
  decidedCount: Schema.Finite,
  decisions: Schema.optional(Schema.Array(SampleReviewBatchDecision)),
  expiresAtLabel: Schema.String,
  id: Schema.String,
  postCount: Schema.Finite,
  postIds: Schema.optional(Schema.Array(Schema.String)),
  status: Schema.Literals(["open", "completed", "revoked"]),
  title: Schema.String,
});
export type SampleReviewBatchSummary = typeof SampleReviewBatchSummary.Type;

export const SampleQueueSlot = Schema.Struct({
  dayOfWeek: Schema.Int,
  time: Schema.String,
});
export type SampleQueueSlot = typeof SampleQueueSlot.Type;

export const WorkspaceHydrationSection = Schema.Literals([
  "members",
  "connections",
  "reviews",
  "keys",
  "posts",
  "ads",
  "analytics",
  "entitlements",
  "queueSlots",
  "webhooks",
  "byoXApp",
  "enterprise",
  "media",
]);
export type WorkspaceHydrationSection = typeof WorkspaceHydrationSection.Type;

export const SampleWorkspace = Schema.Struct({
  adAccounts: Schema.Array(SampleAdAccount),
  adCampaigns: Schema.Array(SampleAdCampaign),
  apiKeys: Schema.Array(SampleApiKey),
  auditLogs: Schema.Array(SampleAuditLog),
  billingCancelled: Schema.Boolean,
  /** A renewal payment failed, and Stripe is still trying to collect it. */
  billingOverdue: Schema.optional(Schema.Boolean),
  billingPeriodEnd: Schema.optional(Schema.NullOr(Schema.String)),
  byoXAppClientId: Schema.optional(Schema.NullOr(Schema.String)),
  byoXAppConfigured: Schema.optional(Schema.Boolean),
  byoXConnectionsOnOtherClient: Schema.optional(Schema.Finite),
  cardOnFile: Schema.NullOr(Schema.String),
  changeProposals: Schema.Array(SampleChangeProposal),
  /** The plan was bought with a tax ID, so the consumer right of withdrawal doesn't apply. */
  boughtAsBusiness: Schema.optional(Schema.Boolean),
  clientConnectLink: Schema.String,
  connectLinks: Schema.optional(Schema.Array(SampleConnectLink)),
  connections: Schema.Array(SampleConnection),
  developerLogs: Schema.Array(SampleDeveloperLog),
  /** The owner's older Free workspace uses the Free allowance, so this one can't use accounts. */
  freeAllowanceTaken: Schema.optional(Schema.Boolean),
  id: Schema.String,
  invitations: Schema.Array(SampleInvitation),
  invoices: Schema.Array(SampleInvoice),
  logoColor: Schema.String,
  logoInitials: Schema.String,
  mediaAssets: Schema.Array(SampleMediaAsset),
  mediaSynced: Schema.optional(Schema.Boolean),
  members: Schema.Array(SampleTeamMember),
  name: Schema.String,
  oauthApps: Schema.Array(SampleOAuthApp),
  organicMetrics: Schema.Array(SampleOrganicMetric),
  planTier: PlanTier,
  posts: Schema.Array(SamplePost),
  postsSynced: Schema.optional(Schema.Boolean),
  queueSlots: Schema.optional(Schema.Array(SampleQueueSlot)),
  queueSlotsSynced: Schema.optional(Schema.Boolean),
  reviewBatches: Schema.optional(Schema.Array(SampleReviewBatchSummary)),
  reviewDecisions: Schema.Array(SampleReviewDecision),
  /** Files that posts in review use and `mediaAssets` left out. */
  reviewMedia: Schema.optional(Schema.Array(SampleMediaAsset)),
  reviewShareLink: Schema.String,
  samlSso: SampleSamlConfig,
  sampleDataActive: Schema.Boolean,
  scim: SampleScimConfig,
  /** Which parts the server has answered for. Absent on sample data, which has nothing to load. */
  sections: Schema.optional(
    Schema.Struct({
      failed: Schema.Array(WorkspaceHydrationSection),
      loaded: Schema.Array(WorkspaceHydrationSection),
    }),
  ),
  slug: Schema.String,
  summaryOnly: Schema.optional(Schema.Boolean),
  timezone: Schema.String,
  webhooks: Schema.Array(SampleWebhookEndpoint),
  webhooksSynced: Schema.optional(Schema.Boolean),
  xBillingMode: XBillingMode,
  xMonthlyCapCents: Schema.Finite,
  xPostsUsedThisMonth: Schema.Finite,
});
export type SampleWorkspace = typeof SampleWorkspace.Type;

const activeConnectionsCache = new WeakMap<
  readonly SampleConnection[],
  readonly SampleConnection[]
>();

/** Accounts that can publish: every connection except the ones paused by the plan limit. */
export const activeConnections = (
  workspace: Pick<SampleWorkspace, "connections">,
): readonly SampleConnection[] => {
  const cached = activeConnectionsCache.get(workspace.connections);
  if (cached !== undefined) {
    return cached;
  }

  const active = workspace.connections.filter((connection) => connection.paused !== true);
  activeConnectionsCache.set(workspace.connections, active);

  return active;
};

/** How many accounts this workspace could use on a plan, or `null` for no limit. */
export const accountLimitOnPlan = (
  workspace: Pick<SampleWorkspace, "freeAllowanceTaken">,
  tier: PlanTier,
): number | null =>
  socialAccountLimit({
    billingEnabled: tier !== "selfHosted",
    freeAllowanceTaken: workspace.freeAllowanceTaken,
    tier,
  });

export const WorkspaceSnapshot = Schema.Struct({
  account: SampleAccountProfile,
  activeWorkspaceId: Schema.String,
  workspaces: Schema.Array(SampleWorkspace),
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

export const makeInitialWorkspaceSnapshot = (): WorkspaceSnapshot => ({
  account: {
    avatarInitials: "MC",
    defaultWorkspaceSlug: "northstar",
    email: "maya@northstar.example",
    githubConnected: true,
    githubHandle: "@mayachen-dev",
    googleConnected: true,
    googleEmail: "maya@northstar.example",
    id: "user_demo",
    mfaEnabled: true,
    name: "Maya Chen",
    notifications: {
      adProposals: true,
      expiringTokens: true,
      publishingFailures: true,
      reviewDecisions: true,
      weeklyDigest: false,
    },
    sessions: [
      {
        current: true,
        device: "MacBook Pro · Chrome 134",
        id: "sess_mac_chrome",
        ip: "198.51.100.14",
        lastActive: "Active now",
        location: "New York, US",
      },
      {
        current: false,
        device: "iPhone 16 Pro · Safari",
        id: "sess_iphone_safari",
        ip: "198.51.100.42",
        lastActive: "2 hours ago",
        location: "New York, US",
      },
      {
        current: false,
        device: "Peal CLI · macOS arm64",
        id: "sess_cli_local",
        ip: "203.0.113.19",
        lastActive: "Yesterday",
        location: "Brooklyn, US",
      },
    ],
  },
  activeWorkspaceId: "ws_northstar",
  workspaces: [
    {
      adAccounts: [
        {
          currency: "USD",
          currentMonthSpendCents: 184_000,
          dailyBudgetCapCents: 25_000,
          id: "ad_meta_northstar",
          monthlySpendCeilingCents: 500_000,
          name: "Northstar Meta Ads (US)",
          network: "meta",
          status: "writesApproved",
        },
        {
          currency: "USD",
          currentMonthSpendCents: 92_500,
          dailyBudgetCapCents: 15_000,
          id: "ad_google_northstar",
          monthlySpendCeilingCents: 300_000,
          name: "Northstar Google Search (US)",
          network: "google",
          status: "connectedReadOnly",
        },
      ],
      adCampaigns: [
        {
          adAccountId: "ad_meta_northstar",
          attributionWindow: "1d_view_7d_click",
          clicks: 1420,
          conversionAction: "demo_booked",
          conversions: 48,
          currency: "USD",
          dailyBudgetCents: 12_000,
          id: "cmp_meta_launch",
          impressions: 84_300,
          linkedPostId: "post_release_video",
          name: "Q4 Warehouse Bot Demo — Reels Boost",
          network: "meta",
          spendCents: 112_000,
          status: "active",
        },
        {
          adAccountId: "ad_google_northstar",
          attributionWindow: "30d_click",
          clicks: 890,
          conversionAction: "trial_started",
          conversions: 61,
          currency: "USD",
          dailyBudgetCents: 9500,
          id: "cmp_google_search",
          impressions: 31_900,
          linkedPostId: null,
          name: "Autonomous Pallet Loader — Exact Search",
          network: "google",
          spendCents: 92_500,
          status: "active",
        },
      ],
      apiKeys: [
        {
          createdAt: "Dec 2, 2026",
          id: "key_mcp_claude",
          lastUsedAt: "4 min ago",
          name: "Claude Desktop MCP",
          prefix: "peal_live_8a9f",
          scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
        },
        {
          createdAt: "Dec 8, 2026",
          id: "key_ci_cli",
          lastUsedAt: "2 hours ago",
          name: "Release Changelog CLI",
          prefix: "peal_live_3c12",
          scopes: ["workspace:read", "workspace:publish"],
        },
      ],
      auditLogs: [
        {
          action: "ads.change_proposed",
          actor: "Claude MCP (ads:propose)",
          actorKind: "agent",
          category: "ads",
          id: "aud_01",
          ip: "203.0.113.88",
          target: "chg_meta_boost_01 ($120 → $160/day)",
          timestamp: "Dec 16, 2026 · 09:12 AM",
        },
        {
          action: "ads.write_guard_enabled",
          actor: "Maya Chen",
          actorKind: "human",
          category: "ads",
          id: "aud_02",
          ip: "198.51.100.14",
          target: "Northstar Meta Ads (US) · $5,000/mo ceiling",
          timestamp: "Dec 15, 2026 · 04:41 PM",
        },
        {
          action: "connection.token_expiring_alert",
          actor: "Peal Scheduler",
          actorKind: "system",
          category: "connections",
          id: "aud_03",
          ip: "internal",
          target: "Northstar TikTok (@northstarbots · 3d left)",
          timestamp: "Dec 15, 2026 · 08:00 AM",
        },
        {
          action: "api_key.created",
          actor: "Maya Chen",
          actorKind: "human",
          category: "keys",
          id: "aud_04",
          ip: "198.51.100.14",
          target: "Release Changelog CLI (peal_live_3c12)",
          timestamp: "Dec 08, 2026 · 11:25 AM",
        },
      ],
      billingCancelled: false,
      cardOnFile: "Visa ending in 4242",
      changeProposals: [
        {
          adAccountId: "ad_meta_northstar",
          campaignId: "cmp_meta_launch",
          currentDailyBudgetCents: 12_000,
          currentValue: "$120/day",
          estimatedDailySpendDeltaCents: 4000,
          field: "dailyBudget",
          id: "chg_meta_boost_01",
          kind: "updateBudget",
          linkedPostId: "post_release_video",
          network: "meta",
          proposedByKind: "agent",
          proposedByLabel: "Claude MCP (ads:propose)",
          proposedDailyBudgetCents: 16_000,
          proposedValue: "$160/day",
          rationale:
            "7d-click demo_booked CPA dropped 24% week-over-week on the linked Reels video while staying well under the $250/day cap and $5,000/mo ceiling.",
          status: "pendingApproval",
          targetRef: "Q4 Warehouse Bot Demo — Reels Boost",
          verificationNote: null,
        },
        {
          adAccountId: "ad_google_northstar",
          campaignId: "cmp_google_search",
          currentValue: "No negative match",
          estimatedDailySpendDeltaCents: 0,
          field: "negativeKeyword",
          id: "chg_google_neg_02",
          kind: "addNegativeKeyword",
          linkedPostId: null,
          network: "google",
          proposedByKind: "member",
          proposedByLabel: "Elena Vance (Editor)",
          proposedDailyBudgetCents: 0,
          proposedValue: "toy robot",
          rationale:
            "Eliminate consumer hobbyist search terms spending $18/day with 0 trial_started conversions over the last 14 days.",
          status: "pendingApproval",
          targetRef: "Autonomous Pallet Loader — Exact Search",
          verificationNote: null,
        },
      ],
      clientConnectLink: "https://app.peal.social/connect/tok_northstar_q4_client",
      connectLinks: [
        {
          expiresAtLabel: "Dec 31, 2026",
          id: "clink_northstar_q4",
          label: "Northstar Q4 Client Onboarding",
          maxUses: 10,
          uses: 3,
        },
      ],
      connections: [
        {
          expiresInDays: 52,
          handle: "@northstar-robotics",
          health: "connected",
          id: "conn_linkedin",
          loginKind: "linkedinPage",
          name: "Northstar Robotics (Page)",
          platform: "linkedin",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: null,
          handle: "@northstarbots",
          health: "connected",
          id: "conn_x",
          name: "Northstar Robotics",
          platform: "x",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 44,
          handle: "@northstar.bots",
          health: "connected",
          id: "conn_instagram",
          name: "Northstar Robotics IG",
          platform: "instagram",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 44,
          handle: "NorthstarRoboticsHQ",
          health: "connected",
          id: "conn_facebook",
          name: "Northstar Robotics FB",
          platform: "facebook",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 3,
          handle: "@northstarbots",
          health: "expiringSoon",
          id: "conn_tiktok",
          name: "Northstar TikTok",
          platform: "tiktok",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 90,
          handle: "@NorthstarRobotics",
          health: "connected",
          id: "conn_youtube",
          name: "Northstar YouTube",
          platform: "youtube",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 41,
          handle: "@northstar.bots",
          health: "connected",
          id: "conn_threads",
          name: "Northstar Threads",
          platform: "threads",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: null,
          handle: "northstar.bsky.social",
          health: "connected",
          id: "conn_bluesky",
          name: "Northstar Bluesky",
          platform: "bluesky",
          xAnalyticsOptIn: false,
        },
      ],
      developerLogs: [
        {
          endpoint: "/v1/CreatePost",
          id: "log_01",
          kind: "api",
          latencyMs: 84,
          method: "POST",
          requestSummary: '{"workspaceId":"ws_northstar","platforms":["linkedin","x","bluesky"]}',
          responseSummary:
            '{"receipt":{"id":"post_launch_carousel","revision":4},"status":"scheduled"}',
          statusCode: 200,
          timestamp: "Dec 16 · 09:28:12",
        },
        {
          endpoint: "https://hooks.northstar.example/peal-events",
          id: "log_02",
          kind: "webhook",
          latencyMs: 142,
          method: "post.published",
          requestSummary: '{"type":"post.published","postId":"post_release_video","verified":true}',
          responseSummary: '{"received":true,"signature":"v1,HMAC-SHA256 verified"}',
          statusCode: 200,
          timestamp: "Dec 12 · 10:05:04",
        },
        {
          endpoint: "/v1/ApproveAdChange",
          id: "log_03",
          kind: "api",
          latencyMs: 26,
          method: "POST",
          requestSummary: '{"proposalId":"chg_meta_boost_01","actor":"agent_key_8a9f"}',
          responseSummary:
            '{"error":"HumanSessionRequired","message":"Ad approvals require an authenticated owner session."}',
          statusCode: 403,
          timestamp: "Dec 16 · 09:13:02",
        },
        {
          endpoint: "https://hooks.northstar.example/peal-events",
          id: "log_04",
          kind: "webhook",
          latencyMs: 318,
          method: "post.failed",
          requestSummary: '{"type":"post.failed","postId":"post_fb_retry","draftPreserved":true}',
          responseSummary: '{"received":true,"alertDispatched":true}',
          statusCode: 200,
          timestamp: "Dec 15 · 14:16:08",
        },
      ],
      id: "ws_northstar",
      invitations: [
        {
          email: "priya@northstar.example",
          id: "inv_priya",
          role: "editor",
          validity: "Expires Mon, Dec 28 · 09:00",
        },
      ],
      invoices: [
        {
          amountCents: 4900,
          date: "Dec 1, 2026",
          id: "inv_2026_12",
          period: "Dec 2026 · Agency",
          status: "paid",
        },
        {
          amountCents: 4900,
          date: "Nov 1, 2026",
          id: "inv_2026_11",
          period: "Nov 2026 · Agency",
          status: "paid",
        },
      ],
      logoColor: "bg-[#415eee]",
      logoInitials: "NR",
      mediaAssets: [
        {
          altText: "Autonomous pallet loader navigating aisle 4 during overnight shift",
          byteSize: 28_400_000,
          contentType: "video/mp4",
          dimensions: "1080×1920 (9:16)",
          durationLabel: "0:42",
          durationMs: 42_000,
          filename: "warehouse-reel-v3-original.mp4",
          height: 1920,
          id: "med_reel_01",
          width: 1080,
          zeroRecompression: true,
        },
        {
          altText: "Four-slide architecture breakdown showing latency drop from 420ms to 38ms",
          byteSize: 4_120_000,
          contentType: "application/pdf",
          dimensions: "1920×1080 · 4 pages",
          durationLabel: null,
          filename: "q4-benchmark-carousel.pdf",
          height: 1080,
          id: "med_pdf_02",
          width: 1920,
          zeroRecompression: true,
        },
        {
          altText: "Close-up photo of lidar sensor enclosure in bright daylight",
          byteSize: 1_650_000,
          contentType: "image/jpeg",
          dimensions: "1080×1350 (4:5)",
          durationLabel: null,
          filename: "lidar-enclosure-4x5.jpg",
          height: 1350,
          id: "med_img_03",
          width: 1080,
          zeroRecompression: true,
        },
      ],
      members: [
        {
          email: "maya@northstar.example",
          id: "mem_maya",
          name: "Maya Chen",
          role: "owner",
        },
        {
          email: "elena@northstar.example",
          id: "mem_elena",
          name: "Elena Vance",
          role: "editor",
        },
        {
          email: "marcus@northstar.example",
          id: "mem_marcus",
          name: "Marcus Reid",
          role: "approver",
        },
      ],
      name: "Northstar Robotics",
      oauthApps: [
        {
          clientId: "peal_oauth_claude_91c2",
          createdAt: "Dec 1, 2026",
          id: "oauth_claude",
          name: "Claude Desktop (MCP OAuth 2.1)",
          redirectUri: "https://claude.ai/api/mcp/auth_callback",
          scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
          status: "active",
        },
        {
          clientId: "peal_oauth_ops_4f0b",
          createdAt: "Nov 18, 2026",
          id: "oauth_internal",
          name: "Northstar CMS Sync",
          redirectUri: "https://cms.northstar.example/oauth/callback",
          scopes: ["workspace:read", "workspace:write", "workspace:publish"],
          status: "active",
        },
      ],
      organicMetrics: [
        {
          comments: 29,
          impressions: 18_420,
          likes: 645,
          origin: "peal",
          platform: "linkedin",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 84,
          views: 312,
        },
        {
          comments: 41,
          impressions: 42_900,
          likes: 1890,
          origin: "peal",
          platform: "instagram",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 215,
          views: 198,
        },
        {
          comments: 17,
          impressions: 11_300,
          likes: 410,
          origin: "native",
          platform: "youtube",
          postId: "post_native_ama",
          postTitle: "Field Calibration Live Q&A (posted natively)",
          publishedDate: "Dec 10, 2026",
          shares: 38,
          views: 94,
        },
        {
          comments: 12,
          impressions: 6_250,
          likes: 205,
          origin: "peal",
          platform: "bluesky",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 52,
          views: 67,
        },
      ],
      planTier: "agency",
      posts: [
        {
          dayOfWeek: "Wed",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Full benchmark PDF & methodology notes in the comments below.",
          id: "post_launch_carousel",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_pdf_02"],
          platforms: ["linkedin", "x", "bluesky", "threads"],
          scheduledAt: "2026-12-16T14:30:00.000Z",
          scheduledAtLabel: "Wed, Dec 16 · 09:30",
          sortOrder: 1_797_431_400_000,
          status: "scheduled",
          text: "We cut warehouse vision latency from 420ms to 38ms across 14 live sites without swapping hardware. Four architecture lessons from Q4:",
          threadFollowUp:
            "2/ Moving frame batching onto the edge node eliminated 81% of tail spikes during shift changes.",
          tiktokMode: "directPost",
          title: "Q4 Vision Latency Benchmarks",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Thu",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment:
            "Shot on site in Ohio — original 4K bytes uploaded with zero re-compression.",
          id: "post_story_reel",
          instagramFormat: "story",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_reel_01"],
          platforms: ["instagram", "tiktok"],
          scheduledAt: "2026-12-17T17:00:00.000Z",
          scheduledAtLabel: "Thu, Dec 17 · 12:00",
          sortOrder: 1_797_526_800_000,
          status: "inReview",
          text: "Behind the scenes: 60 seconds with the overnight pallet fleet running autonomously.",
          threadFollowUp: "",
          tiktokMode: "draftInbox",
          title: "Overnight Fleet Story + TikTok Draft",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Tue",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Watch the full uncut calibration walkthrough on YouTube.",
          id: "post_release_video",
          instagramFormat: "reel",
          linkedAdCampaignId: "cmp_meta_launch",
          liveVerified: true,
          liveVerifiedNote: "Verified public 5 min after publish",
          mediaIds: ["med_reel_01"],
          platforms: ["instagram", "youtube", "bluesky", "linkedin"],
          publishedMetaTargets: [
            {
              platform: "instagram",
              platformAccountId: "17841400000000001",
              platformPostId: "18000000000000001",
              socialAccountId: "conn_instagram",
            },
          ],
          scheduledAt: "2026-12-15T15:00:00.000Z",
          scheduledAtLabel: "Tue, Dec 15 · 10:00",
          sortOrder: 1_797_346_800_000,
          status: "published",
          text: "v2.4 Warehouse Autonomy Walkthrough: watch a single operator supervise 18 active units with zero manual handoffs.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "v2.4 Warehouse Autonomy Walkthrough",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Sat",
          draftPreservedOnFailure: true,
          failureReason: "Facebook rate limit (code 32). Draft preserved.",
          firstComment: "",
          id: "post_fb_retry",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_img_03"],
          platforms: ["facebook"],
          scheduledAt: "2026-12-19T19:15:00.000Z",
          scheduledAtLabel: "Sat, Dec 19 · 14:15",
          sortOrder: 1_797_707_700_000,
          status: "failed",
          text: "Meet the weather-sealed LiDAR housing engineered for sub-zero cold storage docks.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Cold-Storage LiDAR Housing Launch",
          xOverrideText: "",
        },
      ],
      queueSlots: [
        { dayOfWeek: 1, time: "09:00" },
        { dayOfWeek: 3, time: "12:00" },
        { dayOfWeek: 5, time: "14:15" },
      ],
      reviewBatches: [
        {
          decidedCount: 0,
          expiresAtLabel: "Dec 23, 2026",
          id: "rev_wk_dec15_northstar",
          postCount: 1,
          status: "open",
          title: "Northstar Robotics — Week of Dec 15",
        },
      ],
      reviewDecisions: [
        {
          comment: "",
          decidedAt: null,
          decision: "pending",
          postId: "post_launch_carousel",
          reviewerName: null,
        },
        {
          comment: "",
          decidedAt: null,
          decision: "pending",
          postId: "post_story_reel",
          reviewerName: null,
        },
      ],
      reviewShareLink: "https://app.peal.social/review/wk_dec15_northstar",
      samlSso: {
        acsUrl: "https://api.peal.social/api/auth/sso/saml2/sp/acs/peal_ws_northstar",
        certificate: "",
        domain: "northstar.example",
        domainVerified: true,
        enabled: true,
        entityId: "https://api.peal.social/api/auth/sso/saml2/sp/peal_ws_northstar",
        entryPoint: "https://idp.northstar.example/app/peal/sso/saml",
        issuer: "https://idp.northstar.example/app/peal",
        metadataUrl: "https://idp.northstar.example/app/peal/sso/saml/metadata",
        verificationToken: "",
      },
      sampleDataActive: true,
      scim: {
        enabled: true,
        endpointUrl: "https://api.peal.social/api/auth/scim/v2",
        lastSyncAt: "18 min ago",
        syncedGroups: 3,
        tokenPrefix: "peal_scim_7e2a",
      },
      slug: "northstar",
      timezone: "America/New_York",
      webhooks: [
        {
          active: true,
          events: ["post.published", "post.failed", "social_account.reconnect_required"],
          id: "wh_ops_slack",
          lastDeliveryStatus: "200 OK · 142 ms",
          signingSecret: "whsec_demo_example_only",
          url: "https://hooks.northstar.example/peal-events",
        },
      ],
      xBillingMode: "includedAllowance",
      xMonthlyCapCents: 2500,
      xPostsUsedThisMonth: 118,
    },
    {
      adAccounts: [],
      adCampaigns: [],
      apiKeys: [
        {
          createdAt: "Dec 11, 2026",
          id: "key_personal_mcp",
          lastUsedAt: "1 day ago",
          name: "Cursor Agent MCP",
          prefix: "peal_live_9d41",
          scopes: ["workspace:read", "workspace:write"],
        },
      ],
      auditLogs: [
        {
          action: "workspace.created",
          actor: "Maya Chen",
          actorKind: "human",
          category: "workspace",
          id: "aud_c_01",
          ip: "198.51.100.14",
          target: "Personal Creator (personal)",
          timestamp: "Dec 10, 2026 · 06:15 PM",
        },
      ],
      billingCancelled: false,
      cardOnFile: null,
      changeProposals: [],
      clientConnectLink: "https://app.peal.social/connect/tok_creator_invite",
      connections: [
        {
          expiresInDays: null,
          handle: "@maya.builds",
          health: "connected",
          id: "conn_creator_bsky",
          name: "Maya Builds (Bluesky)",
          platform: "bluesky",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 55,
          handle: "@maya-chen",
          health: "connected",
          id: "conn_creator_li",
          loginKind: "linkedinProfile",
          name: "Maya Chen (Personal)",
          platform: "linkedin",
          xAnalyticsOptIn: false,
        },
      ],
      developerLogs: [
        {
          endpoint: "/v1/CreatePost",
          id: "log_c_01",
          kind: "api",
          latencyMs: 61,
          method: "POST",
          requestSummary: '{"workspaceId":"ws_creator","platforms":["linkedin","bluesky"]}',
          responseSummary: '{"receipt":{"id":"post_solo_draft","revision":1},"status":"scheduled"}',
          statusCode: 200,
          timestamp: "Dec 15 · 10:44:10",
        },
      ],
      id: "ws_creator",
      invitations: [],
      invoices: [],
      logoColor: "bg-[#9278f5]",
      logoInitials: "PC",
      mediaAssets: [],
      members: [
        {
          email: "maya@northstar.example",
          id: "mem_maya_solo",
          name: "Maya Chen",
          role: "owner",
        },
      ],
      name: "Personal Creator",
      oauthApps: [],
      organicMetrics: [],
      planTier: "free",
      posts: [
        {
          dayOfWeek: "Tue",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "",
          id: "post_solo_draft",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: [],
          platforms: ["linkedin", "bluesky"],
          scheduledAt: "2026-12-15T19:00:00.000Z",
          scheduledAtLabel: "Tue, Dec 15 · 11:00",
          sortOrder: 1_797_361_200_000,
          status: "scheduled",
          text: "Shipping notes from rebuilding our publishing pipeline on Effect 4 and zero-compression media uploads.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Effect 4 Publishing Notes",
          xOverrideText: "",
        },
      ],
      queueSlots: [
        { dayOfWeek: 1, time: "09:00" },
        { dayOfWeek: 3, time: "12:00" },
        { dayOfWeek: 5, time: "14:15" },
      ],
      reviewBatches: [
        {
          decidedCount: 0,
          expiresAtLabel: "Dec 23, 2026",
          id: "rev_wk_dec15_northstar",
          postCount: 1,
          status: "open",
          title: "Northstar Robotics — Week of Dec 15",
        },
      ],
      reviewDecisions: [],
      reviewShareLink: "https://app.peal.social/review/wk_dec15_creator",
      samlSso: {
        acsUrl: "https://api.peal.social/api/auth/sso/saml2/sp/acs/peal_ws_creator",
        certificate: "",
        domain: "",
        domainVerified: false,
        enabled: false,
        entityId: "https://api.peal.social/api/auth/sso/saml2/sp/peal_ws_creator",
        entryPoint: "",
        issuer: "",
        metadataUrl: "",
        verificationToken: "",
      },
      sampleDataActive: true,
      scim: {
        enabled: false,
        endpointUrl: "https://api.peal.social/api/auth/scim/v2",
        lastSyncAt: "Never",
        syncedGroups: 0,
        tokenPrefix: "",
      },
      slug: "personal",
      timezone: "America/Los_Angeles",
      webhooks: [],
      xBillingMode: "includedAllowance",
      xMonthlyCapCents: 0,
      xPostsUsedThisMonth: 0,
    },
  ],
});

export const stripTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value.codePointAt(end - 1) === 0x2f) {
    end -= 1;
  }
  return value.slice(0, end);
};

/**
 * Creates a clean, empty production workspace record containing zero demo/sample fixtures.
 */
export const makeEmptyWorkspaceRecord = (input?: {
  readonly apiBase?: string;
  readonly billingEnabled?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly slug?: string;
  readonly timezone?: string;
}): SampleWorkspace => {
  const id = input?.id ?? "";
  const slug = input?.slug ?? (id.length > 0 ? id : "workspace");
  const name = input?.name ?? "Workspace";
  const apiBase = stripTrailingSlashes(input?.apiBase ?? "");
  const providerId = id.length > 0 ? `peal_${id}` : "peal_workspace";

  return {
    adAccounts: [],
    adCampaigns: [],
    apiKeys: [],
    auditLogs: [],
    billingCancelled: false,
    byoXAppClientId: null,
    cardOnFile: null,
    changeProposals: [],
    clientConnectLink: "",
    connectLinks: [],
    connections: [],
    developerLogs: [],
    id,
    invitations: [],
    invoices: [],
    logoColor: "bg-[#415eee]",
    logoInitials:
      name
        .trim()
        .split(/\s+/u)
        .filter((part) => part.length > 0)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("") || "WS",
    mediaAssets: [],
    members: [],
    name,
    oauthApps: [],
    organicMetrics: [],
    planTier: input?.billingEnabled === false ? "selfHosted" : "free",
    posts: [],
    queueSlots: [],
    reviewBatches: [],
    reviewDecisions: [],
    reviewShareLink: "",
    samlSso: {
      acsUrl: `${apiBase}/api/auth/sso/saml2/sp/acs/${providerId}`,
      certificate: "",
      domain: "",
      domainVerified: false,
      enabled: false,
      entityId: `${apiBase}/api/auth/sso/saml2/sp/${providerId}`,
      entryPoint: "",
      issuer: "",
      metadataUrl: "",
      verificationToken: "",
    },
    sampleDataActive: false,
    scim: {
      enabled: false,
      endpointUrl: `${apiBase}/api/auth/scim/v2`,
      lastSyncAt: "Never synced",
      syncedGroups: 0,
      tokenPrefix: "",
    },
    sections: { failed: [], loaded: [] },
    slug,
    timezone: input?.timezone ?? "UTC",
    webhooks: [],
    xBillingMode: "includedAllowance",
    xMonthlyCapCents: 0,
    xPostsUsedThisMonth: 0,
  };
};

/**
 * Creates a clean production initial snapshot containing ZERO Northstar Robotics demo fixtures
 * or hardcoded personal identifiers. Used for all live authenticated/unauthenticated production routes.
 */
export const makeEmptyWorkspaceSnapshot = (input?: {
  readonly email?: string;
  readonly id?: string;
  readonly name?: string;
  readonly workspaceId?: string;
  readonly workspaceName?: string;
  readonly workspaceSlug?: string;
}): WorkspaceSnapshot => {
  const hasExplicitWorkspace =
    input?.workspaceId !== undefined && input.workspaceId.trim().length > 0;
  const workspace = hasExplicitWorkspace
    ? makeEmptyWorkspaceRecord({
        id: input.workspaceId,
        ...(input.workspaceName !== undefined ? { name: input.workspaceName } : {}),
        ...(input.workspaceSlug !== undefined ? { slug: input.workspaceSlug } : {}),
      })
    : null;
  const displayName = input?.name ?? "";
  const initials =
    displayName.trim().length > 0 ? displayName.trim().slice(0, 2).toUpperCase() : "P";

  return {
    account: {
      avatarInitials: initials,
      defaultWorkspaceSlug: workspace?.slug ?? "",
      email: input?.email ?? "",
      githubConnected: false,
      githubHandle: "",
      googleConnected: false,
      googleEmail: "",
      id: input?.id ?? "",
      mfaEnabled: false,
      name: displayName,
      notifications: {
        adProposals: true,
        expiringTokens: true,
        publishingFailures: true,
        reviewDecisions: true,
        weeklyDigest: false,
      },
      sessions: [],
    },
    activeWorkspaceId: workspace?.id ?? "",
    workspaces: workspace !== null ? [workspace] : [],
  };
};

/**
 * Isolated interactive `/demo` sandbox snapshot (Northstar Robotics) with slug `"demo"`
 * so every internal link stays safely inside `/demo/*` with zero backend mutations.
 * Its dates follow the current day, or the day of `nowMs`.
 */
export const makeDemoWorkspaceSnapshot = (nowMs?: number): WorkspaceSnapshot => {
  const base = makeInitialWorkspaceSnapshot();
  const primary = base.workspaces[0];

  if (primary === undefined) {
    return base;
  }

  const demoPrimary: SampleWorkspace = {
    ...moveDemoDatesToToday(primary, nowMs ?? Effect.runSync(Clock.currentTimeMillis)),
    id: "ws_demo",
    slug: "demo",
  };

  return {
    ...base,
    account: {
      ...base.account,
      defaultWorkspaceSlug: "demo",
      id: "user_demo",
    },
    activeWorkspaceId: "ws_demo",
    workspaces: [demoPrimary],
  };
};

/**
 * Persisted Effect UI query for the active workspace snapshot.
 * Automatically restores stale data from user+workspace-scoped `localStorage` via `QueryPersistence.layerKvs`.
 */
export class WorkspaceSnapshotQuery extends Query.Service<WorkspaceSnapshotQuery>()(
  "peal/WorkspaceSnapshotQuery",
  {
    args: { workspaceId: Schema.String },
    persist: true,
    staleTime: "30 seconds",
    success: WorkspaceSnapshot,
  },
) {
  static readonly layerSample = this.toLayer(
    Effect.succeed(({ workspaceId }: { readonly workspaceId: string }) => {
      const initial = makeInitialWorkspaceSnapshot();

      return Effect.succeed({
        ...initial,
        activeWorkspaceId: workspaceId,
      });
    }),
  );

  static readonly layerLive = this.toLayer(
    Effect.succeed(({ workspaceId }: { readonly workspaceId: string }) => {
      if (workspaceId === "ws_demo" || workspaceId === "demo") {
        return Effect.map(Clock.currentTimeMillis, makeDemoWorkspaceSnapshot);
      }

      return Effect.succeed(makeEmptyWorkspaceSnapshot({ workspaceId }));
    }),
  );
}
