import * as Domain from "@alchemy.run/domain";
import type * as DomainAi from "@alchemy.run/domain/Ai";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import * as DomainHttp from "@alchemy.run/domain/Http";
import type { ApiScope } from "@peal/shared/Roles";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { Peal } from "./Peal.model.ts";
import { ApiBadRequestError, ApiInternalServerError, PublicRestGroup } from "./PublicRest.api.ts";

/**
 * Unified Peal Domain Api — single source of truth for:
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
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "ResolveAdChangeOutcome",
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
  "ConfigureAdAccountWrites",
  "DisconnectAdAccount",
  "ProposeAdChange",
  "ApproveAdChange",
  "RejectAdChange",
  "ResolveAdChangeOutcome",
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
 * destructive workspace/billing commands (`ApproveAdChange`, `RejectAdChange`,
 * `ResolveAdChangeOutcome`, `RollbackAdChange`, `ConfigureAdAccountWrites`, `EraseWorkspace`, `CancelSubscription`, `RemovePaymentMethod`)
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

/**
 * Request/response schema error middleware turning malformed JSON, query, param, and body decode
 * failures on `/v1/*` into structured JSON `ApiErrorEnvelope` responses instead of empty 400s.
 */
export class PealSchemaErrorMiddleware extends HttpApiMiddleware.Service<PealSchemaErrorMiddleware>()(
  "Peal/SchemaErrorMiddleware",
  { error: [ApiBadRequestError, ApiInternalServerError] },
) {}

/** Public HTTP API mounted under `/v1` for `/openapi.json` and `@peal-social/sdk` generation. */
export const PealPublicHttpApi = /*#__PURE__*/ HttpApi.make("PealApi")
  .add(PealHttp.group.prefix("/v1"))
  .add(PublicRestGroup)
  .middleware(PealSchemaErrorMiddleware)
  .annotate(HttpApi.PayloadParseOptions, { errors: "all" })
  .annotate(HttpApi.QueryParseOptions, { errors: "all" })
  .annotate(HttpApi.ParamsParseOptions, { errors: "all" })
  .annotate(OpenApi.Title, "Peal API")
  .annotate(OpenApi.Version, "0.1.0")
  .annotate(
    OpenApi.Description,
    "Open-source social media scheduling (8 networks) and Meta, Google, TikTok, and X Ads control plane for teams and AI agents.",
  );

/** Canonical authentication classification for every public `/v1/*` OpenAPI operation. */
export type PealOperationAuth =
  | { readonly auth: "public" }
  | { readonly auth: "api-key-or-oauth"; readonly scopes: readonly [ApiScope, ...ApiScope[]] }
  | { readonly auth: "human-session"; readonly humanRole: string };

const ownerSessionAuth: PealOperationAuth = {
  auth: "human-session",
  humanRole: "a workspace owner",
};

const reviewerSessionAuth: PealOperationAuth = {
  auth: "human-session",
  humanRole: "an owner or an approver",
};

const readScopeAuth: PealOperationAuth = { auth: "api-key-or-oauth", scopes: ["workspace:read"] };

const writeScopeAuth: PealOperationAuth = { auth: "api-key-or-oauth", scopes: ["workspace:write"] };

const publishScopeAuth: PealOperationAuth = {
  auth: "api-key-or-oauth",
  scopes: ["workspace:publish"],
};

const adsReadScopeAuth: PealOperationAuth = { auth: "api-key-or-oauth", scopes: ["ads:read"] };

const workspaceAndAdsReadScopeAuth: PealOperationAuth = {
  auth: "api-key-or-oauth",
  scopes: ["workspace:read", "ads:read"],
};

const adsProposeScopeAuth: PealOperationAuth = {
  auth: "api-key-or-oauth",
  scopes: ["ads:propose"],
};

/**
 * Single source of truth classifying every public operation exposed on `PealPublicHttpApi`
 * (`x-peal-auth`, `x-peal-scopes`, `x-fern-ignore`, and API reference documentation).
 */
export const PEAL_OPERATION_AUTH = {
  "Peal.AcceptInvitation": { auth: "human-session", humanRole: "the invited person" },
  "Peal.ApproveAdChange": ownerSessionAuth,
  "Peal.CancelPost": writeScopeAuth,
  "Peal.CancelSubscription": ownerSessionAuth,
  "Peal.ChangeMemberRole": ownerSessionAuth,
  "Peal.ConfigureAdAccountWrites": ownerSessionAuth,
  "Peal.ConfigureQueueSlots": writeScopeAuth,
  "Peal.ConfigureXGuardrail": ownerSessionAuth,
  "Peal.CreateConnectLink": ownerSessionAuth,
  "Peal.CreatePost": writeScopeAuth,
  "Peal.CreateReviewBatch": writeScopeAuth,
  "Peal.CreateWorkspace": { auth: "human-session", humanRole: "any signed-in person" },
  "Peal.DeleteMediaAsset": writeScopeAuth,
  "Peal.DisconnectAdAccount": ownerSessionAuth,
  "Peal.DisconnectSocialAccount": ownerSessionAuth,
  "Peal.EraseWorkspace": ownerSessionAuth,
  "Peal.InviteMember": ownerSessionAuth,
  "Peal.IssueApiKey": ownerSessionAuth,
  "Peal.MarkMediaReady": writeScopeAuth,
  "Peal.ProposeAdChange": adsProposeScopeAuth,
  "Peal.RecordReviewDecision": {
    auth: "human-session",
    humanRole: "an owner, an approver, or a review-link visitor",
  },
  "Peal.RegisterWebhookEndpoint": ownerSessionAuth,
  "Peal.RejectAdChange": ownerSessionAuth,
  "Peal.RemoveMember": ownerSessionAuth,
  "Peal.RemovePaymentMethod": ownerSessionAuth,
  "Peal.RenameWorkspace": ownerSessionAuth,
  "Peal.ReserveMediaUpload": writeScopeAuth,
  "Peal.ResolveAdChangeOutcome": ownerSessionAuth,
  "Peal.ResumeSocialAccount": ownerSessionAuth,
  "Peal.ReviewPost": reviewerSessionAuth,
  "Peal.RevokeApiKey": ownerSessionAuth,
  "Peal.RevokeConnectLink": ownerSessionAuth,
  "Peal.RevokeInvitation": ownerSessionAuth,
  "Peal.RevokeReviewBatch": writeScopeAuth,
  "Peal.RevokeWebhookEndpoint": ownerSessionAuth,
  "Peal.RollbackAdChange": ownerSessionAuth,
  "Peal.SchedulePost": publishScopeAuth,
  "Peal.SetXAnalyticsOptIn": ownerSessionAuth,
  "Peal.SubmitPostForReview": writeScopeAuth,
  "Peal.UpdatePost": writeScopeAuth,
  "Peal.WorkspaceAds.get": adsReadScopeAuth,
  "Peal.WorkspaceAds.watch": adsReadScopeAuth,
  "Peal.WorkspaceAnalytics.get": workspaceAndAdsReadScopeAuth,
  "Peal.WorkspaceConnections.get": readScopeAuth,
  "Peal.WorkspaceConnections.watch": readScopeAuth,
  "Peal.WorkspaceEntitlements.get": readScopeAuth,
  "Peal.WorkspaceKeys.get": readScopeAuth,
  "Peal.WorkspaceMembers.get": readScopeAuth,
  "Peal.WorkspaceOrganicAnalytics.get": readScopeAuth,
  "Peal.WorkspacePosts.get": readScopeAuth,
  "Peal.WorkspacePosts.watch": readScopeAuth,
  "Peal.WorkspaceQueueSlots.get": readScopeAuth,
  "Peal.WorkspaceReviews.get": readScopeAuth,
  "Peal.WorkspaceWebhooks.get": writeScopeAuth,
  "rest.abortMediaUpload": writeScopeAuth,
  "rest.approveAdChangeSheet": ownerSessionAuth,
  "rest.approvePost": reviewerSessionAuth,
  "rest.completeMediaUpload": writeScopeAuth,
  "rest.connectBlueskyAppPassword": writeScopeAuth,
  "rest.createAdConnectSession": ownerSessionAuth,
  "rest.createConnectSession": writeScopeAuth,
  "rest.createProfile": writeScopeAuth,
  "rest.disconnectAdConnection": ownerSessionAuth,
  "rest.finalizeConnectSession": writeScopeAuth,
  "rest.getAdChangeSheet": adsReadScopeAuth,
  "rest.getAnalyticsDelta": readScopeAuth,
  "rest.getAnalyticsTimeSeries": readScopeAuth,
  "rest.getCapabilities": { auth: "public" },
  "rest.getConnectSession": readScopeAuth,
  "rest.getOrganicAccountAnalytics": readScopeAuth,
  "rest.getOrganicPostAnalytics": readScopeAuth,
  "rest.getPaidAdAnalytics": adsReadScopeAuth,
  "rest.getProfile": readScopeAuth,
  "rest.getUsage": readScopeAuth,
  "rest.ingestMediaFromUrl": writeScopeAuth,
  "rest.initiateMediaUpload": writeScopeAuth,
  "rest.listProfiles": readScopeAuth,
  "rest.proposeAdChangeSheet": adsProposeScopeAuth,
  "rest.rejectAdChangeSheet": ownerSessionAuth,
  "rest.replayWebhookDelivery": writeScopeAuth,
  "rest.resignMediaUploadParts": writeScopeAuth,
  "rest.retryPostTarget": publishScopeAuth,
  "rest.rollbackAdChangeSheet": ownerSessionAuth,
  "rest.sendTestWebhook": writeScopeAuth,
  "rest.updateAdAccountSafety": ownerSessionAuth,
  "rest.upsertProfileByExternalId": writeScopeAuth,
  "rest.validatePost": readScopeAuth,
} as const satisfies Readonly<Record<string, PealOperationAuth>>;

const PEAL_OPERATION_AUTH_MAP: ReadonlyMap<string, PealOperationAuth> = new Map(
  Object.entries(PEAL_OPERATION_AUTH),
);

/** Looks up the canonical authentication classification for a public OpenAPI `operationId`. */
export const pealOperationAuthOf = (operationId: string): PealOperationAuth | undefined =>
  PEAL_OPERATION_AUTH_MAP.get(operationId);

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

const resolveOperationSecurity = (
  authMeta: PealOperationAuth | undefined,
  existingSecurity: OpenApi.OpenAPISpecOperation["security"],
): OpenApi.OpenAPISpecOperation["security"] => {
  if (authMeta?.auth === "public") {
    return [];
  }

  if (authMeta?.auth === "human-session") {
    return [{ sessionCookie: [] }];
  }

  return existingSecurity.length > 0 ? existingSecurity : [{ bearerAuth: [] }];
};

interface PealOperationAuthExtensions {
  readonly "x-peal-auth"?: PealOperationAuth["auth"];
  readonly "x-peal-human-role"?: string;
  readonly "x-peal-scopes"?: readonly ApiScope[];
}

const resolveOperationAuthExtensions = (
  authMeta: PealOperationAuth | undefined,
): PealOperationAuthExtensions => {
  if (authMeta === undefined) {
    return {};
  }

  if (authMeta.auth === "api-key-or-oauth") {
    return {
      "x-peal-auth": authMeta.auth,
      "x-peal-scopes": [...authMeta.scopes],
    };
  }

  if (authMeta.auth === "human-session") {
    return {
      "x-peal-auth": authMeta.auth,
      "x-peal-human-role": authMeta.humanRole,
    };
  }

  return {
    "x-peal-auth": authMeta.auth,
  };
};

const sanitizeOpenApiOperation = (
  operation: OpenApi.OpenAPISpecOperation,
): OpenApi.OpenAPISpecOperation => {
  const { parameters, requestBody, responses, security, ...rest } = operation;

  const cleanResponses: Record<string, OpenApi.OpenApiSpecResponse> = {};
  for (const [statusCode, response] of Object.entries(responses)) {
    cleanResponses[statusCode] = {
      ...response,
      ...(response.content !== undefined
        ? { content: sanitizeOpenApiContent(response.content) }
        : {}),
    };
  }

  const authMeta = pealOperationAuthOf(operation.operationId);

  return {
    ...rest,
    ...resolveOperationAuthExtensions(authMeta),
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
    security: resolveOperationSecurity(authMeta, security),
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
        sessionCookie: {
          description:
            "Signed-in human browser session cookie (`__Secure-better-auth.session_token` over HTTPS in production; `better-auth.session_token` on local HTTP).",
          in: "cookie",
          name: "better-auth.session_token",
          type: "apiKey",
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
