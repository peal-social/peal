import * as Domain from "@alchemy.run/domain";
import type * as DomainAi from "@alchemy.run/domain/Ai";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import * as DomainHttp from "@alchemy.run/domain/Http";
import * as HttpApi from "effect/http-api/HttpApi";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { Peal } from "./Peal.model.ts";
import { PublicRestGroup } from "./PublicRest.api.ts";

/**
 * Unified Peal V2 Domain Api — single source of truth for:
 * - HTTP JSON + OpenAPI 3.1 + SSE live reads (`@alchemy.run/domain/Http`)
 * - Terminal CLI (`@alchemy.run/domain/Cli`)
 * - Remote MCP server (`@alchemy.run/domain/Ai`)
 * - Effect UI client bindings (`@alchemy.run/domain/EffectUI`)
 */
export class PealApi extends Domain.Api(
  "Peal",
  { model: Peal },
  {
    description:
      "Peal social media scheduling (8 networks) and Meta, Google, TikTok, and X Ads control plane for teams and AI agents.",
  },
) {}

/**
 * Explicit allowlist of commands, reads, and SSE watches exposed over HTTP & OpenAPI (`/v1/...`).
 * Nothing is published unless listed here.
 */
export const pealHttpExpose = [
  "CreateWorkspace",
  "RenameWorkspace",
  "InviteMember",
  "AcceptInvitation",
  "RevokeInvitation",
  "ChangeMemberRole",
  "RemoveMember",
  "EraseWorkspace",
  "IssueApiKey",
  "RevokeApiKey",
  "WorkspaceMembers.get",
  "WorkspaceKeys.get",
  "ConnectSocialAccount",
  "DisconnectSocialAccount",
  "ResumeSocialAccount",
  "SetXAnalyticsOptIn",
  "CreateConnectLink",
  "RevokeConnectLink",
  "WorkspaceConnections.get",
  "WorkspaceConnections.watch",
  "CancelSubscription",
  "RemovePaymentMethod",
  "ConfigureXGuardrail",
  "WorkspaceEntitlements.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "ReviewPost",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "WorkspacePosts.get",
  "WorkspacePosts.watch",
  "WorkspaceQueueSlots.get",
  "WorkspaceWebhooks.get",
  "CreateReviewBatch",
  "RecordReviewDecision",
  "RevokeReviewBatch",
  "WorkspaceReviews.get",
  "ConnectAdAccount",
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "WorkspaceAds.get",
  "WorkspaceAds.watch",
  "WorkspaceAnalytics.get",
  "WorkspaceOrganicAnalytics.get",
] as const satisfies readonly DomainHttp.Exposable<typeof PealApi>[];

/**
 * Explicit allowlist of once-returning commands & views exposed in the `peal` CLI (`toCli`).
 */
export const pealCliExpose = [
  "CreateWorkspace",
  "RenameWorkspace",
  "InviteMember",
  "AcceptInvitation",
  "RevokeInvitation",
  "ChangeMemberRole",
  "RemoveMember",
  "EraseWorkspace",
  "IssueApiKey",
  "RevokeApiKey",
  "WorkspaceMembers.get",
  "WorkspaceKeys.get",
  "ConnectSocialAccount",
  "DisconnectSocialAccount",
  "ResumeSocialAccount",
  "SetXAnalyticsOptIn",
  "CreateConnectLink",
  "RevokeConnectLink",
  "WorkspaceConnections.get",
  "CancelSubscription",
  "RemovePaymentMethod",
  "ConfigureXGuardrail",
  "WorkspaceEntitlements.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "DeleteMediaAsset",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "ReviewPost",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "RegisterWebhookEndpoint",
  "RevokeWebhookEndpoint",
  "WorkspacePosts.get",
  "WorkspaceQueueSlots.get",
  "WorkspaceWebhooks.get",
  "CreateReviewBatch",
  "RecordReviewDecision",
  "RevokeReviewBatch",
  "WorkspaceReviews.get",
  "ConnectAdAccount",
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "WorkspaceAds.get",
  "WorkspaceAnalytics.get",
  "WorkspaceOrganicAnalytics.get",
] as const satisfies readonly DomainCli.Exposable<typeof PealApi>[];

/**
 * Explicit allowlist of calls served on `/rpc`, for the two clients that speak it: the `peal` CLI
 * and the web app. The server's own calls run in process and need no entry here.
 *
 * Views are reachable through `get` alone. Their `list` and `events` calls carry each event's
 * envelope, command id included, and stay in process.
 */
export const pealRpcExpose = [
  ...pealCliExpose,
  "ChangeQueueSlots",
] as const satisfies readonly DomainCli.Exposable<typeof PealApi>[];

/**
 * How many calls one `/rpc` request may hold: what the web app sends together at most. The server
 * runs them all at once and keeps every answer in memory until it is read.
 */
export const maxRpcCallsPerRequest = 16;

/**
 * Explicit allowlist of MCP tools exposed to AI agents via `@alchemy.run/domain/Ai` (`toMcp`).
 *
 * Safety invariant: human-owner-only ad approval/rollback/write-config commands and
 * destructive workspace/billing commands (`ApproveAdChange`, `RejectAdChange`, `RollbackAdChange`,
 * `ConfigureAdAccountWrites`, `EraseWorkspace`, `CancelSubscription`, `RemovePaymentMethod`)
 * are structurally omitted so AI agents can NEVER invoke them.
 */
export const pealMcpExpose = [
  "WorkspaceMembers.get",
  "WorkspaceConnections.get",
  "WorkspaceEntitlements.get",
  "WorkspacePosts.get",
  "WorkspaceReviews.get",
  "ReserveMediaUpload",
  "MarkMediaReady",
  "CreatePost",
  "UpdatePost",
  "SubmitPostForReview",
  "SchedulePost",
  "CancelPost",
  "ConfigureQueueSlots",
  "CreateReviewBatch",
  "WorkspaceAnalytics.get",
  "WorkspaceOrganicAnalytics.get",
  "WorkspaceAds.get",
  "ProposeAdChange",
] as const satisfies readonly DomainAi.Exposable<typeof PealApi>[];

/**
 * Domain-derived HTTP surface (`group`, `api`, `layer`, `layerFor`).
 *
 * The `#__PURE__` marks here and on `PublicRestGroup` let the web app's bundler drop the REST
 * contract, which only the server and the OpenAPI export use.
 */
export const PealHttp = /*#__PURE__*/ DomainHttp.toHttpApi(PealApi, {
  expose: pealHttpExpose,
});

/** Public HTTP API mounted under `/v1` for `/openapi.json` and `@peal-social/sdk` generation. */
export const PealPublicHttpApi = /*#__PURE__*/ HttpApi.make("PealApi")
  .add(PealHttp.group.prefix("/v1"))
  .add(PublicRestGroup)
  .annotate(OpenApi.Title, "Peal API")
  .annotate(OpenApi.Version, "2.0.0")
  .annotate(
    OpenApi.Description,
    "Open-source social media scheduling (8 networks) and Meta, Google, TikTok, and X Ads control plane for teams and AI agents.",
  );

const decodeJsonString = Schema.decodeOption(Schema.fromJsonString(Schema.Json));

const isJsonObject = (value: Schema.Json): value is { readonly [key: string]: Schema.Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isJsonArray = (value: Schema.Json): value is readonly Schema.Json[] => Array.isArray(value);

const isNonFiniteNumericBranch = (value: Schema.Json): boolean => {
  if (!isJsonObject(value) || value["type"] !== "string") {
    return false;
  }

  const enumVals = value["enum"];
  if (enumVals !== undefined && isJsonArray(enumVals) && enumVals.length > 0) {
    return enumVals.every(
      (enumValue) => enumValue === "Infinity" || enumValue === "-Infinity" || enumValue === "NaN",
    );
  }

  return (
    value["const"] === "Infinity" || value["const"] === "-Infinity" || value["const"] === "NaN"
  );
};

const sanitizeJsonNode = (value: Schema.Json): Schema.Json => {
  if (isJsonArray(value)) {
    return value.map((item) => sanitizeJsonNode(item));
  }

  if (!isJsonObject(value)) {
    return value;
  }

  const out: Record<string, Schema.Json> = {};

  for (const [key, raw] of Object.entries(value)) {
    if (key === "security" && isJsonArray(raw) && raw.length === 0) {
      continue;
    }

    if ((key === "anyOf" || key === "oneOf") && isJsonArray(raw)) {
      const cleaned = raw
        .filter((branch) => !isNonFiniteNumericBranch(branch))
        .map((branch) => sanitizeJsonNode(branch));

      const onlyBranch = cleaned[0];
      if (cleaned.length === 1 && onlyBranch !== undefined && isJsonObject(onlyBranch)) {
        Object.assign(out, onlyBranch);
        continue;
      }

      out[key] = cleaned;
      continue;
    }

    out[key] = sanitizeJsonNode(raw);
  }

  return out;
};

type OpenApiSchemaObject = OpenApi.OpenAPISpec["components"]["schemas"][string];

const encodeUnknownJsonString = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown));

const sanitizeOpenApiJsonSchema = (
  schema: OpenApiSchemaObject | OpenApi.OpenAPISpecParameter["schema"],
): OpenApiSchemaObject => {
  const encoded = encodeUnknownJsonString(schema);
  if (encoded._tag === "None") {
    return {};
  }

  const parsed = decodeJsonString(encoded.value);
  if (parsed._tag === "None") {
    return {};
  }

  const cleaned = sanitizeJsonNode(parsed.value);

  return isJsonObject(cleaned) ? cleaned : {};
};

const sanitizeOpenApiContent = (
  content: OpenApi.OpenApiSpecContent,
): OpenApi.OpenApiSpecContent => {
  const out: Record<string, OpenApi.OpenApiSpecMediaType> = {};
  for (const [mediaType, spec] of Object.entries(content)) {
    out[mediaType] = {
      ...spec,
      ...(spec.schema !== undefined ? { schema: sanitizeOpenApiJsonSchema(spec.schema) } : {}),
    };
  }

  return out;
};

const sanitizeOpenApiOperation = (
  op: OpenApi.OpenAPISpecOperation,
): OpenApi.OpenAPISpecOperation => {
  const { parameters, requestBody, responses, security, ...rest } = op;

  const cleanResponses: Record<string, OpenApi.OpenApiSpecResponse> = {};
  for (const [statusCode, response] of Object.entries(responses)) {
    cleanResponses[statusCode] = {
      ...response,
      ...(response.content !== undefined
        ? { content: sanitizeOpenApiContent(response.content) }
        : {}),
    };
  }

  return {
    ...rest,
    parameters: parameters.map((param) => ({
      ...param,
      schema: sanitizeOpenApiJsonSchema(param.schema),
    })),
    ...(requestBody !== undefined
      ? {
          requestBody: {
            ...requestBody,
            content: sanitizeOpenApiContent(requestBody.content),
          },
        }
      : {}),
    responses: cleanResponses,
    security: security.length > 0 ? security : [{ bearerAuth: [] }],
  };
};

let cachedOpenApiDocument: OpenApi.OpenAPISpec | undefined;

/**
 * Builds the canonical enriched OpenAPI 3.1.0 document straight from `PealPublicHttpApi`,
 * stripping Effect's non-finite numeric `"Infinity"`/`"NaN"` union branches and empty
 * per-operation `security: []` overrides while attaching `bearerAuth`, `servers`, and valid
 * OpenAPI 3.1.0 `info.license` (`identifier` only — mutually exclusive with `url`).
 */
export const buildPealOpenApiDocument = (): OpenApi.OpenAPISpec => {
  if (cachedOpenApiDocument !== undefined) {
    return cachedOpenApiDocument;
  }

  const base = OpenApi.fromApi(PealPublicHttpApi);
  const cleanSchemas: Record<string, OpenApiSchemaObject> = {};

  for (const [key, schema] of Object.entries(base.components.schemas)) {
    cleanSchemas[key] = sanitizeOpenApiJsonSchema(schema);
  }

  const cleanPaths: Record<string, OpenApi.OpenAPISpecPathItem> = {};
  for (const [routePath, pathItem] of Object.entries(base.paths)) {
    cleanPaths[routePath] = {
      ...pathItem,
      ...(pathItem.get !== undefined ? { get: sanitizeOpenApiOperation(pathItem.get) } : {}),
      ...(pathItem.post !== undefined ? { post: sanitizeOpenApiOperation(pathItem.post) } : {}),
      ...(pathItem.put !== undefined ? { put: sanitizeOpenApiOperation(pathItem.put) } : {}),
      ...(pathItem.patch !== undefined ? { patch: sanitizeOpenApiOperation(pathItem.patch) } : {}),
      ...(pathItem.delete !== undefined
        ? { delete: sanitizeOpenApiOperation(pathItem.delete) }
        : {}),
    };
  }

  cachedOpenApiDocument = {
    ...base,
    components: {
      ...base.components,
      schemas: cleanSchemas,
      securitySchemes: {
        ...base.components.securitySchemes,
        bearerAuth: {
          bearerFormat: "API Key or OAuth 2.1 Token",
          description:
            "Authenticate with a Peal API key (`peal_sk_...`) or OAuth 2.1 bearer token.",
          scheme: "bearer",
          type: "http",
        },
      },
    },
    info: {
      ...base.info,
      license: {
        identifier: "Apache-2.0",
        name: "Apache-2.0 (SDKs & OpenAPI contract; server is AGPL-3.0-only)",
      },
    },
    paths: cleanPaths,
    security: [{ bearerAuth: [] }],
    servers: [
      {
        description: "Peal Cloud API",
        url: "https://api.peal.social",
      },
      {
        description: "Local / Self-Hosted",
        url: "http://127.0.0.1:4000",
      },
    ],
  };

  return cachedOpenApiDocument;
};
