import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildPealOpenApiDocument } from "@peal/domain";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

interface FernEndpointSpec {
  readonly description: string;
  readonly fernIgnore?: true;
  readonly group: string;
  readonly method: string;
  readonly requestExample?: Schema.Json;
  readonly responseExample?: Schema.Json;
  readonly streaming?: "sse";
  readonly summary: string;
  readonly tag: string;
}

const commandReceiptExample: Schema.Json = {
  commits: [
    { sig: null, stream: "post:ws_northstar:post_q4_launch", version: 1 },
  ],
  reply: null,
  sig: null,
  stream: "post:ws_northstar:post_q4_launch",
  version: 1,
};

const adReceiptExample: Schema.Json = {
  commits: [{ sig: null, stream: "ad:ws_northstar:prop_meta_01", version: 2 }],
  reply: null,
  sig: null,
  stream: "ad:ws_northstar:prop_meta_01",
  version: 2,
};

/**
 * Clean resource namespace, summary, and docstring metadata
 * for every Peal V2 endpoint (`client.posts.create()`, `client.connections.get()`,
 * `client.ads.proposeChange()`, `client.posts.watch()`, etc.).
 */
const fernEndpointEntries: readonly (readonly [string, FernEndpointSpec])[] = [
  [
    "GET /v1/capabilities",
    {
      description:
        "Returns live per-platform rollout states (`ga_cloud | beta_testers | byo_only | disabled`), upstream API versions, and safety defaults. Cloud mode evaluates PostHog flags fail-closed; self-hosted mode fails open except `X_ADS_ENABLED=false`.",
      group: "capabilities",
      method: "get",
      summary: "Get live platform capabilities",
      tag: "Capabilities",
    },
  ],
  [
    "GET /v1/profiles",
    {
      description:
        "Lists multi-tenant customer profiles within the authenticated workspace with keyset pagination and optional `externalId` filtering.",
      group: "profiles",
      method: "list",
      summary: "List customer profiles",
      tag: "Profiles",
    },
  ],
  [
    "POST /v1/profiles",
    {
      description:
        "Creates a multi-tenant customer profile keyed by a caller-supplied `externalId`.",
      group: "profiles",
      method: "create",
      summary: "Create customer profile",
      tag: "Profiles",
    },
  ],
  [
    "GET /v1/profiles/{profileId}",
    {
      description:
        "Fetches a single customer profile by ID within the authenticated workspace.",
      group: "profiles",
      method: "get",
      summary: "Get customer profile",
      tag: "Profiles",
    },
  ],
  [
    "PUT /v1/profiles/by-external/{externalId}",
    {
      description:
        "Idempotently creates or updates a customer profile by its caller-supplied `externalId`.",
      group: "profiles",
      method: "upsertByExternalId",
      summary: "Upsert customer profile by externalId",
      tag: "Profiles",
    },
  ],
  [
    "POST /v1/connect-sessions",
    {
      description:
        "Mints a short-lived white-label social `/connect/:token` OAuth session scoped to a customer profile.",
      group: "connectSessions",
      method: "create",
      summary: "Create white-label connect session",
      tag: "Connections",
    },
  ],
  [
    "GET /v1/connect-sessions/{sessionId}",
    {
      description:
        "Polls a white-label connect session state and pending account/page candidates.",
      group: "connectSessions",
      method: "get",
      summary: "Get connect session status",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/connect-sessions/{sessionId}/finalize",
    {
      description:
        "Finalizes headless page or account selection for a connect session.",
      group: "connectSessions",
      method: "finalize",
      summary: "Finalize headless connect session",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/connections/bluesky/app-password",
    {
      description:
        "Connects a Bluesky account directly via an App Password encrypted at rest inside Peal TokenVault.",
      group: "connections",
      method: "connectBlueskyAppPassword",
      summary: "Connect Bluesky via App Password",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/media/uploads",
    {
      description:
        "Initiates a zero-buffering direct-to-S3/R2 presigned single PUT (`<= 90 MiB`) or S3 multipart upload (`> 90 MiB` or `multipart: true`).",
      group: "media",
      method: "initiateUpload",
      summary: "Initiate presigned media upload",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/uploads/{mediaId}/parts/resign",
    {
      description:
        "Re-signs expired S3 multipart upload part URLs for a pending upload.",
      group: "media",
      method: "resignUploadParts",
      summary: "Re-sign multipart upload part URLs",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/uploads/{mediaId}/complete",
    {
      description:
        "Completes a single PUT or S3 multipart media upload using uploaded part ETags.",
      group: "media",
      method: "completeUpload",
      summary: "Complete media upload",
      tag: "Media",
    },
  ],
  [
    "DELETE /v1/media/uploads/{mediaId}",
    {
      description:
        "Aborts an in-progress S3 multipart media upload and releases temporary parts.",
      group: "media",
      method: "abortUpload",
      summary: "Abort multipart media upload",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/from-url",
    {
      description:
        "Registers and validates a media asset from an SSRF-checked public HTTPS URL without lossy re-compression.",
      group: "media",
      method: "fromUrl",
      summary: "Ingest media from public HTTPS URL",
      tag: "Media",
    },
  ],
  [
    "POST /v1/posts/validate",
    {
      description:
        "Runs pure pre-flight validation against platform text, media, TikTok disclosure, X link-post cost, and YouTube human-approval rules without mutating state.",
      group: "posts",
      method: "validate",
      summary: "Pre-flight validate post",
      tag: "Posts",
    },
  ],
  [
    "POST /v1/posts/{postId}/targets/{targetId}/retry",
    {
      description:
        "Retries a single failed delivery target on a partially failed post while rejecting already-published targets with `409 TARGET_ALREADY_PUBLISHED`.",
      group: "posts",
      method: "retryTarget",
      summary: "Retry single failed post target",
      tag: "Posts",
    },
  ],
  [
    "POST /v1/posts/{postId}/approve",
    {
      description:
        "Human-session-only approval for YouTube API/MCP posts held in `PendingApproval` (`403 HUMAN_SESSION_REQUIRED` for API keys and MCP tokens).",
      fernIgnore: true,
      group: "posts",
      method: "approve",
      summary: "Approve pending post (HumanSession only)",
      tag: "Posts",
    },
  ],
  [
    "/v1/AcceptInvitation",
    {
      description:
        "Accepts a pending workspace member invitation for the authenticated human user.",
      group: "workspaces",
      method: "acceptInvitation",
      summary: "Accept workspace invitation",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/ApproveAdChange",
    {
      description:
        "Human-owner-only approval of a pending Meta or Google Ads Change Sheet proposal. Reads authoritative account status and spend ceilings server-side, executes the change live, and verifies post-write state.",
      group: "ads",
      method: "approveChange",
      requestExample: {
        commandId: "cmd_approve_prop_meta_01",
        consistency: "strong",
        input: {
          adAccountId: "ad_meta_northstar",
          proposalId: "prop_meta_01",
          remainingDaysInMonth: 15,
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Approve an Ads Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "/v1/CancelPost",
    {
      description:
        "Cancels a draft, in-review, or scheduled post before dispatch without deleting its audit trail.",
      group: "posts",
      method: "cancel",
      summary: "Cancel a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/CancelSubscription",
    {
      description:
        "Human-owner-only 1-click self-serve cancellation at the end of the current billing period.",
      group: "billing",
      method: "cancelSubscription",
      summary: "Cancel workspace subscription",
      tag: "Billing",
    },
  ],
  [
    "/v1/ChangeMemberRole",
    {
      description:
        "Updates a workspace member's RBAC role (`owner`, `editor`, or `approver`).",
      group: "workspaces",
      method: "changeMemberRole",
      summary: "Change a member's role",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/ConfigureAdAccountWrites",
    {
      description:
        "Human-owner-only toggle to opt a connected Meta or Google Ad account out of read-only mode and configure its daily budget ceiling.",
      group: "ads",
      method: "configureWrites",
      summary: "Configure ad account write permissions",
      tag: "Ads",
    },
  ],
  [
    "/v1/ConfigureQueueSlots",
    {
      description:
        "Configures recurring weekly publishing slots in the workspace timezone for queue-based scheduling.",
      group: "queues",
      method: "configureSlots",
      summary: "Configure recurring queue slots",
      tag: "Queues",
    },
  ],
  [
    "/v1/ConfigureXGuardrail",
    {
      description:
        "Configures the workspace X API billing mode (`includedAllowance`, `atCostCapped`, or `byoApp`) and monthly spend cap.",
      group: "billing",
      method: "configureXGuardrail",
      summary: "Configure X API spend guardrail",
      tag: "Billing",
    },
  ],
  [
    "/v1/ConnectAdAccount",
    {
      description:
        "Connects a Meta Ads or Google Ads account. All ad accounts start in read-only mode by default.",
      group: "ads",
      method: "connectAccount",
      summary: "Connect an ad account",
      tag: "Ads",
    },
  ],
  [
    "/v1/ConnectSocialAccount",
    {
      description:
        "Connects one of the 8 supported social networks (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) via OAuth.",
      group: "connections",
      method: "connect",
      summary: "Connect a social account",
      tag: "Connections",
    },
  ],
  [
    "/v1/CreateConnectLink",
    {
      description:
        "Generates a scoped, zero-password `/connect/:token` link so agency clients can authorize social accounts directly via OAuth.",
      group: "connections",
      method: "createConnectLink",
      requestExample: {
        commandId: "cmd_connect_link_01",
        input: {
          allowedAdNetworks: ["meta"],
          allowedPlatforms: ["linkedin", "instagram", "tiktok"],
          connectLinkId: "lnk_northstar_q4",
          expiresAt: "2026-12-30T23:59:59.000Z",
          label: "Northstar Q4 Client Onboarding",
          maxUses: 5,
          tokenDigest: "sha256_demo_digest_northstar_q4",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Create a client OAuth connect link",
      tag: "Connections",
    },
  ],
  [
    "/v1/CreatePost",
    {
      description:
        "Creates a multi-network social post draft validated against each network's live text, media, and Peal Cloud X link-post blocking rules.",
      group: "posts",
      method: "create",
      requestExample: {
        commandId: "cmd_create_post_q4_launch",
        consistency: "strong",
        input: {
          idempotencyKey: "release_2026_12_15",
          parts: [
            {
              mediaIds: ["med_img_03"],
              text: "Shipping Peal V2 with native Effect 4 publishing, zero-recompression uploads, and human-approved Ads Change Sheets.",
            },
          ],
          postId: "post_q4_launch",
          targets: [
            {
              platform: "linkedin",
              socialAccountId: "conn_li_northstar",
              targetId: "tgt_li_01",
            },
            {
              platform: "x",
              socialAccountId: "conn_x_northstar",
              targetId: "tgt_x_01",
            },
            {
              platform: "bluesky",
              socialAccountId: "conn_bsky_northstar",
              targetId: "tgt_bsky_01",
            },
          ],
          title: "Peal V2 Launch Announcement",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: {
        commits: [
          { sig: null, stream: "post:ws_northstar:post_q4_launch", version: 1 },
        ],
        reply: { postId: "post_q4_launch" },
        sig: null,
        stream: "post:ws_northstar:post_q4_launch",
        version: 1,
      },
      summary: "Create a social post",
      tag: "Posts",
    },
  ],
  [
    "/v1/CreateReviewBatch",
    {
      description:
        "Creates a zero-login `/review/:token` weekly approval link so clients can approve or request changes from mobile with no Peal account.",
      group: "reviews",
      method: "createBatch",
      requestExample: {
        commandId: "cmd_review_batch_wk51",
        input: {
          expiresAt: "2026-12-22T23:59:59.000Z",
          postIds: ["post_q4_launch"],
          reviewBatchId: "rev_wk51_northstar",
          title: "Week of Dec 15–21",
          tokenDigest: "sha256_demo_review_wk51",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Create a client review batch",
      tag: "Reviews",
    },
  ],
  [
    "/v1/CreateWorkspace",
    {
      description:
        "Creates a new Peal workspace owned by the authenticated user with its canonical IANA timezone.",
      group: "workspaces",
      method: "create",
      summary: "Create a workspace",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/DeleteMediaAsset",
    {
      description:
        "Removes a media asset from the workspace library and deletes its stored bytes.",
      group: "media",
      method: "delete",
      summary: "Delete a media asset",
      tag: "Media",
    },
  ],
  [
    "/v1/DisconnectAdAccount",
    {
      description:
        "Disconnects a Meta Ads or Google Ads account and revokes its stored vault credentials.",
      group: "ads",
      method: "disconnectAccount",
      summary: "Disconnect an ad account",
      tag: "Ads",
    },
  ],
  [
    "/v1/DisconnectSocialAccount",
    {
      description:
        "Disconnects a social connection and erases its encrypted OAuth tokens from the workspace vault.",
      group: "connections",
      method: "disconnect",
      summary: "Disconnect a social connection",
      tag: "Connections",
    },
  ],
  [
    "/v1/EraseWorkspace",
    {
      description:
        "Human-owner-only GDPR self-serve erasure of the workspace, scheduled posts, OAuth vault tokens, and analytics profiles.",
      group: "workspaces",
      method: "erase",
      summary: "Erase workspace permanently",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/InviteMember",
    {
      description:
        "Invites a teammate to the workspace with zero per-seat surcharges (`owner`, `editor`, or `approver`).",
      group: "workspaces",
      method: "inviteMember",
      summary: "Invite a workspace member",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/IssueApiKey",
    {
      description:
        "Issues a scoped workspace API key (`PEAL_API_KEY`) for SDK, CLI, or MCP automation.",
      group: "workspaces",
      method: "issueApiKey",
      summary: "Issue a scoped API key",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/MarkMediaReady",
    {
      description:
        "Marks a direct-to-S3 presigned upload complete and records its verified dimensions and alt text without cloud re-compression.",
      group: "media",
      method: "markReady",
      summary: "Finalize a media upload",
      tag: "Media",
    },
  ],
  [
    "/v1/ProposeAdChange",
    {
      description:
        "Creates a safety-first Ads Change Sheet proposal (budget, status, schedule, or boost). Safe for AI agents; requires human owner approval before executing.",
      group: "ads",
      method: "proposeChange",
      requestExample: {
        commandId: "cmd_propose_meta_01",
        input: {
          adAccountId: "ad_meta_northstar",
          campaignId: "cmp_meta_retarg",
          currentValue: "$100/day",
          estimatedDailySpendDeltaCents: 2000,
          field: "dailyBudgetUsd",
          kind: "updateBudget",
          linkedPostId: null,
          network: "meta",
          proposalId: "prop_meta_01",
          proposedDailyBudgetCents: 12_000,
          proposedValue: "$120/day",
          rationale:
            "7-day click ROAS reached 3.8x with zero frequency fatigue.",
          targetRef: "adset_q4_retarg",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Propose an Ads Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "/v1/RecordReviewDecision",
    {
      description:
        "Records an `approved` or `changesRequested` client decision on a post in a review batch.",
      group: "reviews",
      method: "recordDecision",
      summary: "Record a client review decision",
      tag: "Reviews",
    },
  ],
  [
    "/v1/RegisterWebhookEndpoint",
    {
      description:
        "Registers an outbound Standard Webhooks endpoint signed with HMAC-SHA256 (`webhook-id`, `webhook-timestamp`, `webhook-signature`).",
      group: "webhooks",
      method: "register",
      requestExample: {
        commandId: "cmd_register_hook_01",
        input: {
          endpointId: "wh_northstar_ops",
          events: [
            "post.published",
            "post.failed",
            "social_account.reconnect_required",
            "ad_change.proposed",
            "ad_change.updated",
          ],
          secret: "whsec_northstar_demo_signing_key",
          url: "https://hooks.northstar.example/peal",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Register a webhook endpoint",
      tag: "Webhooks",
    },
  ],
  [
    "/v1/RejectAdChange",
    {
      description:
        "Human-owner-only rejection of a pending Ads Change Sheet proposal with an audit note.",
      group: "ads",
      method: "rejectChange",
      summary: "Reject an Ads Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "/v1/RemoveMember",
    {
      description: "Removes a member from the workspace and revokes access.",
      group: "workspaces",
      method: "removeMember",
      summary: "Remove a workspace member",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RemovePaymentMethod",
    {
      description:
        "Human-owner-only 1-click removal of the stored payment method on file.",
      group: "billing",
      method: "removePaymentMethod",
      summary: "Remove stored payment method",
      tag: "Billing",
    },
  ],
  [
    "/v1/RenameWorkspace",
    {
      description: "Renames the workspace display label.",
      group: "workspaces",
      method: "rename",
      summary: "Rename workspace",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/ReserveMediaUpload",
    {
      description:
        "Reserves a zero-recompression direct S3-compatible media upload and validates MIME type and byte size limits upfront.",
      group: "media",
      method: "reserveUpload",
      requestExample: {
        commandId: "cmd_reserve_media_01",
        input: {
          byteSize: 28_400_000,
          contentType: "video/mp4",
          fileName: "warehouse-reel-v3-original.mp4",
          mediaId: "med_reel_q4",
          storageKey: "ws_northstar/med_reel_q4/warehouse-reel-v3-original.mp4",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Reserve a media upload",
      tag: "Media",
    },
  ],
  [
    "/v1/ReviewPost",
    {
      description:
        "Approves or requests revisions on a post awaiting workspace review.",
      group: "posts",
      method: "review",
      summary: "Review a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/RevokeApiKey",
    {
      description: "Immediately revokes a scoped workspace API key.",
      group: "workspaces",
      method: "revokeApiKey",
      summary: "Revoke an API key",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RevokeConnectLink",
    {
      description: "Revokes a client `/connect/:token` OAuth link.",
      group: "connections",
      method: "revokeConnectLink",
      summary: "Revoke a client connect link",
      tag: "Connections",
    },
  ],
  [
    "/v1/RevokeInvitation",
    {
      description: "Revokes a pending workspace member invitation.",
      group: "workspaces",
      method: "revokeInvitation",
      summary: "Revoke a pending invitation",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RevokeReviewBatch",
    {
      description: "Revokes a client `/review/:token` weekly approval link.",
      group: "reviews",
      method: "revokeBatch",
      summary: "Revoke a client review batch",
      tag: "Reviews",
    },
  ],
  [
    "/v1/RevokeWebhookEndpoint",
    {
      description: "Revokes an outbound webhook endpoint and stops deliveries.",
      group: "webhooks",
      method: "revoke",
      summary: "Revoke a webhook endpoint",
      tag: "Webhooks",
    },
  ],
  [
    "/v1/RollbackAdChange",
    {
      description:
        "Human-owner-only 1-click rollback that restores the exact pre-change Meta or Google Ads state captured on the Change Sheet.",
      group: "ads",
      method: "rollbackChange",
      requestExample: {
        commandId: "cmd_rollback_prop_meta_01",
        consistency: "strong",
        input: {
          proposalId: "prop_meta_01",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Rollback an approved Ads Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "/v1/SchedulePost",
    {
      description:
        "Schedules a validated post for exact-timestamp or queue-slot publishing across all selected networks.",
      group: "posts",
      method: "schedule",
      requestExample: {
        commandId: "cmd_schedule_post_q4_launch",
        consistency: "strong",
        input: {
          postId: "post_q4_launch",
          scheduledAt: "2026-12-18T15:00:00.000Z",
          timeZone: "America/New_York",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Schedule a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/SetXAnalyticsOptIn",
    {
      description:
        "Opts an X connection in or out of post-level X analytics reads ($0.005/call X API cost; off by default).",
      group: "connections",
      method: "setXAnalyticsOptIn",
      summary: "Toggle X analytics opt-in",
      tag: "Connections",
    },
  ],
  [
    "/v1/SubmitPostForReview",
    {
      description:
        "Moves a draft post into `inReview` so internal approvers or external clients can sign off before publishing.",
      group: "posts",
      method: "submitForReview",
      summary: "Submit a post for review",
      tag: "Posts",
    },
  ],
  [
    "/v1/UpdatePost",
    {
      description:
        "Updates copy, media attachments, first comment, thread parts, or targets on an existing post draft.",
      group: "posts",
      method: "update",
      summary: "Update a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/WorkspaceAds/{key}",
    {
      description:
        "Reads the workspace's connected Meta/Google Ads accounts and Change Sheet queue. Pass `stream` and `version` from a command receipt for read-your-writes consistency.",
      group: "ads",
      method: "get",
      summary: "Get workspace ad accounts and Change Sheets",
      tag: "Ads",
    },
  ],
  [
    "/v1/WorkspaceAds/{key}/watch",
    {
      description:
        "Streams real-time Server-Sent Events (SSE) whenever connected ad accounts or Ads Change Sheets update.",
      group: "ads",
      method: "watch",
      streaming: "sse",
      summary: "Stream live workspace ad updates",
      tag: "Ads",
    },
  ],
  [
    "/v1/WorkspaceAnalytics/{key}",
    {
      description:
        "Reads strictly separated organic (Peal + Native Day-1) and paid (Meta + Google Ads with explicit attribution windows) analytics for a workspace.",
      group: "analytics",
      method: "get",
      summary: "Get workspace organic and paid analytics",
      tag: "Analytics",
    },
  ],
  [
    "/v1/WorkspaceConnections/{key}",
    {
      description:
        "Reads workspace OAuth connections, token expiry health, and active client connect links.",
      group: "connections",
      method: "get",
      summary: "Get workspace connections",
      tag: "Connections",
    },
  ],
  [
    "/v1/WorkspaceConnections/{key}/watch",
    {
      description:
        "Streams real-time Server-Sent Events (SSE) for social connections, token expiry warnings, and reconnects.",
      group: "connections",
      method: "watch",
      streaming: "sse",
      summary: "Stream live workspace connection updates",
      tag: "Connections",
    },
  ],
  [
    "/v1/WorkspaceEntitlements/{key}",
    {
      description:
        "Reads the workspace's active plan tier, flat USD limits, and monthly X API standard/link post usage.",
      group: "billing",
      method: "getEntitlements",
      summary: "Get workspace billing entitlements",
      tag: "Billing",
    },
  ],
  [
    "/v1/WorkspaceKeys/{key}",
    {
      description:
        "Lists active and revoked API keys issued for the workspace (secrets are never returned after creation).",
      group: "workspaces",
      method: "getKeys",
      summary: "Get workspace API keys",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/WorkspaceMembers/{key}",
    {
      description:
        "Lists workspace members, roles (`owner`, `editor`, `approver`), and pending invitations.",
      group: "workspaces",
      method: "getMembers",
      summary: "Get workspace members",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/WorkspacePosts/{key}",
    {
      description:
        "Reads all drafts, in-review, scheduled, published, and preserved-draft failed posts for a workspace. Supports `stream` + `version` read-your-writes cursors.",
      group: "posts",
      method: "get",
      summary: "Get workspace posts",
      tag: "Posts",
    },
  ],
  [
    "/v1/WorkspacePosts/{key}/watch",
    {
      description:
        "Streams real-time Server-Sent Events (SSE) as posts transition through review, scheduling, live verification, or failure recovery.",
      group: "posts",
      method: "watch",
      streaming: "sse",
      summary: "Stream live workspace post updates",
      tag: "Posts",
    },
  ],
  [
    "/v1/WorkspaceQueueSlots/{key}",
    {
      description:
        "Reads the workspace's weekly publishing slots and the time zone they were saved in. Returns `null` when none were ever configured.",
      group: "queues",
      method: "getSlots",
      summary: "Get recurring queue slots",
      tag: "Queues",
    },
  ],
  [
    "/v1/WorkspaceWebhooks/{key}",
    {
      description:
        "Lists active webhook endpoints with their URL, events and creation time. Signing secrets are never returned. Requires an owner; API keys need the `workspace:write` scope.",
      group: "webhooks",
      method: "list",
      summary: "List webhook endpoints",
      tag: "Webhooks",
    },
  ],
  [
    "/v1/WorkspaceReviews/{key}",
    {
      description:
        "Reads active weekly client `/review/:token` batches and recorded approval/revision decisions.",
      group: "reviews",
      method: "get",
      summary: "Get workspace client review batches",
      tag: "Reviews",
    },
  ],
  [
    "GET /v1/analytics/posts",
    {
      description:
        "Reads strictly organic post-level metric snapshots (null for unavailable platform metrics; HTTP 202 when initial backfill is pending).",
      group: "analytics",
      method: "listPostMetrics",
      summary: "List organic post analytics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/accounts",
    {
      description:
        "Reads strictly organic account-level metric snapshots (null for unavailable platform metrics).",
      group: "analytics",
      method: "listAccountMetrics",
      summary: "List organic account analytics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/ads",
    {
      description:
        "Reads strictly paid ad campaign/adset/ad daily metrics with explicit attribution windows and ISO-4217 minor units (requires `ads:read` scope).",
      group: "analytics",
      method: "listPaidAdMetrics",
      summary: "List paid ad analytics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/delta",
    {
      description:
        "Incremental monotonic-cursor analytics delta sync (`paidAdsIncluded: false` and `paidAds: []` without `ads:read`; `403 FORBIDDEN_SCOPE` if `adAccountId` is filtered without `ads:read`).",
      group: "analytics",
      method: "getDelta",
      summary: "Read incremental analytics delta",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/usage",
    {
      description:
        "Returns workspace plan tier, active profiles, connected accounts, active webhook endpoints, and DLQ counts.",
      group: "billing",
      method: "getUsage",
      summary: "Get workspace usage summary",
      tag: "Billing",
    },
  ],
  [
    "POST /v1/webhooks/endpoints/{endpointId}/test",
    {
      description:
        "Queues a synthetic Standard Webhooks HMAC-SHA256 test delivery to verify endpoint reachability and signature validation.",
      group: "webhooks",
      method: "sendTest",
      summary: "Send a test webhook delivery",
      tag: "Webhooks",
    },
  ],
  [
    "POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay",
    {
      description:
        "Replays a dead-lettered webhook delivery from `peal_webhook_dlq` back into the outbound delivery queue.",
      group: "webhooks",
      method: "replayDelivery",
      summary: "Replay a dead-lettered webhook delivery",
      tag: "Webhooks",
    },
  ],
  [
    "POST /v1/ads/connections/sessions",
    {
      description:
        "Human-session-only endpoint starting an interactive paid ad account OAuth connect session.",
      fernIgnore: true,
      group: "ads",
      method: "createConnectSession",
      summary: "Start paid ads connect session (human-only)",
      tag: "Ads",
    },
  ],
  [
    "DELETE /v1/ads/connections/{connectionId}",
    {
      description:
        "Human-session-only endpoint disconnecting a paid ad account and purging credentials.",
      fernIgnore: true,
      group: "ads",
      method: "disconnectConnection",
      summary: "Disconnect paid ad account (human-only)",
      tag: "Ads",
    },
  ],
  [
    "PATCH /v1/ads/accounts/{adAccountId}",
    {
      description:
        "Human-owner-only endpoint configuring native ISO-4217 daily/monthly spend caps and learning-phase/24h budget delta ceilings.",
      fernIgnore: true,
      group: "ads",
      method: "updateAccountSafety",
      summary: "Configure ad account safety ceilings (human-only)",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets",
    {
      description:
        "Proposes a paid ad Change Sheet (always enters `pendingApproval`; evaluates split 20% learning-phase warning vs. 50% hard block).",
      group: "ads",
      method: "proposeChangeSheet",
      summary: "Propose a paid ad Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "GET /v1/ads/change-sheets/{changeSheetId}",
    {
      description:
        "Reads a proposed, approved, rejected, or rolled-back paid ad Change Sheet.",
      group: "ads",
      method: "getChangeSheet",
      summary: "Get a paid ad Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/approve",
    {
      description:
        "Human-owner-only endpoint approving a pending paid ad Change Sheet (`403 HUMAN_SESSION_REQUIRED` for API/MCP tokens).",
      fernIgnore: true,
      group: "ads",
      method: "approveChangeSheet",
      summary: "Approve paid ad Change Sheet (human-only)",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/reject",
    {
      description:
        "Human-session-only endpoint rejecting a pending paid ad Change Sheet.",
      fernIgnore: true,
      group: "ads",
      method: "rejectChangeSheet",
      summary: "Reject paid ad Change Sheet (human-only)",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/rollback",
    {
      description:
        "Human-session-only endpoint rolling back an applied paid ad Change Sheet.",
      fernIgnore: true,
      group: "ads",
      method: "rollbackChangeSheet",
      summary: "Rollback paid ad Change Sheet (human-only)",
      tag: "Ads",
    },
  ],
];

const fernEndpointMap = new Map(fernEndpointEntries);

const resourceTags = [
  {
    description:
      "Live platform rollout capabilities, API versions, and self-host vs. Cloud feature flags.",
    name: "Capabilities",
  },
  {
    description:
      "Multi-tenant customer profiles grouping connected social and ad accounts per end-customer.",
    name: "Profiles",
  },
  {
    description:
      "Multi-network post creation, scheduling, review workflows, and live publishing streams across 8 networks.",
    name: "Posts",
  },
  {
    description:
      "Social OAuth connections, token expiry health, X analytics opt-in, and zero-password client connect links.",
    name: "Connections",
  },
  {
    description:
      "Zero-recompression presigned media uploads (images, vertical video, LinkedIn PDF carousels) and alt text.",
    name: "Media",
  },
  {
    description:
      "Safety-first Meta Ads and Google Ads Change Sheets with read-only defaults, human owner approval, live verification, and 1-click rollback.",
    name: "Ads",
  },
  {
    description:
      "Day-1 organic analytics (Peal + Native) strictly separated from paid campaign metrics with explicit attribution windows.",
    name: "Analytics",
  },
  {
    description:
      "Zero-login mobile-first `/review/:token` weekly client approval batches.",
    name: "Reviews",
  },
  {
    description: "Recurring timezone-aware publishing queue slots.",
    name: "Queues",
  },
  {
    description: "Standard Webhooks HMAC-SHA256 outbound event subscriptions.",
    name: "Webhooks",
  },
  {
    description:
      "Flat USD plan tiers, Peal Cloud X $0.20 link-post blocking + standard-post guardrails, and 1-click self-serve cancellation and card removal.",
    name: "Billing",
  },
  {
    description:
      "Workspace lifecycle, 3-role RBAC members (zero per-seat fees), scoped API keys, and 1-click GDPR erasure.",
    name: "Workspaces",
  },
] as const;

const parameterDescriptions = new Map<string, string>([
  ["key", "Workspace ID (for example, `ws_northstar`)."],
  [
    "sig",
    "Optional signed consistency token returned by a prior command receipt.",
  ],
  [
    "stream",
    "Optional stream identifier returned by a prior command receipt for read-your-writes consistency.",
  ],
  [
    "version",
    "Optional monotonic stream version returned by a prior command receipt for read-your-writes consistency.",
  ],
]);

const NonFiniteSentinelSchema = Schema.Struct({
  enum: Schema.Tuple([
    Schema.Literal("Infinity"),
    Schema.Literal("-Infinity"),
    Schema.Literal("NaN"),
  ]),
  type: Schema.Literal("string"),
});

const NumericAnyOfSchema = Schema.Struct({
  anyOf: Schema.Tuple([
    Schema.Struct({
      type: Schema.Literals(["number", "integer"]),
    }),
    NonFiniteSentinelSchema,
  ]),
});

const QueryVersionAnyOfSchema = Schema.Struct({
  anyOf: Schema.Tuple([
    Schema.Struct({
      pattern: Schema.String,
      type: Schema.Literal("string"),
    }),
    NonFiniteSentinelSchema,
  ]),
});

const NullReplyCommandReceiptSchema = Schema.Struct({
  properties: Schema.Struct({
    commits: Schema.Json,
    reply: Schema.Struct({ type: Schema.Literal("null") }),
    stream: Schema.Json,
    version: Schema.Json,
  }),
  type: Schema.Literal("object"),
});

const AnyReplyCommandReceiptSchema = Schema.Struct({
  properties: Schema.Struct({
    commits: Schema.Json,
    reply: Schema.Json,
    sig: Schema.optional(Schema.Json),
    stream: Schema.Json,
    version: Schema.Json,
  }),
  type: Schema.Literal("object"),
});

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Json);
const JsonArraySchema = Schema.Array(Schema.Json);

const isNumericAnyOf = Schema.is(NumericAnyOfSchema);
const isQueryVersionAnyOf = Schema.is(QueryVersionAnyOfSchema);
const isNullReplyCommandReceipt = Schema.is(NullReplyCommandReceiptSchema);
const isAnyReplyCommandReceipt = Schema.is(AnyReplyCommandReceiptSchema);
const isJsonRecord = Schema.is(JsonRecordSchema);
const isJsonArray = Schema.is(JsonArraySchema);

const CommandEnvelopeSchema = Schema.Struct({
  additionalProperties: Schema.optional(Schema.Boolean),
  properties: Schema.Struct({
    commandId: Schema.Json,
    consistency: Schema.Json,
    input: Schema.Json,
  }),
  required: Schema.optional(Schema.Array(Schema.String)),
  type: Schema.Literal("object"),
});

const isCommandEnvelope = Schema.is(CommandEnvelopeSchema);

const SocialPlatformEnumSchema = Schema.Struct({
  enum: Schema.Tuple([
    Schema.Literal("linkedin"),
    Schema.Literal("x"),
    Schema.Literal("instagram"),
    Schema.Literal("facebook"),
    Schema.Literal("tiktok"),
    Schema.Literal("youtube"),
    Schema.Literal("threads"),
    Schema.Literal("bluesky"),
  ]),
  type: Schema.Literal("string"),
});

const AdNetworkEnumSchema = Schema.Struct({
  enum: Schema.Tuple([
    Schema.Literal("meta"),
    Schema.Literal("google"),
    Schema.Literal("tiktok"),
    Schema.Literal("x"),
  ]),
  type: Schema.Literal("string"),
});

const isSocialPlatformEnum = Schema.is(SocialPlatformEnumSchema);
const isAdNetworkEnum = Schema.is(AdNetworkEnumSchema);

/**
 * Replaces Effect's JSON-safe non-finite number union (`anyOf: [number, "Infinity" | "-Infinity" | "NaN"]`)
 * and inline repeated enums with crisp `$ref` OpenAPI schemas so Fern generates idiomatic TypeScript & Python types.
 */
const sanitizeJsonNode = (node: Schema.Json): Schema.Json => {
  if (isNumericAnyOf(node)) {
    const [first] = node.anyOf;

    return { type: first.type };
  }

  if (isQueryVersionAnyOf(node)) {
    return {
      description:
        "Monotonic stream version cursor for read-your-writes consistency.",
      type: "integer",
    };
  }

  if (isSocialPlatformEnum(node)) {
    return { $ref: "#/components/schemas/SocialPlatform" };
  }

  if (isAdNetworkEnum(node)) {
    return { $ref: "#/components/schemas/AdNetwork" };
  }

  if (isJsonArray(node)) {
    return node.map(sanitizeJsonNode);
  }

  if (isJsonRecord(node)) {
    const next: Record<string, Schema.Json> = {};

    for (const [key, value] of Object.entries(node)) {
      next[key] = sanitizeJsonNode(value);
    }

    return next;
  }

  return node;
};

type OpenApiOperation = NonNullable<OpenApi.OpenAPISpecPathItem["post"]>;

type EnrichedOperation = Omit<OpenApiOperation, "security"> & {
  "x-fern-ignore"?: true;
  "x-fern-sdk-group-name"?: string;
  "x-fern-sdk-method-name"?: string;
  "x-fern-streaming"?: { readonly format: "sse" };
};

type HttpMethodKey = "get" | "post" | "put" | "patch" | "delete";

const HTTP_METHOD_KEYS: readonly HttpMethodKey[] = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
];

type EnrichedPathItem = Omit<
  OpenApi.OpenAPISpecPathItem,
  "get" | "post" | "put" | "patch" | "delete"
> & {
  get?: EnrichedOperation;
  post?: EnrichedOperation;
  put?: EnrichedOperation;
  patch?: EnrichedOperation;
  delete?: EnrichedOperation;
};

const extractCommandName = (routePath: string): string | undefined => {
  if (!routePath.startsWith("/v1/") || routePath.includes("{")) {
    return undefined;
  }

  return routePath.slice("/v1/".length);
};

interface MediaObjectWithExample {
  example?: Schema.Json;
  schema: { readonly $ref: string };
}

const buildRefMedia = (
  refPath: string,
  example: Schema.Json | undefined
): MediaObjectWithExample => {
  const media: MediaObjectWithExample = {
    schema: { $ref: refPath },
  };

  if (example !== undefined) {
    media.example = example;
  }

  return media;
};

const enrichRequestBody = (
  requestBody: OpenApiOperation["requestBody"],
  commandName: string | undefined,
  spec: FernEndpointSpec | undefined,
  extractedSchemas: Record<string, Schema.Json>
): OpenApiOperation["requestBody"] => {
  const rawJsonBody = requestBody?.content["application/json"];

  if (
    requestBody === undefined ||
    rawJsonBody === undefined ||
    commandName === undefined
  ) {
    return requestBody;
  }

  const decodedBodySchema = Schema.decodeSync(
    Schema.fromJsonString(Schema.Json)
  )(JSON.stringify(rawJsonBody.schema));

  if (!isCommandEnvelope(decodedBodySchema)) {
    return requestBody;
  }

  const inputSchemaName = `${commandName}Input`;
  const requestSchemaName = `${commandName}Request`;

  extractedSchemas[inputSchemaName] = sanitizeJsonNode(
    decodedBodySchema.properties.input
  );
  extractedSchemas[requestSchemaName] = {
    additionalProperties: false,
    description:
      spec?.summary ?? `Request envelope for ${commandName} command.`,
    properties: {
      commandId: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description:
          "Optional client-generated idempotency key so retries safely deduplicate.",
      },
      consistency: {
        anyOf: [
          { $ref: "#/components/schemas/ConsistencyMode" },
          { type: "null" },
        ],
        description:
          "Read-your-writes consistency mode (`strong` waits for projection catch-up; `eventual` returns immediately).",
      },
      input: {
        $ref: `#/components/schemas/${inputSchemaName}`,
        description: `Validated input payload for ${commandName}.`,
      },
    },
    required: ["input"],
    type: "object",
  };

  return {
    ...requestBody,
    content: {
      ...requestBody.content,
      "application/json": buildRefMedia(
        `#/components/schemas/${requestSchemaName}`,
        spec?.requestExample
      ),
    },
  };
};

const enrichResponses = (
  responses: OpenApiOperation["responses"],
  commandName: string | undefined,
  spec: FernEndpointSpec | undefined,
  extractedSchemas: Record<string, Schema.Json>
): OpenApiOperation["responses"] => {
  const existing200 = responses["200"];
  const json200 = existing200?.content?.["application/json"];

  if (existing200 === undefined || json200 === undefined) {
    return responses;
  }

  if (isNullReplyCommandReceipt(json200.schema)) {
    return {
      ...responses,
      "200": {
        ...existing200,
        content: {
          ...existing200.content,
          "application/json": buildRefMedia(
            "#/components/schemas/CommandReceipt",
            spec?.responseExample
          ),
        },
        description: "Command accepted and committed to the event log.",
      },
    };
  }

  if (commandName === undefined) {
    return responses;
  }

  const decoded200 = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(json200.schema)
  );

  if (!isAnyReplyCommandReceipt(decoded200)) {
    return responses;
  }

  const responseSchemaName = `${commandName}Response`;

  extractedSchemas[responseSchemaName] = {
    additionalProperties: false,
    description: `Commit receipt and typed reply returned by ${commandName}.`,
    properties: {
      commits: {
        description: "All event streams touched by this command.",
        items: { $ref: "#/components/schemas/StreamCommit" },
        type: "array",
      },
      reply: sanitizeJsonNode(decoded200.properties.reply),
      sig: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description: "Optional signed consistency token.",
      },
      stream: {
        description: "Primary aggregate stream identifier.",
        type: "string",
      },
      version: {
        description: "Committed monotonic stream version.",
        type: "integer",
      },
    },
    required: ["reply", "stream", "version", "commits"],
    type: "object",
  };

  return {
    ...responses,
    "200": {
      ...existing200,
      content: {
        ...existing200.content,
        "application/json": buildRefMedia(
          `#/components/schemas/${responseSchemaName}`,
          spec?.responseExample
        ),
      },
      description: "Command accepted and committed to the event log.",
    },
  };
};

const enrichOperation = (
  routePath: string,
  operation: OpenApiOperation,
  spec: FernEndpointSpec | undefined,
  extractedSchemas: Record<string, Schema.Json>
): EnrichedOperation => {
  // Drop Effect's operation-level `security: []` so every endpoint cleanly inherits top-level `bearerAuth`.
  const { security: _ignored, ...withoutEmptySecurity } = operation;

  const parameters = withoutEmptySecurity.parameters.map((param) => {
    const description = parameterDescriptions.get(param.name);

    if (param.name === "version") {
      return {
        ...param,
        description:
          description ??
          "Optional monotonic stream version returned by a prior command receipt for read-your-writes consistency.",
        schema: {
          description:
            "Monotonic stream version cursor for read-your-writes consistency.",
          type: "integer",
        },
      };
    }

    return description === undefined ? param : { ...param, description };
  });

  const commandName = extractCommandName(routePath);

  const requestBody = enrichRequestBody(
    withoutEmptySecurity.requestBody,
    commandName,
    spec,
    extractedSchemas
  );

  const responses = enrichResponses(
    withoutEmptySecurity.responses,
    commandName,
    spec,
    extractedSchemas
  );

  const enriched: EnrichedOperation = {
    ...withoutEmptySecurity,
    parameters,
    responses,
  };

  if (requestBody !== undefined) {
    enriched.requestBody = requestBody;
  }

  if (spec !== undefined) {
    enriched.summary = spec.summary;
    enriched.description = spec.description;
    enriched.tags = [spec.tag];
    enriched["x-fern-sdk-group-name"] = spec.group;
    enriched["x-fern-sdk-method-name"] = spec.method;

    if (spec.fernIgnore === true) {
      enriched["x-fern-ignore"] = true;
    }

    if (spec.streaming === "sse") {
      enriched["x-fern-streaming"] = { format: "sse" };
    }
  }

  return enriched;
};

const sdkDir = path.resolve(import.meta.dirname, "..");
const fernOpenApiDir = path.resolve(sdkDir, "fern/openapi");

mkdirSync(fernOpenApiDir, { recursive: true });

const baseDoc = buildPealOpenApiDocument();
const enrichedEntries: [string, EnrichedPathItem][] = [];
const extractedSchemas: Record<string, Schema.Json> = {};
let endpointCount = 0;

for (const [routePath, pathItem] of Object.entries(baseDoc.paths).toSorted(
  ([a], [b]) => a.localeCompare(b)
)) {
  const nextItem: EnrichedPathItem = { ...pathItem };

  for (const methodKey of HTTP_METHOD_KEYS) {
    const operation = pathItem[methodKey];

    if (operation === undefined) {
      continue;
    }

    const methodRouteKey = `${methodKey.toUpperCase()} ${routePath}`;

    const spec =
      fernEndpointMap.get(methodRouteKey) ?? fernEndpointMap.get(routePath);

    if (spec === undefined) {
      throw new Error(
        `Missing Fern endpoint metadata in packages/sdk/src/export-openapi.ts for route: ${methodRouteKey}`
      );
    }

    endpointCount += 1;
    nextItem[methodKey] = enrichOperation(
      routePath,
      operation,
      spec,
      extractedSchemas
    );
  }

  enrichedEntries.push([routePath, nextItem]);
}

const rawBaseSchemas = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
  JSON.stringify(baseDoc.components.schemas)
);

const sanitizedBaseSchemas = isJsonRecord(rawBaseSchemas)
  ? Object.fromEntries(
      Object.entries(rawBaseSchemas).map(([k, v]) => [k, sanitizeJsonNode(v)])
    )
  : {};

const sortedExtractedSchemas = Object.fromEntries(
  Object.entries(extractedSchemas).toSorted(([a], [b]) => a.localeCompare(b))
);

const sanitizedPaths = sanitizeJsonNode(
  Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(Object.fromEntries(enrichedEntries))
  )
);

const cleanFernDoc = {
  ...baseDoc,
  components: {
    ...baseDoc.components,
    schemas: {
      ...sanitizedBaseSchemas,
      AdNetwork: {
        description: "Supported paid advertising networks in Peal V2.",
        enum: ["meta", "google", "tiktok", "x"],
        type: "string",
      },
      CommandReceipt: {
        additionalProperties: false,
        description:
          "Read-your-writes commit receipt returned by Peal domain commands. Pass `stream` and `version` to subsequent view reads to guarantee immediate consistency.",
        example: commandReceiptExample,
        properties: {
          commits: {
            description: "All event streams touched by this command.",
            items: { $ref: "#/components/schemas/StreamCommit" },
            type: "array",
          },
          reply: {
            description: "Empty reply payload for void domain commands.",
            type: "null",
          },
          sig: {
            anyOf: [{ type: "string" }, { type: "null" }],
            description: "Optional signed consistency token.",
          },
          stream: {
            description: "Primary aggregate stream identifier.",
            type: "string",
          },
          version: {
            description: "Committed monotonic stream version.",
            type: "integer",
          },
        },
        required: ["reply", "stream", "version", "commits"],
        type: "object",
      },
      ConsistencyMode: {
        description:
          "Command consistency mode (`strong` awaits projection catch-up; `eventual` returns immediately).",
        enum: ["strong", "eventual"],
        type: "string",
      },
      SocialPlatform: {
        description:
          "One of the 8 social publishing networks natively supported by Peal.",
        enum: [...allSocialPlatforms],
        type: "string",
      },
      StreamCommit: {
        additionalProperties: false,
        description:
          "Individual event stream commit entry inside a CommandReceipt.",
        properties: {
          sig: {
            anyOf: [{ type: "string" }, { type: "null" }],
          },
          stream: {
            type: "string",
          },
          version: {
            type: "integer",
          },
        },
        required: ["stream", "version"],
        type: "object",
      },
      ...sortedExtractedSchemas,
    },
    securitySchemes: {
      ...baseDoc.components.securitySchemes,
      bearerAuth: {
        bearerFormat: "API Key or OAuth 2.1 Token",
        description:
          "Authenticate with a Peal API key (`PEAL_API_KEY`) or OAuth 2.1 bearer token.",
        scheme: "bearer",
        type: "http",
      },
    },
  },
  info: {
    ...baseDoc.info,
    contact: {
      email: "hello@peal.social",
      name: "Peal Team",
      url: "https://peal.social/docs",
    },
    license: {
      identifier: "Apache-2.0",
      name: "Apache-2.0 (SDKs & OpenAPI contract; server is AGPL-3.0-only)",
    },
  },
  paths: sanitizedPaths,
  security: [{ bearerAuth: [] }],
  servers: [
    {
      description: "Peal Cloud API",
      url: "https://api.peal.social",
      "x-fern-server-name": "Production",
    },
    {
      description: "Local / Self-Hosted",
      url: "http://127.0.0.1:4000",
      "x-fern-server-name": "Local",
    },
  ],
  tags: resourceTags,
  "x-fern-global-headers": [
    {
      alias: "posthogSessionId",
      header: "X-PostHog-Session-Id",
      optional: true,
    },
  ],
};

writeFileSync(
  path.resolve(fernOpenApiDir, "openapi.json"),
  `${JSON.stringify(cleanFernDoc, null, 2)}\n`,
  "utf-8"
);

process.stdout.write(
  `Exported packages/sdk/fern/openapi/openapi.json (${String(endpointCount)} endpoints, under Fern's 200-endpoint free limit).\n`
);
