import {
  AdAccountStatus,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  AttributionWindow,
} from "@peal/shared/Ads";
import { MediaType, SocialPlatform } from "@peal/shared/Platforms";
import { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Query } from "effect/ui";

export const ChannelHealth = Schema.Literals(["connected", "expiringSoon", "reconnectRequired"]);
export type ChannelHealth = typeof ChannelHealth.Type;

export const SampleChannel = Schema.Struct({
  expiresInDays: Schema.NullOr(Schema.Finite),
  handle: Schema.String,
  health: ChannelHealth,
  id: Schema.String,
  name: Schema.String,
  platform: SocialPlatform,
  xAnalyticsOptIn: Schema.Boolean,
});
export type SampleChannel = typeof SampleChannel.Type;

export const PostStatus = Schema.Literals([
  "draft",
  "inReview",
  "scheduled",
  "published",
  "failed",
]);
export type PostStatus = typeof PostStatus.Type;

export const SamplePost = Schema.Struct({
  dayOfWeek: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  draftPreservedOnFailure: Schema.Boolean,
  failureReason: Schema.NullOr(Schema.String),
  firstComment: Schema.String,
  id: Schema.String,
  instagramFormat: Schema.Literals(["feed", "reel", "story"]),
  linkedAdCampaignId: Schema.NullOr(Schema.String),
  liveVerified: Schema.Boolean,
  liveVerifiedNote: Schema.NullOr(Schema.String),
  mediaIds: Schema.Array(Schema.String),
  platforms: Schema.Array(SocialPlatform),
  scheduledAtLabel: Schema.String,
  status: PostStatus,
  text: Schema.String,
  threadFollowUp: Schema.String,
  tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
  title: Schema.String,
  xOverrideText: Schema.String,
});
export type SamplePost = typeof SamplePost.Type;

export const SampleMediaAsset = Schema.Struct({
  altText: Schema.String,
  byteSize: Schema.Finite,
  contentType: MediaType,
  dimensions: Schema.String,
  durationLabel: Schema.NullOr(Schema.String),
  filename: Schema.String,
  id: Schema.String,
  zeroRecompression: Schema.Boolean,
});
export type SampleMediaAsset = typeof SampleMediaAsset.Type;

export const SampleAdAccount = Schema.Struct({
  currency: Schema.Literal("USD"),
  currentMonthSpendCents: Schema.Finite,
  dailyBudgetCapCents: Schema.Finite,
  id: Schema.String,
  monthlySpendCeilingCents: Schema.Finite,
  name: Schema.String,
  network: AdNetwork,
  status: AdAccountStatus,
});
export type SampleAdAccount = typeof SampleAdAccount.Type;

export const SampleAdCampaign = Schema.Struct({
  adAccountId: Schema.String,
  attributionWindow: AttributionWindow,
  clicks: Schema.Finite,
  conversionAction: Schema.String,
  conversions: Schema.Finite,
  dailyBudgetCents: Schema.Finite,
  id: Schema.String,
  impressions: Schema.Finite,
  linkedPostId: Schema.NullOr(Schema.String),
  name: Schema.String,
  network: AdNetwork,
  spendCents: Schema.Finite,
  status: Schema.Literals(["active", "paused"]),
});
export type SampleAdCampaign = typeof SampleAdCampaign.Type;

export const SampleChangeProposal = Schema.Struct({
  adAccountId: Schema.String,
  campaignId: Schema.NullOr(Schema.String),
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.Finite,
  field: Schema.String,
  id: Schema.String,
  kind: AdChangeKind,
  linkedPostId: Schema.NullOr(Schema.String),
  network: AdNetwork,
  proposedByKind: AdProposalActorKind,
  proposedByLabel: Schema.String,
  proposedValue: Schema.String,
  rationale: Schema.String,
  status: AdChangeStatus,
  targetRef: Schema.String,
  verificationNote: Schema.NullOr(Schema.String),
});
export type SampleChangeProposal = typeof SampleChangeProposal.Type;

export const SampleOrganicMetric = Schema.Struct({
  clicks: Schema.Finite,
  comments: Schema.Finite,
  impressions: Schema.Finite,
  likes: Schema.Finite,
  origin: Schema.Literals(["peal", "native"]),
  platform: SocialPlatform,
  postId: Schema.String,
  postTitle: Schema.String,
  publishedDate: Schema.String,
  shares: Schema.Finite,
});
export type SampleOrganicMetric = typeof SampleOrganicMetric.Type;

export const SampleTeamMember = Schema.Struct({
  email: Schema.String,
  id: Schema.String,
  name: Schema.String,
  role: Schema.Literals(["owner", "editor", "approver"]),
});
export type SampleTeamMember = typeof SampleTeamMember.Type;

export const SampleApiKey = Schema.Struct({
  createdAt: Schema.String,
  id: Schema.String,
  name: Schema.String,
  prefix: Schema.String,
  scopes: Schema.Array(Schema.String),
});
export type SampleApiKey = typeof SampleApiKey.Type;

export const SampleWebhookEndpoint = Schema.Struct({
  active: Schema.Boolean,
  events: Schema.Array(Schema.String),
  id: Schema.String,
  lastDeliveryStatus: Schema.String,
  url: Schema.String,
});
export type SampleWebhookEndpoint = typeof SampleWebhookEndpoint.Type;

export const SampleReviewDecision = Schema.Struct({
  comment: Schema.String,
  decision: Schema.Literals(["pending", "approved", "changesRequested"]),
  postId: Schema.String,
  reviewerName: Schema.NullOr(Schema.String),
});
export type SampleReviewDecision = typeof SampleReviewDecision.Type;

export const SampleWorkspace = Schema.Struct({
  adAccounts: Schema.Array(SampleAdAccount),
  adCampaigns: Schema.Array(SampleAdCampaign),
  apiKeys: Schema.Array(SampleApiKey),
  billingCancelled: Schema.Boolean,
  cardOnFile: Schema.NullOr(Schema.String),
  changeProposals: Schema.Array(SampleChangeProposal),
  channels: Schema.Array(SampleChannel),
  clientConnectLink: Schema.String,
  id: Schema.String,
  mediaAssets: Schema.Array(SampleMediaAsset),
  members: Schema.Array(SampleTeamMember),
  name: Schema.String,
  organicMetrics: Schema.Array(SampleOrganicMetric),
  planTier: PlanTier,
  posts: Schema.Array(SamplePost),
  reviewDecisions: Schema.Array(SampleReviewDecision),
  reviewShareLink: Schema.String,
  sampleDataActive: Schema.Boolean,
  timezone: Schema.String,
  webhooks: Schema.Array(SampleWebhookEndpoint),
  xBillingMode: XBillingMode,
  xMonthlyCapCents: Schema.Finite,
  xPostsUsedThisMonth: Schema.Finite,
});
export type SampleWorkspace = typeof SampleWorkspace.Type;

export const WorkspaceSnapshot = Schema.Struct({
  activeWorkspaceId: Schema.String,
  workspaces: Schema.Array(SampleWorkspace),
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

export const makeInitialWorkspaceSnapshot = (): WorkspaceSnapshot => ({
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
          name: "Claude Desktop MCP",
          prefix: "peal_live_8a9f",
          scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
        },
        {
          createdAt: "Dec 8, 2026",
          id: "key_ci_cli",
          name: "Release Changelog CLI",
          prefix: "peal_live_3c12",
          scopes: ["workspace:read", "workspace:publish"],
        },
      ],
      billingCancelled: false,
      cardOnFile: "Visa ending in 4242",
      changeProposals: [
        {
          adAccountId: "ad_meta_northstar",
          campaignId: "cmp_meta_launch",
          currentValue: "$120/day",
          estimatedDailySpendDeltaCents: 4000,
          field: "dailyBudget",
          id: "chg_meta_boost_01",
          kind: "updateBudget",
          linkedPostId: "post_release_video",
          network: "meta",
          proposedByKind: "agent",
          proposedByLabel: "Claude MCP (ads:propose)",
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
          proposedValue: '["toy robot", "diy kit"]',
          rationale:
            "Eliminate consumer hobbyist search terms spending $18/day with 0 trial_started conversions over the last 14 days.",
          status: "pendingApproval",
          targetRef: "Autonomous Pallet Loader — Exact Search",
          verificationNote: null,
        },
      ],
      channels: [
        {
          expiresInDays: 52,
          handle: "@northstar-robotics",
          health: "connected",
          id: "ch_linkedin",
          name: "Northstar Robotics (Page)",
          platform: "linkedin",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: null,
          handle: "@northstarbots",
          health: "connected",
          id: "ch_x",
          name: "Northstar Robotics",
          platform: "x",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 44,
          handle: "@northstar.bots",
          health: "connected",
          id: "ch_instagram",
          name: "Northstar Robotics IG",
          platform: "instagram",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 44,
          handle: "NorthstarRoboticsHQ",
          health: "connected",
          id: "ch_facebook",
          name: "Northstar Robotics FB",
          platform: "facebook",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 3,
          handle: "@northstarbots",
          health: "expiringSoon",
          id: "ch_tiktok",
          name: "Northstar TikTok",
          platform: "tiktok",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 90,
          handle: "@NorthstarRobotics",
          health: "connected",
          id: "ch_youtube",
          name: "Northstar YouTube",
          platform: "youtube",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 41,
          handle: "@northstar.bots",
          health: "connected",
          id: "ch_threads",
          name: "Northstar Threads",
          platform: "threads",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: null,
          handle: "northstar.bsky.social",
          health: "connected",
          id: "ch_bluesky",
          name: "Northstar Bluesky",
          platform: "bluesky",
          xAnalyticsOptIn: false,
        },
      ],
      clientConnectLink: "https://app.peal.social/connect/tok_northstar_q4_client",
      id: "ws_northstar",
      mediaAssets: [
        {
          altText: "Autonomous pallet loader navigating aisle 4 during overnight shift",
          byteSize: 28_400_000,
          contentType: "video/mp4",
          dimensions: "1080×1920 (9:16)",
          durationLabel: "0:42",
          filename: "warehouse-reel-v3-original.mp4",
          id: "med_reel_01",
          zeroRecompression: true,
        },
        {
          altText: "Four-slide architecture breakdown showing latency drop from 420ms to 38ms",
          byteSize: 4_120_000,
          contentType: "application/pdf",
          dimensions: "1920×1080 · 4 pages",
          durationLabel: null,
          filename: "q4-benchmark-carousel.pdf",
          id: "med_pdf_02",
          zeroRecompression: true,
        },
        {
          altText: "Close-up photo of lidar sensor enclosure in bright daylight",
          byteSize: 1_650_000,
          contentType: "image/jpeg",
          dimensions: "1080×1350 (4:5)",
          durationLabel: null,
          filename: "lidar-enclosure-4x5.jpg",
          id: "med_img_03",
          zeroRecompression: true,
        },
      ],
      members: [
        { email: "maya@northstar.example", id: "mem_maya", name: "Maya Chen", role: "owner" },
        { email: "elena@northstar.example", id: "mem_elena", name: "Elena Vance", role: "editor" },
        {
          email: "marcus@northstar.example",
          id: "mem_marcus",
          name: "Marcus Reid",
          role: "approver",
        },
      ],
      name: "Northstar Robotics",
      organicMetrics: [
        {
          clicks: 312,
          comments: 29,
          impressions: 18_420,
          likes: 645,
          origin: "peal",
          platform: "linkedin",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 84,
        },
        {
          clicks: 198,
          comments: 41,
          impressions: 42_900,
          likes: 1890,
          origin: "peal",
          platform: "instagram",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 215,
        },
        {
          clicks: 94,
          comments: 17,
          impressions: 11_300,
          likes: 410,
          origin: "native",
          platform: "youtube",
          postId: "post_native_ama",
          postTitle: "Field Calibration Live Q&A (posted natively)",
          publishedDate: "Dec 10, 2026",
          shares: 38,
        },
        {
          clicks: 67,
          comments: 12,
          impressions: 6_250,
          likes: 205,
          origin: "peal",
          platform: "bluesky",
          postId: "post_release_video",
          postTitle: "v2.4 Warehouse Autonomy Walkthrough",
          publishedDate: "Dec 12, 2026",
          shares: 52,
        },
      ],
      planTier: "agency",
      posts: [
        {
          dayOfWeek: "Tue",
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
          scheduledAtLabel: "Tue Dec 16 · 09:30 AM EST",
          status: "scheduled",
          text: "We cut warehouse vision latency from 420ms to 38ms across 14 live sites without swapping hardware. Four architecture lessons from Q4:",
          threadFollowUp:
            "2/ Moving frame batching onto the edge node eliminated 81% of tail spikes during shift changes.",
          tiktokMode: "directPost",
          title: "Q4 Vision Latency Benchmarks",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Wed",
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
          scheduledAtLabel: "Wed Dec 17 · 12:00 PM EST",
          status: "inReview",
          text: "Behind the scenes: 60 seconds with the overnight pallet fleet running autonomously.",
          threadFollowUp: "",
          tiktokMode: "draftInbox",
          title: "Overnight Fleet Story + TikTok Draft",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Thu",
          draftPreservedOnFailure: false,
          failureReason: null,
          firstComment: "Watch the full uncut calibration walkthrough on YouTube.",
          id: "post_release_video",
          instagramFormat: "reel",
          linkedAdCampaignId: "cmp_meta_launch",
          liveVerified: true,
          liveVerifiedNote:
            "Verified live & publicly visible 5 min after publish across IG, YT, Bluesky",
          mediaIds: ["med_reel_01"],
          platforms: ["instagram", "youtube", "bluesky", "linkedin"],
          scheduledAtLabel: "Dec 12 · 10:00 AM EST",
          status: "published",
          text: "v2.4 Warehouse Autonomy Walkthrough: watch a single operator supervise 18 active units with zero manual handoffs.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "v2.4 Warehouse Autonomy Walkthrough",
          xOverrideText: "",
        },
        {
          dayOfWeek: "Fri",
          draftPreservedOnFailure: true,
          failureReason:
            "Facebook Page token returned temporary rate limit (code 32). Your draft text, schedule, and media remain 100% preserved.",
          firstComment: "",
          id: "post_fb_retry",
          instagramFormat: "feed",
          linkedAdCampaignId: null,
          liveVerified: false,
          liveVerifiedNote: null,
          mediaIds: ["med_img_03"],
          platforms: ["facebook"],
          scheduledAtLabel: "Fri Dec 19 · 02:15 PM EST",
          status: "failed",
          text: "Meet the weather-sealed LiDAR housing engineered for sub-zero cold storage docks.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Cold-Storage LiDAR Housing Launch",
          xOverrideText: "",
        },
      ],
      reviewDecisions: [
        {
          comment: "",
          decision: "pending",
          postId: "post_launch_carousel",
          reviewerName: null,
        },
        {
          comment: "",
          decision: "pending",
          postId: "post_story_reel",
          reviewerName: null,
        },
      ],
      reviewShareLink: "https://app.peal.social/review/wk_dec15_northstar",
      sampleDataActive: true,
      timezone: "America/New_York",
      webhooks: [
        {
          active: true,
          events: ["post.published", "post.failed", "account.reconnect_required"],
          id: "wh_ops_slack",
          lastDeliveryStatus: "200 OK · 142ms (HMAC-SHA256 verified)",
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
          name: "Cursor Agent MCP",
          prefix: "peal_live_9d41",
          scopes: ["workspace:read", "workspace:write"],
        },
      ],
      billingCancelled: false,
      cardOnFile: null,
      changeProposals: [],
      channels: [
        {
          expiresInDays: null,
          handle: "@maya.builds",
          health: "connected",
          id: "ch_creator_bsky",
          name: "Maya Builds (Bluesky)",
          platform: "bluesky",
          xAnalyticsOptIn: false,
        },
        {
          expiresInDays: 55,
          handle: "@maya-chen",
          health: "connected",
          id: "ch_creator_li",
          name: "Maya Chen (Personal)",
          platform: "linkedin",
          xAnalyticsOptIn: false,
        },
      ],
      clientConnectLink: "https://app.peal.social/connect/tok_creator_invite",
      id: "ws_creator",
      mediaAssets: [],
      members: [
        { email: "maya@northstar.example", id: "mem_maya_solo", name: "Maya Chen", role: "owner" },
      ],
      name: "Personal Creator",
      organicMetrics: [],
      planTier: "free",
      posts: [
        {
          dayOfWeek: "Mon",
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
          scheduledAtLabel: "Mon Dec 15 · 11:00 AM EST",
          status: "scheduled",
          text: "Shipping notes from rebuilding our publishing pipeline on Effect 4 and zero-compression media uploads.",
          threadFollowUp: "",
          tiktokMode: "directPost",
          title: "Effect 4 Publishing Notes",
          xOverrideText: "",
        },
      ],
      reviewDecisions: [],
      reviewShareLink: "https://app.peal.social/review/wk_dec15_creator",
      sampleDataActive: true,
      timezone: "America/Los_Angeles",
      webhooks: [],
      xBillingMode: "includedAllowance",
      xMonthlyCapCents: 0,
      xPostsUsedThisMonth: 4,
    },
  ],
});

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
}
