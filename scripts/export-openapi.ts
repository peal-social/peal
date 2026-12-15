import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type * as OpenApi from "effect/http-api/OpenApi";

import { buildPealOpenApiDocument } from "../packages/domain/src/Apis.api.ts";

interface FernMethodMapping {
  readonly group: string;
  readonly method: string;
}

/**
 * ElevenLabs-style clean resource namespace mapping for Fern SDK generation
 * (`client.posts.create()`, `client.channels.get()`, `client.ads.proposeChange()`, etc.).
 */
const fernEndpointEntries: readonly (readonly [string, FernMethodMapping])[] = [
  ["/v1/AcceptInvitation", { group: "workspaces", method: "acceptInvitation" }],
  ["/v1/ApproveAdChange", { group: "ads", method: "approveChange" }],
  ["/v1/CancelPost", { group: "posts", method: "cancel" }],
  [
    "/v1/CancelSubscription",
    { group: "billing", method: "cancelSubscription" },
  ],
  ["/v1/ChangeMemberRole", { group: "workspaces", method: "changeMemberRole" }],
  ["/v1/ChangePlanTier", { group: "billing", method: "changePlanTier" }],
  ["/v1/ConfigureAdAccountWrites", { group: "ads", method: "configureWrites" }],
  ["/v1/ConfigureQueueSlots", { group: "queues", method: "configureSlots" }],
  [
    "/v1/ConfigureXGuardrail",
    { group: "billing", method: "configureXGuardrail" },
  ],
  ["/v1/ConnectAdAccount", { group: "ads", method: "connectAccount" }],
  ["/v1/ConnectSocialAccount", { group: "channels", method: "connect" }],
  ["/v1/CreateConnectLink", { group: "channels", method: "createConnectLink" }],
  ["/v1/CreatePost", { group: "posts", method: "create" }],
  ["/v1/CreateReviewBatch", { group: "reviews", method: "createBatch" }],
  ["/v1/CreateWorkspace", { group: "workspaces", method: "create" }],
  ["/v1/DeleteMediaAsset", { group: "media", method: "delete" }],
  ["/v1/DisconnectAdAccount", { group: "ads", method: "disconnectAccount" }],
  ["/v1/DisconnectSocialAccount", { group: "channels", method: "disconnect" }],
  ["/v1/EraseWorkspace", { group: "workspaces", method: "erase" }],
  ["/v1/InitializeBilling", { group: "billing", method: "initialize" }],
  ["/v1/InviteMember", { group: "workspaces", method: "inviteMember" }],
  ["/v1/IssueApiKey", { group: "workspaces", method: "issueApiKey" }],
  ["/v1/MarkMediaReady", { group: "media", method: "markReady" }],
  ["/v1/ProposeAdChange", { group: "ads", method: "proposeChange" }],
  [
    "/v1/RecordOrganicPostMetrics",
    { group: "analytics", method: "recordOrganicMetrics" },
  ],
  [
    "/v1/RecordPaidCampaignSnapshot",
    { group: "analytics", method: "recordPaidSnapshot" },
  ],
  ["/v1/RecordReviewDecision", { group: "reviews", method: "recordDecision" }],
  ["/v1/RegisterWebhookEndpoint", { group: "webhooks", method: "register" }],
  ["/v1/RejectAdChange", { group: "ads", method: "rejectChange" }],
  ["/v1/RemoveMember", { group: "workspaces", method: "removeMember" }],
  [
    "/v1/RemovePaymentMethod",
    { group: "billing", method: "removePaymentMethod" },
  ],
  ["/v1/RenameWorkspace", { group: "workspaces", method: "rename" }],
  ["/v1/ReserveMediaUpload", { group: "media", method: "reserveUpload" }],
  ["/v1/ReviewPost", { group: "posts", method: "review" }],
  ["/v1/RevokeApiKey", { group: "workspaces", method: "revokeApiKey" }],
  ["/v1/RevokeConnectLink", { group: "channels", method: "revokeConnectLink" }],
  ["/v1/RevokeInvitation", { group: "workspaces", method: "revokeInvitation" }],
  ["/v1/RevokeReviewBatch", { group: "reviews", method: "revokeBatch" }],
  ["/v1/RevokeWebhookEndpoint", { group: "webhooks", method: "revoke" }],
  ["/v1/RollbackAdChange", { group: "ads", method: "rollbackChange" }],
  ["/v1/SchedulePost", { group: "posts", method: "schedule" }],
  [
    "/v1/SetXAnalyticsOptIn",
    { group: "channels", method: "setXAnalyticsOptIn" },
  ],
  ["/v1/SubmitPostForReview", { group: "posts", method: "submitForReview" }],
  ["/v1/UpdatePost", { group: "posts", method: "update" }],
  ["/v1/WorkspaceAds/{key}", { group: "ads", method: "get" }],
  ["/v1/WorkspaceAds/{key}/watch", { group: "ads", method: "watch" }],
  ["/v1/WorkspaceAnalytics/{key}", { group: "analytics", method: "get" }],
  ["/v1/WorkspaceChannels/{key}", { group: "channels", method: "get" }],
  ["/v1/WorkspaceChannels/{key}/watch", { group: "channels", method: "watch" }],
  [
    "/v1/WorkspaceEntitlements/{key}",
    { group: "billing", method: "getEntitlements" },
  ],
  ["/v1/WorkspaceKeys/{key}", { group: "workspaces", method: "getKeys" }],
  ["/v1/WorkspaceMembers/{key}", { group: "workspaces", method: "getMembers" }],
  ["/v1/WorkspacePosts/{key}", { group: "posts", method: "get" }],
  ["/v1/WorkspacePosts/{key}/watch", { group: "posts", method: "watch" }],
  ["/v1/WorkspaceReviews/{key}", { group: "reviews", method: "get" }],
];

const fernEndpointMap = new Map(fernEndpointEntries);

type OpenApiOperation = NonNullable<OpenApi.OpenAPISpecPathItem["post"]>;

type EnrichedOperation = OpenApiOperation & {
  "x-fern-sdk-group-name"?: string;
  "x-fern-sdk-method-name"?: string;
};

type EnrichedPathItem = Omit<OpenApi.OpenAPISpecPathItem, "get" | "post"> & {
  readonly get?: EnrichedOperation;
  readonly post?: EnrichedOperation;
};

const enrichOperation = (
  operation: OpenApiOperation,
  mapping: FernMethodMapping | undefined
): EnrichedOperation => {
  const enriched: EnrichedOperation = { ...operation };

  if (mapping !== undefined) {
    enriched["x-fern-sdk-group-name"] = mapping.group;
    enriched["x-fern-sdk-method-name"] = mapping.method;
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
  const mapping = fernEndpointMap.get(routePath);

  if (pathItem.post === undefined && pathItem.get === undefined) {
    enrichedEntries.push([routePath, pathItem]);
  } else if (pathItem.post !== undefined) {
    endpointCount += 1;
    enrichedEntries.push([
      routePath,
      {
        ...pathItem,
        post: enrichOperation(pathItem.post, mapping),
      },
    ]);
  } else if (pathItem.get !== undefined) {
    endpointCount += 1;
    enrichedEntries.push([
      routePath,
      {
        ...pathItem,
        get: enrichOperation(pathItem.get, mapping),
      },
    ]);
  }
}

const fernOpenApiDoc = {
  ...baseDoc,
  components: {
    ...baseDoc.components,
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
      url: "http://127.0.0.1:3001",
      "x-fern-server-name": "Local",
    },
  ],
};

writeFileSync(
  path.resolve(fernOpenApiDir, "openapi.json"),
  `${JSON.stringify(fernOpenApiDoc, null, 2)}\n`,
  "utf-8"
);

process.stdout.write(
  `Exported fern/openapi/openapi.json (${String(endpointCount)} endpoints, under Fern's 200-endpoint free limit).\n`
);
