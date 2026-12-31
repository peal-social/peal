import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildPealOpenApiDocument } from "@peal/domain";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

interface FernEndpointSpec {
  readonly description: string;
  /**
   * Keeps the endpoint in the API reference and out of the SDKs, because an API key can never
   * call it or because another method does the same job better.
   */
  readonly fernIgnore?: true;
  readonly group: string;
  /**
   * The server honours `Idempotency-Key` here. The SDKs then send one key per call and repeat it on
   * every retry, so a lost answer can't do the work twice.
   */
  readonly idempotent?: true;
  readonly method: string;
  /** Lets the SDKs fetch the next pages by themselves, from `data` and `pagination.nextCursor`. */
  readonly paginated?: true;
  readonly requestExample?: Schema.Json;
  readonly responseExample?: Schema.Json;
  readonly streaming?: "sse";
  readonly summary: string;
  readonly tag: string;
}

const commandReceipt = {
  commits: [
    { sig: null, stream: "post:ws_northstar:post_q4_launch", version: 1 },
  ],
  reply: null,
  sig: null,
  stream: "post:ws_northstar:post_q4_launch",
  version: 1,
};

const commandReceiptExample: Schema.Json = commandReceipt;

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
        "Lists the social and ad networks this Peal server has switched on, with the API version it uses for each.",
      group: "capabilities",
      method: "get",
      summary: "Get capabilities",
      tag: "Capabilities",
    },
  ],
  [
    "GET /v1/profiles",
    {
      description:
        "Lists the customer profiles in your workspace. Filter by `externalId` to find one by your own ID.",
      group: "profiles",
      method: "list",
      paginated: true,
      summary: "List profiles",
      tag: "Profiles",
    },
  ],
  [
    "POST /v1/profiles",
    {
      description:
        "Creates a profile that groups one customer's accounts. To create or update in one call, use the upsert endpoint.",
      group: "profiles",
      idempotent: true,
      method: "create",
      summary: "Create a profile",
      tag: "Profiles",
    },
  ],
  [
    "GET /v1/profiles/{profileId}",
    {
      description: "Returns one customer profile.",
      group: "profiles",
      method: "get",
      summary: "Get a profile",
      tag: "Profiles",
    },
  ],
  [
    "PUT /v1/profiles/by-external/{externalId}",
    {
      description:
        "Creates a profile for your own customer ID, or updates it if it already exists. You can call it as often as you like.",
      group: "profiles",
      method: "upsertByExternalId",
      summary: "Create or update a profile",
      tag: "Profiles",
    },
  ],
  [
    "POST /v1/connect-sessions",
    {
      description:
        "Creates a link where one of your customers can connect a social account. It covers one platform and works once.",
      group: "connectSessions",
      idempotent: true,
      method: "create",
      summary: "Create a connect session",
      tag: "Connections",
    },
  ],
  [
    "GET /v1/connect-sessions/{sessionId}",
    {
      description:
        "Returns a connect session's status, so you can tell whether the customer finished.",
      group: "connectSessions",
      method: "get",
      summary: "Get a connect session",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/connect-sessions/{sessionId}/finalize",
    {
      description:
        "Completes a session by choosing which connected accounts to keep. The accounts have to be connected first.",
      group: "connectSessions",
      method: "finalize",
      summary: "Finish a connect session",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/connections/bluesky/app-password",
    {
      description:
        "Connects a Bluesky account with its handle and an app password. Peal stores the password encrypted.",
      group: "connections",
      idempotent: true,
      method: "connectBlueskyAppPassword",
      summary: "Connect Bluesky with an app password",
      tag: "Connections",
    },
  ],
  [
    "POST /v1/media/uploads",
    {
      description:
        "Returns an address to send your file to. Files over 90 MB are split into parts.",
      group: "media",
      idempotent: true,
      method: "initiateUpload",
      summary: "Start an upload",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/uploads/{mediaId}/parts/resign",
    {
      description:
        "Returns new addresses for parts of a large upload whose addresses have expired.",
      group: "media",
      method: "resignUploadParts",
      summary: "Renew upload addresses",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/uploads/{mediaId}/complete",
    {
      description:
        "Marks the file as ready to use in posts. For a file sent in parts, include each part's `etag`.",
      group: "media",
      method: "completeUpload",
      summary: "Finish an upload",
      tag: "Media",
    },
  ],
  [
    "DELETE /v1/media/uploads/{mediaId}",
    {
      description:
        "Stops an unfinished upload and removes the parts you've already sent.",
      group: "media",
      method: "abortUpload",
      summary: "Cancel an upload",
      tag: "Media",
    },
  ],
  [
    "POST /v1/media/from-url",
    {
      description:
        "Adds a file that's already online. The address has to be public, use HTTPS, and stay available until the post is published.",
      group: "media",
      idempotent: true,
      method: "fromUrl",
      summary: "Add media from a URL",
      tag: "Media",
    },
  ],
  [
    "POST /v1/posts/validate",
    {
      description:
        "Checks text and media against each network's rules without saving anything. `issues` would stop the post from publishing; `warnings` wouldn't.",
      group: "posts",
      method: "validate",
      summary: "Check a post",
      tag: "Posts",
    },
  ],
  [
    "POST /v1/posts/{postId}/targets/{targetId}/retry",
    {
      description:
        "Publishes again to a target that failed. Targets that are already live are left alone.",
      group: "posts",
      method: "retryTarget",
      summary: "Retry a failed target",
      tag: "Posts",
    },
  ],
  [
    "POST /v1/posts/{postId}/approve",
    {
      description:
        "Approves a post so it can be scheduled. YouTube posts created by an agent or an API key need this first. Send the `revision` you reviewed. If the post changed since, the call returns `409`.",
      fernIgnore: true,
      group: "posts",
      method: "approve",
      summary: "Approve a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/AcceptInvitation",
    {
      description:
        "Adds the signed-in person to the workspace that invited them.",
      fernIgnore: true,
      group: "workspaces",
      method: "acceptInvitation",
      summary: "Accept an invitation",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/ApproveAdChange",
    {
      description:
        "Approves a proposed ad change. Peal checks it against the account's limits, applies it, and confirms it on the ad network.",
      fernIgnore: true,
      group: "ads",
      method: "approveChange",
      requestExample: {
        commandId: "cmd_approve_prop_meta_01",
        consistency: "strong",
        input: {
          adAccountId: "ad_meta_northstar",
          expectedDailyBudgetCents: 12_000,
          proposalId: "prop_meta_01",
          remainingDaysInMonth: 15,
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Approve an ad change",
      tag: "Ads",
    },
  ],
  [
    "/v1/CancelPost",
    {
      description:
        "Cancels a post that hasn't been published. It can't be undone, and it fails once publishing has started.",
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
        "Cancels the workspace's plan. Set `cancelImmediately` to `false` to keep it until the end of the paid period.",
      fernIgnore: true,
      group: "billing",
      method: "cancelSubscription",
      summary: "Cancel the subscription",
      tag: "Billing",
    },
  ],
  [
    "/v1/ChangeMemberRole",
    {
      description:
        "Makes a member an `owner`, `editor`, or `approver`. A workspace always keeps at least one owner.",
      fernIgnore: true,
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
        "Allows or blocks approved changes on an ad account, and sets its daily cap and monthly ceiling.",
      fernIgnore: true,
      group: "ads",
      method: "configureWrites",
      summary: "Set ad account limits",
      tag: "Ads",
    },
  ],
  [
    "/v1/ConfigureQueueSlots",
    {
      description:
        "Replaces the workspace's weekly queue slots. Send the full list each time. `dayOfWeek` runs from 0 (Sunday) to 6 (Saturday).",
      group: "queues",
      method: "configureSlots",
      summary: "Set queue slots",
      tag: "Queues",
    },
  ],
  [
    "/v1/ConfigureXGuardrail",
    {
      description:
        "Chooses whether X posts use the plan's monthly number or your own X app.",
      fernIgnore: true,
      group: "billing",
      method: "configureXGuardrail",
      summary: "Set X spending",
      tag: "Billing",
    },
  ],
  [
    "/v1/ConnectAdAccount",
    {
      description:
        "Adds an ad account, which starts as read-only. The Peal app calls this for you after sign-in on the ad network.",
      fernIgnore: true,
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
        "Adds a social account. The Peal app calls this for you after sign-in on the network. To connect accounts from your own product, use connect sessions.",
      fernIgnore: true,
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
        "Creates a link where a client can connect their accounts to your workspace without a Peal login. Peal makes the link and returns it once, as `connectUrl`. `expiresAt` can be at most 30 days away.",
      fernIgnore: true,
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
          workspaceId: "ws_northstar",
        },
      },
      responseExample: {
        ...commandReceipt,
        reply: {
          connectLinkId: "lnk_northstar_q4",
          connectUrl: "https://app.peal.social/connect/con_demo",
        },
      },
      summary: "Create a client connect link",
      tag: "Connections",
    },
  ],
  [
    "/v1/CreatePost",
    {
      description:
        "Saves a new draft for one or more networks. It doesn't check the content, so call the validate endpoint before you schedule.",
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
              text: "Our winter blend is back.",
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
      summary: "Create a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/CreateReviewBatch",
    {
      description:
        "Groups up to 100 posts into a review link that a client can open without an account. Peal makes the link and returns it once, as `reviewUrl`. `expiresAt` can be at most 30 days away.",
      group: "reviews",
      method: "createBatch",
      requestExample: {
        commandId: "cmd_review_batch_wk51",
        input: {
          expiresAt: "2026-12-22T23:59:59.000Z",
          postIds: ["post_q4_launch"],
          reviewBatchId: "rev_wk51_northstar",
          title: "Week of Dec 15–21",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: {
        ...commandReceipt,
        reply: {
          reviewBatchId: "rev_wk51_northstar",
          reviewUrl: "https://app.peal.social/review/rev_demo",
        },
      },
      summary: "Create a review batch",
      tag: "Reviews",
    },
  ],
  [
    "/v1/CreateWorkspace",
    {
      description:
        "Creates a workspace owned by the signed-in person. Peal generates its id and returns it in `reply.workspaceId`. If you send a `workspaceId`, it is ignored. Send a `commandId` so a retry returns the same workspace. Without one, each request creates another.",
      fernIgnore: true,
      group: "workspaces",
      method: "create",
      summary: "Create a workspace",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/DeleteMediaAsset",
    {
      description: "Deletes a file from the media library.",
      group: "media",
      method: "delete",
      summary: "Delete media",
      tag: "Media",
    },
  ],
  [
    "/v1/DisconnectAdAccount",
    {
      description: "Disconnects an ad account and deletes its stored access.",
      fernIgnore: true,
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
        "Disconnects a social account and deletes its stored access. Posts that are already live stay up.",
      fernIgnore: true,
      group: "connections",
      method: "disconnect",
      summary: "Disconnect a social account",
      tag: "Connections",
    },
  ],
  [
    "/v1/EraseWorkspace",
    {
      description:
        "Permanently deletes the workspace with its posts, media, analytics, and account access. It can't be undone.",
      fernIgnore: true,
      group: "workspaces",
      method: "erase",
      summary: "Delete a workspace",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/InviteMember",
    {
      description:
        "Emails someone an invitation to join as an `owner`, `editor`, or `approver`.",
      fernIgnore: true,
      group: "workspaces",
      method: "inviteMember",
      summary: "Invite a member",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/IssueApiKey",
    {
      description: "Creates an API key with the scopes you choose.",
      fernIgnore: true,
      group: "workspaces",
      method: "issueApiKey",
      summary: "Create an API key",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/MarkMediaReady",
    {
      description:
        "Marks a reserved file as uploaded and records its size and dimensions. Most integrations should finish uploads with the complete endpoint instead.",
      fernIgnore: true,
      group: "media",
      method: "markReady",
      summary: "Confirm an upload",
      tag: "Media",
    },
  ],
  [
    "/v1/ProposeAdChange",
    {
      description:
        "Creates a Change Sheet that waits for an owner's approval. Nothing changes on the ad network until then. Most integrations should use the change sheets endpoint instead, which makes the ID for you.",
      fernIgnore: true,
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
            "Return on ad spend reached 3.8x over the last seven days.",
          targetRef: "adset_q4_retarg",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Propose an ad change",
      tag: "Ads",
    },
  ],
  [
    "/v1/RecordReviewDecision",
    {
      description:
        "Records whether a reviewer approved a post in a batch or asked for changes. Send the `revision` the reviewer saw. If the post changed since, the call returns `PostContentChanged`. The post itself doesn't change.",
      fernIgnore: true,
      group: "reviews",
      method: "recordDecision",
      summary: "Record a review decision",
      tag: "Reviews",
    },
  ],
  [
    "/v1/RegisterWebhookEndpoint",
    {
      description:
        "Adds an HTTPS address that Peal calls when the events you choose happen.",
      fernIgnore: true,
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
      summary: "Add a webhook",
      tag: "Webhooks",
    },
  ],
  [
    "/v1/RejectAdChange",
    {
      description: "Rejects a proposed ad change, with a reason.",
      fernIgnore: true,
      group: "ads",
      method: "rejectChange",
      summary: "Reject an ad change",
      tag: "Ads",
    },
  ],
  [
    "/v1/RemoveMember",
    {
      description:
        "Removes someone from the workspace. The last owner can't be removed.",
      fernIgnore: true,
      group: "workspaces",
      method: "removeMember",
      summary: "Remove a member",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RemovePaymentMethod",
    {
      description:
        "Deletes the workspace's saved card. Cancel an active subscription first.",
      fernIgnore: true,
      group: "billing",
      method: "removePaymentMethod",
      summary: "Remove the saved card",
      tag: "Billing",
    },
  ],
  [
    "/v1/RenameWorkspace",
    {
      description: "Changes the workspace's name and timezone.",
      fernIgnore: true,
      group: "workspaces",
      method: "rename",
      summary: "Update a workspace",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/ReserveMediaUpload",
    {
      description:
        "Registers a file before it's uploaded. Most integrations should start uploads with the uploads endpoint instead, which also returns an address to send the file to.",
      fernIgnore: true,
      group: "media",
      method: "reserveUpload",
      requestExample: {
        commandId: "cmd_reserve_media_01",
        input: {
          byteSize: 28_400_000,
          contentType: "video/mp4",
          fileName: "warehouse-reel-v3-original.mp4",
          mediaId: "med_reel_q4",
          storageKey:
            "workspaces/ws_northstar/media/med_reel_q4/warehouse-reel-v3-original.mp4",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: commandReceiptExample,
      summary: "Reserve a media file",
      tag: "Media",
    },
  ],
  [
    "/v1/ReviewPost",
    {
      description:
        "Approves a post, or sends it back to draft with a comment. Send the `revision` you reviewed. If the post changed since, the call returns `PostContentChanged`.",
      fernIgnore: true,
      group: "posts",
      method: "review",
      summary: "Review a post",
      tag: "Posts",
    },
  ],
  [
    "/v1/RevokeApiKey",
    {
      description: "Revokes an API key. It stops working right away.",
      fernIgnore: true,
      group: "workspaces",
      method: "revokeApiKey",
      summary: "Revoke an API key",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RevokeConnectLink",
    {
      description:
        "Turns off a client connect link. Accounts it already connected stay connected.",
      fernIgnore: true,
      group: "connections",
      method: "revokeConnectLink",
      summary: "Revoke a client connect link",
      tag: "Connections",
    },
  ],
  [
    "/v1/RevokeInvitation",
    {
      description: "Cancels an invitation that hasn't been accepted.",
      fernIgnore: true,
      group: "workspaces",
      method: "revokeInvitation",
      summary: "Revoke an invitation",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/RevokeReviewBatch",
    {
      description:
        "Turns off a client review link. Decisions already made are kept.",
      group: "reviews",
      method: "revokeBatch",
      summary: "Revoke a review batch",
      tag: "Reviews",
    },
  ],
  [
    "/v1/RevokeWebhookEndpoint",
    {
      description: "Stops sending events to an address.",
      fernIgnore: true,
      group: "webhooks",
      method: "revoke",
      summary: "Remove a webhook",
      tag: "Webhooks",
    },
  ],
  [
    "/v1/RollbackAdChange",
    {
      description: "Restores the value from before a verified change.",
      fernIgnore: true,
      group: "ads",
      method: "rollbackChange",
      requestExample: {
        commandId: "cmd_rollback_prop_meta_01",
        consistency: "strong",
        input: {
          adAccountId: "ad_meta_northstar",
          proposalId: "prop_meta_01",
          workspaceId: "ws_northstar",
        },
      },
      responseExample: adReceiptExample,
      summary: "Undo an ad change",
      tag: "Ads",
    },
  ],
  [
    "/v1/SchedulePost",
    {
      description:
        "Sets when a post publishes, in UTC. Use the current time to publish as soon as possible. YouTube posts from an agent or an API key need a person's approval first.",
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
    "/v1/ResumeSocialAccount",
    {
      description:
        "Puts a paused account back to work. Accounts are paused when a workspace has more than its plan covers. If the plan has no room, you get a 403. On Scale, each account past 100 costs $1 a month.",
      fernIgnore: true,
      group: "connections",
      method: "resumeSocialAccount",
      summary: "Resume a paused account",
      tag: "Connections",
    },
  ],
  [
    "/v1/SetXAnalyticsOptIn",
    {
      description:
        "Turns stats on or off for one X account. X charges $0.005 for each read, so they're off by default.",
      fernIgnore: true,
      group: "connections",
      method: "setXAnalyticsOptIn",
      summary: "Turn X analytics on or off",
      tag: "Connections",
    },
  ],
  [
    "/v1/SubmitPostForReview",
    {
      description: "Asks an owner or approver to review a draft.",
      group: "posts",
      method: "submitForReview",
      summary: "Send a post for review",
      tag: "Posts",
    },
  ],
  [
    "/v1/UpdatePost",
    {
      description:
        "Replaces a post's text, media, and targets, and returns its new `revision`. A scheduled or approved post goes back to draft.",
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
        "Returns connected ad accounts, campaigns, and proposed changes.",
      group: "ads",
      method: "get",
      summary: "List ad accounts and changes",
      tag: "Ads",
    },
  ],
  [
    "/v1/WorkspaceAds/{key}/watch",
    {
      description:
        "Sends the current ad accounts and proposed changes, then again whenever something changes.",
      group: "ads",
      method: "watch",
      streaming: "sse",
      summary: "Stream ad updates",
      tag: "Ads",
    },
  ],
  [
    "/v1/WorkspaceAnalytics/{key}",
    {
      description:
        "Returns post results and ad results for the workspace, kept separate. Needs the `ads:read` scope. To filter or page through results, use the list endpoints instead.",
      fernIgnore: true,
      group: "analytics",
      method: "get",
      summary: "Get workspace analytics",
      tag: "Analytics",
    },
  ],
  [
    "/v1/WorkspaceOrganicAnalytics/{key}",
    {
      description:
        "Returns post results for the workspace, without any ad results. To filter or page through results, use the list endpoints instead.",
      fernIgnore: true,
      group: "analytics",
      method: "getOrganic",
      summary: "Get workspace post results",
      tag: "Analytics",
    },
  ],
  [
    "/v1/WorkspaceConnections/{key}",
    {
      description:
        "Returns connected social accounts with their status, and active client connect links.",
      group: "connections",
      method: "get",
      summary: "List connections",
      tag: "Connections",
    },
  ],
  [
    "/v1/WorkspaceConnections/{key}/watch",
    {
      description:
        "Sends the current connections, then again whenever one is added, removed, or needs reconnecting.",
      group: "connections",
      method: "watch",
      streaming: "sse",
      summary: "Stream connection updates",
      tag: "Connections",
    },
  ],
  [
    "/v1/WorkspaceEntitlements/{key}",
    {
      description:
        "Returns the workspace's plan, its limits, and X usage this month.",
      group: "billing",
      method: "getEntitlements",
      summary: "Get plan limits",
      tag: "Billing",
    },
  ],
  [
    "/v1/WorkspaceKeys/{key}",
    {
      description:
        "Lists API keys with their name, scopes, and status. It never returns the keys themselves.",
      group: "workspaces",
      method: "getKeys",
      summary: "List API keys",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/WorkspaceMembers/{key}",
    {
      description:
        "Lists members with their roles, and invitations that are still open.",
      group: "workspaces",
      method: "getMembers",
      summary: "List members",
      tag: "Workspaces",
    },
  ],
  [
    "/v1/WorkspacePosts/{key}",
    {
      description:
        "Returns the workspace's posts with their status and targets. In a workspace with a lot of text, the oldest published and cancelled posts come without `parts`, and then no longer at all.",
      group: "posts",
      method: "get",
      summary: "List posts",
      tag: "Posts",
    },
  ],
  [
    "/v1/WorkspacePosts/{key}/watch",
    {
      description:
        "Sends the current posts, then again whenever one changes status.",
      group: "posts",
      method: "watch",
      streaming: "sse",
      summary: "Stream post updates",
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
        "Returns review batches with how many posts have been decided.",
      group: "reviews",
      method: "get",
      summary: "List review batches",
      tag: "Reviews",
    },
  ],
  [
    "GET /v1/analytics/posts",
    {
      description:
        "Returns results for each post. A metric the network doesn't provide is `null`. While a new account's history loads, the response is `202`.",
      group: "analytics",
      method: "listPostMetrics",
      summary: "List post metrics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/accounts",
    {
      description:
        "Returns followers and totals for each account. A metric the network doesn't provide is `null`.",
      group: "analytics",
      method: "listAccountMetrics",
      paginated: true,
      summary: "List account metrics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/ads",
    {
      description:
        "Returns daily ad results. Amounts are in the ad account's currency, in its smallest unit.",
      group: "analytics",
      method: "listPaidAdMetrics",
      paginated: true,
      summary: "List ad metrics",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/analytics/delta",
    {
      description:
        "Returns rows added or updated since a cursor. Leave out `since` to start from the beginning. Without the `ads:read` scope, ad results are left out.",
      group: "analytics",
      method: "getDelta",
      summary: "Get what changed",
      tag: "Analytics",
    },
  ],
  [
    "GET /v1/usage",
    {
      description:
        "Returns the plan, connected accounts, posts published this month, and failed webhook deliveries.",
      group: "billing",
      method: "getUsage",
      summary: "Get usage",
      tag: "Billing",
    },
  ],
  [
    "POST /v1/webhooks/endpoints/{endpointId}/test",
    {
      description: "Sends a signed test event to a webhook.",
      group: "webhooks",
      idempotent: true,
      method: "sendTest",
      summary: "Send a test event",
      tag: "Webhooks",
    },
  ],
  [
    "POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay",
    {
      description: "Sends a failed webhook delivery again.",
      group: "webhooks",
      method: "replayDelivery",
      summary: "Replay a failed delivery",
      tag: "Webhooks",
    },
  ],
  [
    "POST /v1/ads/connections/sessions",
    {
      description:
        "Creates the link an owner opens to sign in to an ad network.",
      fernIgnore: true,
      group: "ads",
      method: "createConnectSession",
      summary: "Start connecting an ad account",
      tag: "Ads",
    },
  ],
  [
    "DELETE /v1/ads/connections/{connectionId}",
    {
      description: "Disconnects an ad account and deletes its stored access.",
      fernIgnore: true,
      group: "ads",
      method: "disconnectConnection",
      summary: "Remove an ad connection",
      tag: "Ads",
    },
  ],
  [
    "PATCH /v1/ads/accounts/{adAccountId}",
    {
      description:
        "Allows or blocks approved changes on an ad account, and sets its spending limits and the largest budget change allowed.",
      fernIgnore: true,
      group: "ads",
      method: "updateAccountSafety",
      summary: "Update ad account safety",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets",
    {
      description:
        "Proposes an ad change that waits for an owner's approval. A budget change of more than 50% is refused by default, and more than 20% adds a warning.",
      group: "ads",
      idempotent: true,
      method: "proposeChangeSheet",
      summary: "Create a Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "GET /v1/ads/change-sheets/{changeSheetId}",
    {
      description: "Returns a proposed ad change and its status.",
      group: "ads",
      method: "getChangeSheet",
      summary: "Get a Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/approve",
    {
      description:
        "Approves a proposed ad change, applies it, and confirms it on the ad network.",
      fernIgnore: true,
      group: "ads",
      method: "approveChangeSheet",
      summary: "Approve a Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/reject",
    {
      description: "Rejects a proposed ad change.",
      fernIgnore: true,
      group: "ads",
      method: "rejectChangeSheet",
      summary: "Reject a Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "POST /v1/ads/change-sheets/{changeSheetId}/rollback",
    {
      description: "Restores the value from before a verified change.",
      fernIgnore: true,
      group: "ads",
      method: "rollbackChangeSheet",
      summary: "Undo a Change Sheet",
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
  ["key", "Your workspace's ID, such as `ws_northstar`."],
  ["sig", "The `sig` from a write's receipt, if it has one."],
  [
    "stream",
    "The `stream` from a write's receipt. Send it with `version` to be sure the result includes that write.",
  ],
  ["version", "The `version` from a write's receipt."],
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
      description: "The `version` from a write's receipt.",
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
  "x-fern-idempotent"?: true;
  "x-fern-ignore"?: true;
  "x-fern-pagination"?: {
    readonly cursor: string;
    readonly next_cursor: string;
    readonly results: string;
  };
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
          "Makes retries safe. Send the same ID with the same input and Peal applies it once.",
      },
      consistency: {
        anyOf: [
          { $ref: "#/components/schemas/ConsistencyMode" },
          { type: "null" },
        ],
        description:
          "`strong` waits until lists include this change. `eventual` returns right away.",
      },
      input: {
        $ref: `#/components/schemas/${inputSchemaName}`,
        description: "The fields for this action.",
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

const SseEnvelopeSchema = Schema.Struct({
  properties: Schema.Struct({
    data: Schema.Struct({ contentSchema: JsonRecordSchema }),
  }),
});

const enrichResponses = (
  responses: OpenApiOperation["responses"],
  commandName: string | undefined,
  spec: FernEndpointSpec | undefined,
  extractedSchemas: Record<string, Schema.Json>
): OpenApiOperation["responses"] => {
  const existing200 = responses["200"];
  const json200 = existing200?.content?.["application/json"];
  const sse200 = existing200?.content?.["text/event-stream"];

  // Effect describes a stream as `{ event, id, data }`, with the payload as a JSON string.
  // Fern reads the schema as the payload itself, so without this the SDKs type every
  // update as the envelope instead of `{ state, cursor, position }`.
  if (existing200 !== undefined && sse200 !== undefined) {
    const envelope = Schema.decodeUnknownSync(SseEnvelopeSchema)(sse200.schema);

    return {
      ...responses,
      "200": {
        ...existing200,
        content: {
          "text/event-stream": {
            ...sse200,
            schema: { ...envelope.properties.data.contentSchema },
          },
        },
      },
    };
  }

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

/** Query parameters arrive as strings, so Effect exports them all as `string`. */
const queryParameterSchemas = new Map<string, Record<string, Schema.Json>>([
  ["limit", { minimum: 1, type: "integer" }],
  ["network", { $ref: "#/components/schemas/AdNetwork" }],
  ["platform", { $ref: "#/components/schemas/SocialPlatform" }],
  [
    "version",
    {
      description: "The `version` from a write's receipt.",
      type: "integer",
    },
  ],
]);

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

    const querySchema = queryParameterSchemas.get(param.name);

    const typed =
      param.in === "query" && querySchema !== undefined
        ? { ...param, schema: querySchema }
        : param;

    return description === undefined ? typed : { ...typed, description };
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

    if (spec.idempotent === true) {
      enriched["x-fern-idempotent"] = true;
    }

    if (spec.paginated === true) {
      enriched["x-fern-pagination"] = {
        cursor: "$request.cursor",
        next_cursor: "$response.pagination.nextCursor",
        results: "$response.data",
      };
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
        description: "The ad network.",
        enum: ["meta", "google", "tiktok", "x"],
        type: "string",
      },
      CommandReceipt: {
        additionalProperties: false,
        description:
          "What a write returns. Pass `stream` and `version` to a read to be sure it includes this write.",
        example: commandReceiptExample,
        properties: {
          commits: {
            description: "All event streams touched by this command.",
            items: { $ref: "#/components/schemas/StreamCommit" },
            type: "array",
          },
          reply: {
            description:
              "Always `null` for actions that don't return anything.",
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
          "`strong` waits until lists include this change. `eventual` returns right away.",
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
  "x-fern-idempotency-headers": [
    { header: "Idempotency-Key", name: "idempotencyKey" },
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
