import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

import { buildPealOpenApiDocument } from "../packages/domain/src/Apis.api.ts";

interface FernEndpointSpec {
  readonly description: string;
  readonly group: string;
  readonly method: string;
  readonly streaming?: "sse";
  readonly summary: string;
  readonly tag: string;
}

/**
 * ElevenLabs-style clean resource namespace, summary, and docstring metadata
 * for every Peal V2 endpoint (`client.posts.create()`, `client.connections.get()`,
 * `client.ads.proposeChange()`, `client.posts.watch()`, etc.).
 */
const fernEndpointEntries: readonly (readonly [string, FernEndpointSpec])[] = [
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
        "Human-owner-only approval of a pending Meta or Google Ads Change Sheet proposal. Executes the change live and verifies post-write state.",
      group: "ads",
      method: "approveChange",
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
    "/v1/ChangePlanTier",
    {
      description:
        "Switches the workspace between flat USD plans (`free`, `pro`, `agency`, `scale`).",
      group: "billing",
      method: "changePlanTier",
      summary: "Change workspace plan tier",
      tag: "Billing",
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
      summary: "Create a client OAuth connect link",
      tag: "Connections",
    },
  ],
  [
    "/v1/CreatePost",
    {
      description:
        "Creates a multi-network social post draft validated against each network's live text, media, and X $0.20 link-post rules.",
      group: "posts",
      method: "create",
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
    "/v1/InitializeBilling",
    {
      description:
        "Initializes flat USD billing state and default X API spend guardrails for a workspace.",
      group: "billing",
      method: "initialize",
      summary: "Initialize workspace billing",
      tag: "Billing",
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
      summary: "Propose an Ads Change Sheet",
      tag: "Ads",
    },
  ],
  [
    "/v1/RecordOrganicPostMetrics",
    {
      description:
        "Ingests Day-1 organic metrics for both Peal-scheduled and native platform posts while preserving exact origin attribution.",
      group: "analytics",
      method: "recordOrganicMetrics",
      summary: "Record organic post metrics",
      tag: "Analytics",
    },
  ],
  [
    "/v1/RecordPaidCampaignSnapshot",
    {
      description:
        "Ingests a paid Meta Ads or Google Ads performance snapshot with explicit attribution window metadata, strictly separated from organic metrics.",
      group: "analytics",
      method: "recordPaidSnapshot",
      summary: "Record paid campaign snapshot",
      tag: "Analytics",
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
];

const fernEndpointMap = new Map(fernEndpointEntries);

const resourceTags = [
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
      "Flat USD plan tiers, X API $0.20 link-post guardrails, and 1-click self-serve cancellation and card removal.",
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

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Json);
const JsonArraySchema = Schema.Array(Schema.Json);

const isNumericAnyOf = Schema.is(NumericAnyOfSchema);
const isQueryVersionAnyOf = Schema.is(QueryVersionAnyOfSchema);
const isNullReplyCommandReceipt = Schema.is(NullReplyCommandReceiptSchema);
const isJsonRecord = Schema.is(JsonRecordSchema);
const isJsonArray = Schema.is(JsonArraySchema);

/**
 * Replaces Effect's JSON-safe non-finite number union (`anyOf: [number, "Infinity" | "-Infinity" | "NaN"]`)
 * with crisp OpenAPI `number` / `integer` schemas so Fern generates idiomatic TypeScript & Python types.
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
  "x-fern-sdk-group-name"?: string;
  "x-fern-sdk-method-name"?: string;
  "x-fern-streaming"?: { readonly format: "sse" };
};

type EnrichedPathItem = Omit<OpenApi.OpenAPISpecPathItem, "get" | "post"> & {
  readonly get?: EnrichedOperation;
  readonly post?: EnrichedOperation;
};

const enrichOperation = (
  operation: OpenApiOperation,
  spec: FernEndpointSpec | undefined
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

  const existing200 = withoutEmptySecurity.responses["200"];
  const json200 = existing200?.content?.["application/json"];

  const responses =
    existing200 !== undefined &&
    json200 !== undefined &&
    isNullReplyCommandReceipt(json200.schema)
      ? {
          ...withoutEmptySecurity.responses,
          "200": {
            ...existing200,
            content: {
              ...existing200.content,
              "application/json": {
                ...json200,
                schema: { $ref: "#/components/schemas/CommandReceipt" },
              },
            },
            description: "Command accepted and committed to the event log.",
          },
        }
      : withoutEmptySecurity.responses;

  const enriched: EnrichedOperation = {
    ...withoutEmptySecurity,
    parameters,
    responses,
  };

  if (spec !== undefined) {
    enriched.summary = spec.summary;
    enriched.description = spec.description;
    enriched.tags = [spec.tag];
    enriched["x-fern-sdk-group-name"] = spec.group;
    enriched["x-fern-sdk-method-name"] = spec.method;

    if (spec.streaming === "sse") {
      enriched["x-fern-streaming"] = { format: "sse" };
    }
  }

  return enriched;
};

const rootDir = path.resolve(import.meta.dirname, "..");
const fernOpenApiDir = path.resolve(rootDir, "fern/openapi");

mkdirSync(fernOpenApiDir, { recursive: true });

const baseDoc = buildPealOpenApiDocument();
const enrichedEntries: [string, EnrichedPathItem][] = [];
let endpointCount = 0;

for (const [routePath, pathItem] of Object.entries(baseDoc.paths).toSorted(
  ([a], [b]) => a.localeCompare(b)
)) {
  const spec = fernEndpointMap.get(routePath);

  if (pathItem.post === undefined && pathItem.get === undefined) {
    enrichedEntries.push([routePath, pathItem]);
  } else if (pathItem.post !== undefined) {
    endpointCount += 1;
    enrichedEntries.push([
      routePath,
      {
        ...pathItem,
        post: enrichOperation(pathItem.post, spec),
      },
    ]);
  } else if (pathItem.get !== undefined) {
    endpointCount += 1;
    enrichedEntries.push([
      routePath,
      {
        ...pathItem,
        get: enrichOperation(pathItem.get, spec),
      },
    ]);
  }
}

const rawFernDoc = {
  ...baseDoc,
  components: {
    ...baseDoc.components,
    schemas: {
      ...baseDoc.components.schemas,
      CommandReceipt: {
        additionalProperties: false,
        description:
          "Read-your-writes commit receipt returned by Peal domain commands. Pass `stream` and `version` to subsequent view reads to guarantee immediate consistency.",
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
      url: "https://www.apache.org/licenses/LICENSE-2.0",
    },
  },
  paths: Object.fromEntries(enrichedEntries),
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

const decodedDoc = Schema.decodeSync(Schema.fromJsonString(Schema.Json))(
  JSON.stringify(rawFernDoc)
);

const cleanFernDoc = sanitizeJsonNode(decodedDoc);

writeFileSync(
  path.resolve(fernOpenApiDir, "openapi.json"),
  `${JSON.stringify(cleanFernDoc, null, 2)}\n`,
  "utf-8"
);

process.stdout.write(
  `Exported fern/openapi/openapi.json (${String(endpointCount)} endpoints, under Fern's 200-endpoint free limit).\n`
);
