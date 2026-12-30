import type { Actor } from "@peal/domain";
import {
  buildPealOpenApiDocument,
  PealApi,
  PealHttp,
  PealPublicHttpApi,
  maxRpcCallsPerRequest,
  pealRpcExpose,
  Session,
} from "@peal/domain";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as Headers from "effect/http/Headers";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type { AuthFailure } from "../auth/AuthService.ts";
import { AuthService, RequestAuthMemo } from "../auth/AuthService.ts";
import { PealBetterAuth } from "../auth/EnterpriseAuth.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { processResendWebhook } from "../mail/ResendWebhook.ts";
import { makeMcpSessions, MAX_MCP_INITIALIZE_BYTES } from "../mcp/McpSessions.ts";
import {
  buildOAuthProtectedResourceMetadata,
  buildOAuthProtectedResourceMetadataUrl,
  MCP_RESOURCE_PATH,
  OAUTH_PROTECTED_RESOURCE_MCP_PATH,
  OAUTH_PROTECTED_RESOURCE_ROOT_PATH,
  PealMcpHttpLayer,
} from "../mcp/PealMcpServer.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { handleHealthCheck, handleReadinessCheck } from "../runtime/PealRuntime.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import {
  PealSchemaErrorMiddlewareLive,
  wrapRestNonJsonStatusResponse,
} from "./ApiErrorMiddleware.ts";
import { BillingRoutes } from "./BillingRoutes.ts";
import type { DomainSyncError, DomainSyncErrorSlot } from "./DomainSync.ts";
import {
  bindDomainSyncServices,
  registerRequestDomainSyncSlot,
  RequestDomainSyncId,
  RequestDomainSyncSlot,
  unregisterRequestDomainSyncSlot,
} from "./DomainSync.ts";
import { EnterpriseRoutes } from "./EnterpriseRoutes.ts";
import { guardedPathOf, limitedRequestOf, requestPathname } from "./GuardedPaths.ts";
import { randomTokenHex, readBoundedRequestText, unavailableResponse } from "./HttpHelpers.ts";
import { MetaDataDeletionRoutes, resolveDataDeletionSiteOrigin } from "./MetaDataDeletionRoutes.ts";
import { OAuthConnectRoutes } from "./OAuthConnectRoutes.ts";
import { PublicRestHandlersLive } from "./PublicRestHandlers.ts";
import { PublicVisitorRoutes } from "./PublicVisitorRoutes.ts";
import { callerOf } from "./RequestCallers.ts";
import { AdmittedRequest, makeRequestLimiter } from "./RequestLimits.ts";

const DEFAULT_SECURITY_HEADERS = {
  "permissions-policy": "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
} as const;

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_DOMAIN_BODY_BYTES = 2 * 1024 * 1024;
const MAX_DOMAIN_BODY_SIZE = ByteSize.mebibytes(2);
const MAX_RESEND_WEBHOOK_BYTES = 256 * 1024;
const SAFE_V1_SEGMENT_RE = /^[A-Z][A-Za-z0-9]{1,63}$/u;

const EXACT_METRIC_ROUTES = new Set([
  "/.well-known/oauth-authorization-server",
  OAUTH_PROTECTED_RESOURCE_ROOT_PATH,
  OAUTH_PROTECTED_RESOURCE_MCP_PATH,
  "/.well-known/openid-configuration",
  "/api/config",
  "/api/mcp",
  "/api/media/presign",
  "/api/oauth-grants",
  "/api/oauth/providers",
  "/api/oauth/choice",
  "/api/session",
  "/api/webhooks/resend",
  "/api/workspaces/bootstrap",
  "/healthz",
  "/llms.txt",
  "/openapi.json",
  "/readyz",
  "/rpc",
  "/webhooks/stripe",
]);

const ENTERPRISE_ROUTE_SECTIONS = new Set([
  "api-keys",
  "audit-logs",
  "developer-logs",
  "oauth-apps",
  "oauth-grants",
  "saml",
  "scim",
  "webhooks",
]);

export const httpRequestsCounter = Metric.counter("peal.http.requests", {
  description: "Total HTTP requests handled by Peal server by method, normalized route, and status",
  incremental: true,
});

export const httpErrorsCounter = Metric.counter("peal.http.errors", {
  description: "Total HTTP 4xx/5xx responses returned by Peal server",
  incremental: true,
});

export const httpDurationHistogram = Metric.histogram("peal.http.duration_ms", {
  boundaries: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000],
  description: "HTTP request latency in milliseconds by method and normalized route",
});

const stripTrailingSlashesKeepRoot = (pathname: string): string => {
  let end = pathname.length;
  while (end > 1 && pathname.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return pathname.slice(0, end);
};

/**
 * Normalizes an incoming request pathname into a low-cardinality route template.
 * Never returns dynamic IDs, capability tokens, or query strings.
 */
export const normalizeHttpRoute = (pathname: string): string => {
  const clean = stripTrailingSlashesKeepRoot(pathname);

  if (EXACT_METRIC_ROUTES.has(clean)) {
    return clean;
  }

  if (clean.startsWith("/.well-known/")) {
    return "/.well-known/*";
  }

  if (clean.startsWith("/pulse/site/e")) {
    return "/pulse/site/e/*";
  }

  if (clean.startsWith("/v1/")) {
    const segments = clean.slice("/v1/".length).split("/");
    const operation = segments[0] ?? "";
    if (!SAFE_V1_SEGMENT_RE.test(operation)) {
      return "/v1/*";
    }
    if (segments.length === 1) {
      return `/v1/${operation}`;
    }
    if (segments.length === 2) {
      return `/v1/${operation}/:key`;
    }
    if (segments.length === 3 && segments[2] === "watch") {
      return `/v1/${operation}/:key/watch`;
    }
    return `/v1/${operation}/*`;
  }

  if (clean.startsWith("/api/auth/sso/saml2/sp/acs/")) {
    return "/api/auth/sso/saml2/sp/acs/:provider";
  }
  if (clean.startsWith("/api/auth/sso/saml2/sp/")) {
    return "/api/auth/sso/saml2/sp/:provider";
  }
  if (clean.startsWith("/api/auth/")) {
    return "/api/auth/*";
  }

  if (clean.startsWith("/api/oauth-grants/")) {
    return "/api/oauth-grants/:grantId";
  }

  if (clean.startsWith("/api/oauth/")) {
    const segments = clean.slice("/api/oauth/".length).split("/");
    if (segments.length === 3 && segments[0] === "social" && segments[2] === "callback") {
      return "/api/oauth/social/:platform/callback";
    }
    if (segments.length === 3 && segments[0] === "ads" && segments[2] === "callback") {
      return "/api/oauth/ads/:network/callback";
    }
    if (segments.length === 4 && segments[1] === "social" && segments[3] === "start") {
      return "/api/oauth/:workspaceId/social/:platform/start";
    }
    if (segments.length === 4 && segments[1] === "ads" && segments[3] === "start") {
      return "/api/oauth/:workspaceId/ads/:network/start";
    }
    if (segments.length === 4 && segments[1] === "social" && segments[2] === "bluesky") {
      return "/api/oauth/:workspaceId/social/bluesky/connect";
    }
    if (segments.length === 4 && segments[1] === "social" && segments[2] === "x") {
      return "/api/oauth/:workspaceId/social/x/byo-app";
    }
    return "/api/oauth/*";
  }

  if (clean.startsWith("/api/billing/")) {
    const segments = clean.slice("/api/billing/".length).split("/");
    if (
      segments.length === 2 &&
      (segments[1] === "checkout" || segments[1] === "portal" || segments[1] === "withdraw")
    ) {
      return `/api/billing/:workspaceId/${segments[1]}`;
    }
    return "/api/billing/*";
  }

  if (clean.startsWith("/api/public/review/")) {
    const segments = clean.slice("/api/public/review/".length).split("/");
    return segments.length >= 2 && segments[1] === "decisions"
      ? "/api/public/review/:token/decisions"
      : "/api/public/review/:token";
  }

  if (clean.startsWith("/api/public/connect/")) {
    const segments = clean.slice("/api/public/connect/".length).split("/");
    if (segments.length === 4 && segments[1] === "social" && segments[3] === "start") {
      return "/api/public/connect/:token/social/:platform/start";
    }
    if (segments.length === 4 && segments[1] === "ads" && segments[3] === "start") {
      return "/api/public/connect/:token/ads/:network/start";
    }
    return "/api/public/connect/:token";
  }

  if (clean.startsWith("/api/media/local/")) {
    return "/api/media/local/:workspaceId/:assetId";
  }

  if (clean.startsWith("/api/media/view/")) {
    return "/api/media/view/:workspaceId/:assetId";
  }

  if (clean.startsWith("/api/media/")) {
    return "/api/media/:workspaceId";
  }

  if (clean.startsWith("/api/enterprise/")) {
    const segments = clean.slice("/api/enterprise/".length).split("/");
    const section = segments[1] ?? "";
    if (ENTERPRISE_ROUTE_SECTIONS.has(section)) {
      return `/api/enterprise/:workspaceId/${section}`;
    }
    return "/api/enterprise/:workspaceId/*";
  }

  if (clean.startsWith("/api/workspaces/")) {
    const segments = clean.slice("/api/workspaces/".length).split("/");
    if (
      segments.length === 2 &&
      (segments[1] === "review-batches" || segments[1] === "connect-links")
    ) {
      return `/api/workspaces/:workspaceId/${segments[1]}`;
    }
    if (segments.length === 3 && segments[1] === "review-batches") {
      return "/api/workspaces/:workspaceId/review-batches/:reviewBatchId";
    }
    return "/api/workspaces/*";
  }

  return "/other";
};

const statusClassOf = (status: number): string => {
  if (status >= 500) {
    return "5xx";
  }
  if (status >= 400) {
    return "4xx";
  }
  if (status >= 300) {
    return "3xx";
  }
  return "2xx";
};

const recordHttpMetrics = (input: {
  readonly durationMs: number;
  readonly method: string;
  readonly route: string;
  readonly status: number;
}): Effect.Effect<void> => {
  const statusClass = statusClassOf(input.status);
  const statusCode = String(input.status);

  return Effect.all(
    [
      Metric.update(
        httpRequestsCounter.pipe(
          Metric.withAttributes({
            method: input.method,
            route: input.route,
            status_class: statusClass,
            status_code: statusCode,
          }),
        ),
        1,
      ),
      Metric.update(
        httpDurationHistogram.pipe(
          Metric.withAttributes({
            method: input.method,
            route: input.route,
            status_class: statusClass,
          }),
        ),
        Math.max(0, input.durationMs),
      ),
      input.status >= 400
        ? Metric.update(
            httpErrorsCounter.pipe(
              Metric.withAttributes({
                method: input.method,
                route: input.route,
                status_class: statusClass,
                status_code: statusCode,
              }),
            ),
            1,
          )
        : Effect.void,
    ],
    { concurrency: 1, discard: true },
  );
};

const hasBearerAuthorization = (header: string | undefined): boolean =>
  header !== undefined && header.trimStart().toLowerCase().startsWith("bearer ");

/**
 * Bearer-authenticated cross-origin browser MCP clients (e.g. Claude Web, ChatGPT, MCP Inspector)
 * are already authorized via Bearer token and handled by non-credentialed wildcard CORS; strip
 * `Origin` before Effect's `McpServer` static origin check.
 */
const adaptMcpOriginForDownstream = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  request: HttpServerRequest.HttpServerRequest,
  guardedPath: string | undefined,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest
> =>
  guardedPath === "mcp" &&
  hasBearerAuthorization(request.headers["authorization"]) &&
  request.headers["origin"] !== undefined
    ? Effect.updateService(app, HttpServerRequest.HttpServerRequest, (current) =>
        current.modify({ headers: Headers.remove(current.headers, "origin") }),
      )
    : app;

const normalizeRestPayloadStatus = (
  guardedPath: string | undefined,
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse =>
  guardedPath === "rest" ? wrapRestNonJsonStatusResponse(response) : response;

const safeOrigin = (rawUrl: string): string | null => {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
};

const isCsrfExemptPath = (pathname: string): boolean =>
  pathname.startsWith("/api/auth/") ||
  pathname === "/api/webhooks/resend" ||
  pathname === "/webhooks/stripe" ||
  pathname.startsWith("/api/data-deletion/") ||
  pathname.startsWith("/pulse/site/e") ||
  pathname.startsWith("/api/public/");

const buildLlmsTxt = (apiUrl: string, appUrl: string): string => {
  const apiBase = stripTrailingSlashes(apiUrl);
  const appBase = stripTrailingSlashes(appUrl);

  return [
    "# Peal — Open-Source Social Scheduling & Ads Control Plane",
    "",
    "> English-only, USD-only social media scheduling (8 platforms: LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta, Google, TikTok, and X Ads Change Sheet control plane for teams and AI agents.",
    "",
    "## Endpoints",
    `- OpenAPI 3.1.0 Spec: ${apiBase}/openapi.json`,
    `- Remote MCP (Streamable HTTP + OAuth 2.1): ${apiBase}/api/mcp`,
    `- OAuth 2.1 Protected Resource Metadata (RFC 9728): ${buildOAuthProtectedResourceMetadataUrl(apiBase)}`,
    `- OAuth 2.1 Authorization Server Metadata: ${apiBase}/.well-known/oauth-authorization-server`,
    `- Health Probe: ${apiBase}/healthz`,
    `- Readiness Probe: ${apiBase}/readyz`,
    `- Web App: ${appBase}`,
    "",
    "## Safety Rules",
    "- AI agents & API keys may draft/schedule posts and propose Ads Change Sheets (`ads:propose`), but can NEVER approve paid ad spend (`ApproveAdChange`), execute rollbacks (`RollbackAdChange`), configure spend caps, cancel subscriptions, or erase workspaces.",
    "- The Free plan on Peal Cloud includes no X posts. Publishing to X needs a paid plan or a verified BYO X App.",
    "- X link posts ($0.20) are hard-blocked on Peal Cloud unless the workspace configures a verified BYO X App or runs self-hosted (`PEAL_BILLING_ENABLED=false`).",
    "",
  ].join("\n");
};

const HealthRoute = HttpRouter.add("GET", "/healthz", (request) =>
  Effect.gen(function* () {
    const health = yield* handleHealthCheck(request.headers);

    return HttpServerResponse.jsonUnsafe(health);
  }),
);

const ReadyRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    yield* router.add("GET", "/readyz", (request) =>
      Effect.gen(function* () {
        const readiness = yield* handleReadinessCheck({
          databaseConfigured: Option.isSome(config.databaseUrl),
          headers: request.headers,
          sql: Option.getOrUndefined(maybeSql),
        });

        if (readiness.ok) {
          yield* HttpMiddleware.withLoggerDisabled(Effect.void);
        }

        return HttpServerResponse.jsonUnsafe(readiness, {
          status: readiness.ok ? 200 : 503,
        }).pipe(HttpServerResponse.setHeader("cache-control", "no-store"));
      }),
    );
  }),
);

let cachedOpenApiResponse: HttpServerResponse.HttpServerResponse | undefined;

const getCachedOpenApiResponse = (): HttpServerResponse.HttpServerResponse => {
  if (cachedOpenApiResponse === undefined) {
    cachedOpenApiResponse = HttpServerResponse.jsonUnsafe(buildPealOpenApiDocument()).pipe(
      HttpServerResponse.setHeader("cache-control", "public, max-age=300"),
    );
  }

  return cachedOpenApiResponse;
};

const OpenApiRoute = HttpRouter.add("GET", "/openapi.json", () =>
  Effect.succeed(getCachedOpenApiResponse()),
);

const LlmsTxtRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const response = HttpServerResponse.text(buildLlmsTxt(config.apiUrl, config.appUrl), {
      contentType: "text/plain; charset=utf-8",
      status: 200,
    }).pipe(HttpServerResponse.setHeader("cache-control", "public, max-age=3600"));

    yield* router.add("GET", "/llms.txt", () => Effect.succeed(response));
  }),
);

const OAuthDiscoveryRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const response = HttpServerResponse.jsonUnsafe(
      buildOAuthProtectedResourceMetadata(config.apiUrl),
    );

    // RFC 9728 §3.1 path-scoped URL for the `/api/mcp` resource, plus the root URL that older
    // clients probe. Both describe the same single protected resource.
    yield* router.add("GET", OAUTH_PROTECTED_RESOURCE_MCP_PATH, () => Effect.succeed(response));
    yield* router.add("GET", OAUTH_PROTECTED_RESOURCE_ROOT_PATH, () => Effect.succeed(response));
  }),
);

const RPC_CALLS: ReadonlySet<string> = new Set(pealRpcExpose);

const isRpcCall = Schema.is(Schema.Struct({ tag: Schema.Unknown }));

/**
 * The messages of an `/rpc` body, read with the parser the RPC server uses on it, or `null` when
 * it does not parse.
 */
const rpcMessagesOf = (body: string): readonly unknown[] | null => {
  try {
    return RpcSerialization.ndjson.makeUnsafe().decode(`${body}\n`);
  } catch {
    return null;
  }
};

/**
 * Effect RPC HTTP transport at `/rpc` consumed by `@peal-social/cli` (`Domain.protocolHttp`)
 * and Effect UI browser clients — backed by the exact same hosted `PealApi` instance, and
 * limited to the calls in `pealRpcExpose`, at most `maxRpcCallsPerRequest` of them at a time.
 */
const PealRpcRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const server = yield* PealApi;

    yield* router.add("POST", "/rpc", (request) =>
      Effect.gen(function* () {
        // The hosted model answers a WebSocket upgrade with the live read its URL names, which the
        // list below never sees.
        if (request.headers["upgrade"]?.toLowerCase().includes("websocket") === true) {
          return HttpServerResponse.jsonUnsafe(
            { error: "/rpc does not serve WebSocket connections" },
            { status: 400 },
          );
        }

        const messages = yield* request.text.pipe(
          Effect.option,
          Effect.map(Option.map(rpcMessagesOf)),
        );
        if (Option.isNone(messages) || messages.value === null) {
          return HttpServerResponse.jsonUnsafe({ error: "Malformed RPC request" }, { status: 400 });
        }

        if (messages.value.length > maxRpcCallsPerRequest) {
          return HttpServerResponse.jsonUnsafe(
            { error: `Send at most ${String(maxRpcCallsPerRequest)} calls in one request to /rpc` },
            { status: 413 },
          );
        }

        const refused = messages.value
          .filter(isRpcCall)
          .find((message) => !RPC_CALLS.has(String(message.tag)));

        return refused === undefined
          ? yield* server.fetch
          : HttpServerResponse.jsonUnsafe(
              { error: "This operation is not available on /rpc" },
              { status: 404 },
            );
      }),
    );
  }),
);

/** What to know before sending a command again, for the ones that don't simply finish. */
const FINISHING_ADVICE: ReadonlyMap<string, string> = new Map([
  [
    "AcceptInvitation",
    "If Peal then says the invitation wasn't found, ask an owner to remove you and invite you again.",
  ],
  [
    "CreateWorkspace",
    "Without a commandId, sending it again creates another workspace, so look for this one in your workspaces first.",
  ],
]);

/**
 * What went wrong inside is for the server log: it can quote the database or the mail provider.
 * The caller learns that the change was kept and how to finish it, or what to correct when their
 * own input stands in the way and sending it again cannot help.
 */
const buildStrictSyncErrorResponse = (error: DomainSyncError) => {
  const ifRefused =
    FINISHING_ADVICE.get(error.commandName) ??
    "If Peal then says it already exists, create it again under a new ID.";

  return HttpServerResponse.jsonUnsafe(
    {
      commandName: error.commandName,
      error: "DomainSyncError",
      reason:
        error.callerReason ??
        `Your change was saved, but Peal couldn't finish applying it. Send the same request again, with the same commandId if you gave one. ${ifRefused}`,
    },
    { status: error.callerReason === undefined ? 500 : 422 },
  );
};

/** What `app` answers to a request the server sends itself. */
const answerOwnRequest = <A, E, R>(app: () => Effect.Effect<A, E, R>, request: Request) =>
  Effect.orDie(app()).pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
    Effect.scoped,
  );

/** An MCP session that isn't the caller's looks like one that never was, as its server says it. */
const unknownMcpSessionResponse = HttpServerResponse.jsonUnsafe(
  {
    error: {
      code: -32_600,
      message:
        "Unknown or expired MCP-Session-Id; send initialize without an MCP-Session-Id header to start a new session",
    },
    id: null,
    jsonrpc: "2.0",
  },
  { status: 404 },
);

/**
 * Global split-origin CORS (`PEAL_APP_URL` <-> `PEAL_API_URL`), CSRF protection on cookie-authenticated
 * mutations, RFC 9728 HTTP 401 `WWW-Authenticate` gate on `/api/mcp`, 2 MiB domain body cap,
 * `kind: "api"` developer logs, and strict `DomainSync` error response propagation.
 */
const GlobalSecurityAndAuditMiddleware = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const session = yield* Session;
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);

    bindDomainSyncServices(session, {
      betterAuth: Option.getOrUndefined(maybeBetterAuth),
      config,
      mailer: Option.getOrUndefined(maybeMailer),
      peal,
      publicHttp: Option.getOrUndefined(maybePublicHttp),
      store: Option.getOrUndefined(maybeStore),
      vault: Option.getOrUndefined(maybeVault),
    });

    const allowedOrigins = new Set<string>();
    const appOrigin = safeOrigin(config.appUrl);
    const apiOrigin = safeOrigin(config.apiUrl);
    if (appOrigin !== null) allowedOrigins.add(appOrigin);
    if (apiOrigin !== null) allowedOrigins.add(apiOrigin);

    const publicDataDeletionCorsOrigins = new Set<string>([
      ...allowedOrigins,
      resolveDataDeletionSiteOrigin(config.appUrl),
      "https://peal.social",
    ]);

    const apiBase = stripTrailingSlashes(config.apiUrl);
    const resourceMetadataUrl = buildOAuthProtectedResourceMetadataUrl(apiBase);

    const corsMiddleware = HttpMiddleware.cors({
      allowedHeaders: [
        "accept",
        "authorization",
        "content-type",
        "idempotency-key",
        "last-event-id",
        "mcp-protocol-version",
        "mcp-session-id",
        "x-peal-connect-token",
        "x-peal-profile-id",
        "x-peal-review-token",
        "x-peal-terms-version",
        "x-peal-workspace-id",
        "x-posthog-session-id",
      ],
      allowedMethods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
      allowedOrigins: (origin) => allowedOrigins.has(origin),
      credentials: true,
      exposedHeaders: ["mcp-session-id", "retry-after", "www-authenticate"],
      maxAge: 86_400,
    });

    const publicDataDeletionCorsMethods = new Set(["GET", "OPTIONS"]);

    const dataDeletionStatusCorsMiddleware = HttpMiddleware.cors({
      allowedHeaders: ["accept", "content-type"],
      allowedMethods: ["GET", "OPTIONS"],
      allowedOrigins: (origin) => publicDataDeletionCorsOrigins.has(origin),
      credentials: false,
      maxAge: 86_400,
    });

    const publicMcpAndOAuthCorsMiddleware = HttpMiddleware.cors({
      allowedHeaders: [
        "accept",
        "authorization",
        "content-type",
        "last-event-id",
        "mcp-protocol-version",
        "mcp-session-id",
      ],
      allowedMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowedOrigins: ["*"],
      credentials: false,
      exposedHeaders: ["mcp-session-id", "retry-after", "www-authenticate"],
      maxAge: 86_400,
    });

    const isPublicDataDeletionStatusRequest = (
      request: HttpServerRequest.HttpServerRequest,
    ): boolean =>
      publicDataDeletionCorsMethods.has(request.method.toUpperCase()) &&
      requestPathname(request.url).startsWith("/api/data-deletion/");

    const isPublicMcpOrOAuthCorsRequest = (
      request: HttpServerRequest.HttpServerRequest,
    ): boolean => {
      const pathname = stripTrailingSlashesKeepRoot(requestPathname(request.url));
      if (
        pathname === OAUTH_PROTECTED_RESOURCE_ROOT_PATH ||
        pathname.startsWith(`${OAUTH_PROTECTED_RESOURCE_ROOT_PATH}/`) ||
        pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/openid-configuration" ||
        pathname === "/api/auth/oauth2/register" ||
        pathname === "/api/auth/oauth2/token"
      ) {
        return true;
      }

      if (pathname === MCP_RESOURCE_PATH) {
        const hasCookieOnlyAuth =
          request.headers["cookie"] !== undefined &&
          !hasBearerAuthorization(request.headers["authorization"]);

        return !hasCookieOnlyAuth;
      }

      return false;
    };

    const limiter = yield* makeRequestLimiter;
    const mcpSessions = yield* makeMcpSessions((sessionId) =>
      auth.internalSystemHeaders("mcp-session-end").pipe(
        Effect.flatMap((headers) =>
          answerOwnRequest(
            router.asHttpEffect,
            new Request(`${apiBase}${MCP_RESOURCE_PATH}`, {
              headers: { ...headers, "mcp-session-id": sessionId },
              method: "DELETE",
            }),
          ),
        ),
        Effect.ignoreCause,
      ),
    );

    /** Counts a request before anything reads its body. */
    const admit = <E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const limited = limitedRequestOf(request.method, request.url);
        if (limited === undefined || request.method === "OPTIONS") {
          return yield* app;
        }

        const caller = yield* callerOf(
          { auth, store: Option.getOrUndefined(maybeStore) },
          request,
          limited,
        ).pipe(Effect.result);
        if (Result.isFailure(caller)) {
          return unavailableResponse(caller.failure.reason);
        }

        return yield* limiter.admit({ caller: caller.success, path: limited.path }, app);
      });

    const securityMiddleware = HttpMiddleware.make((app) =>
      Effect.suspend(() => {
        const requestAuthMemo = new Map<string, Effect.Effect<Actor, AuthFailure>>();

        return Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const pathname = requestPathname(request.url);
          const guardedPath = guardedPathOf(request.method, request.url);
          const metricRoute = normalizeHttpRoute(pathname);
          const method = request.method.toUpperCase();
          const requestStartedAtMs = yield* Clock.currentTimeMillis;

          const finishWithMetrics = (
            outgoingResponse: HttpServerResponse.HttpServerResponse,
          ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
            Effect.gen(function* () {
              const endedAtMs = yield* Clock.currentTimeMillis;
              yield* recordHttpMetrics({
                durationMs: endedAtMs - requestStartedAtMs,
                method,
                route: metricRoute,
                status: outgoingResponse.status,
              });

              return outgoingResponse;
            });

          // 1. CSRF origin/Sec-Fetch-Site validation on cookie-authenticated mutations
          if (MUTATION_METHODS.has(method) && !isCsrfExemptPath(pathname)) {
            const hasCookie = request.headers["cookie"] !== undefined;
            const hasNonCookieAuth =
              hasBearerAuthorization(request.headers["authorization"]) ||
              request.headers["x-peal-review-token"] !== undefined ||
              request.headers["x-peal-connect-token"] !== undefined ||
              request.headers["x-peal-internal-system-token"] !== undefined;

            if (hasCookie && !hasNonCookieAuth) {
              const originHeader = request.headers["origin"];
              const secFetchSite = request.headers["sec-fetch-site"]?.toLowerCase();
              const refererHeader = request.headers["referer"];

              let trusted = false;
              if (originHeader !== undefined) {
                const parsedOrigin = safeOrigin(originHeader);
                trusted = parsedOrigin !== null && allowedOrigins.has(parsedOrigin);
              } else if (secFetchSite === "same-origin" || secFetchSite === "same-site") {
                trusted = true;
              } else if (refererHeader !== undefined) {
                const parsedReferer = safeOrigin(refererHeader);
                trusted = parsedReferer !== null && allowedOrigins.has(parsedReferer);
              }

              if (!trusted) {
                return yield* finishWithMetrics(
                  HttpServerResponse.jsonUnsafe(
                    { error: "CSRF validation failed: untrusted request origin" },
                    { status: 403 },
                  ),
                );
              }
            }
          }

          // 2. RFC 9728 OAuth 2.1 Protected Resource HTTP 401 gate on `/api/mcp`
          let resolvedActor: Actor | null = null;
          if (guardedPath === "mcp" && method !== "OPTIONS") {
            const actorOutcome = yield* auth.resolveHeaders(request.headers).pipe(Effect.result);
            if (
              Result.isFailure(actorOutcome) &&
              actorOutcome.failure._tag === "SignInCheckUnavailable"
            ) {
              return yield* finishWithMetrics(unavailableResponse(actorOutcome.failure.reason));
            }
            if (Result.isFailure(actorOutcome)) {
              return yield* finishWithMetrics(
                HttpServerResponse.jsonUnsafe(
                  {
                    error: "Authentication required for Remote MCP",
                    resource_metadata: resourceMetadataUrl,
                  },
                  { status: 401 },
                ).pipe(
                  HttpServerResponse.setHeader(
                    "www-authenticate",
                    `Bearer resource_metadata="${resourceMetadataUrl}", scope="workspace:read workspace:write workspace:publish ads:read ads:propose"`,
                  ),
                ),
              );
            }
            resolvedActor = actorOutcome.success;
          }

          // Whose MCP sessions these are. The server ends them itself, under no caller.
          const admitted = yield* AdmittedRequest;
          const mcpCaller = guardedPath === "mcp" ? (admitted?.caller?.keys[0] ?? null) : null;
          const mcpSessionId = request.headers["mcp-session-id"];
          if (
            mcpCaller !== null &&
            mcpSessionId !== undefined &&
            !(yield* mcpSessions.claim(mcpSessionId, mcpCaller))
          ) {
            return yield* finishWithMetrics(unknownMcpSessionResponse);
          }

          const isApiLoggedPath = guardedPath === "rest" || guardedPath === "mcp";
          const startedAtMs = isApiLoggedPath ? requestStartedAtMs : 0;

          // `/v1/*`, `/rpc`, `/api/mcp` and the visitor routes take 2 MiB at most, or less by a limit of
          // their own. Without a session, only the request that starts one is answered, and it is kept.
          const maxBodyBytes =
            guardedPath === "mcp" && mcpSessionId === undefined
              ? MAX_MCP_INITIALIZE_BYTES
              : MAX_DOMAIN_BODY_BYTES;
          const syncErrorSlot: DomainSyncErrorSlot = {};
          const requestSyncId = randomTokenHex(16);
          registerRequestDomainSyncSlot(session, requestSyncId, syncErrorSlot);

          const downstreamApp = adaptMcpOriginForDownstream(app, request, guardedPath);

          const appOutcome = yield* limiter.run(maxBodyBytes, downstreamApp).pipe(
            // Every other route that reads a whole body gets the same limit. Uploads, webhooks and
            // the analytics relay read the stream and count it against limits of their own.
            Effect.provideService(HttpServerRequest.MaxBodySize, MAX_DOMAIN_BODY_SIZE),
            Effect.provideService(RequestDomainSyncSlot, syncErrorSlot),
            Effect.provideService(RequestDomainSyncId, requestSyncId),
            Effect.ensuring(
              Effect.sync(() => {
                unregisterRequestDomainSyncSlot(session, requestSyncId);
              }),
            ),
            Effect.exit,
          );

          if (syncErrorSlot.error !== undefined) {
            return yield* finishWithMetrics(buildStrictSyncErrorResponse(syncErrorSlot.error));
          }

          if (Exit.isFailure(appOutcome)) {
            const [errorResponse] = yield* HttpServerError.causeResponse(appOutcome.cause);
            const endedAtMs = yield* Clock.currentTimeMillis;
            yield* recordHttpMetrics({
              durationMs: endedAtMs - requestStartedAtMs,
              method,
              route: metricRoute,
              status: errorResponse.status,
            });
            return yield* Effect.failCause(appOutcome.cause);
          }

          const response = normalizeRestPayloadStatus(guardedPath, appOutcome.value);

          if (mcpCaller !== null) {
            if (method === "DELETE" && mcpSessionId !== undefined) {
              yield* mcpSessions.remove(mcpSessionId);
            } else if (mcpSessionId === undefined) {
              // The MCP server names a new session just before its answer is sent.
              yield* HttpEffect.appendPreResponseHandler((_request, answer) => {
                const started = answer.headers["mcp-session-id"];

                return started === undefined
                  ? Effect.succeed(answer)
                  : Effect.as(mcpSessions.add(started, mcpCaller), answer);
              });
            }
          }

          // 4. Persist `kind: "api"` developer logs ONLY for authenticated workspace members
          // (never trust unauthenticated `x-peal-workspace-id` headers or path segments to avoid
          // cross-tenant log flooding).
          if (isApiLoggedPath && Option.isSome(maybeStore)) {
            if (resolvedActor === null) {
              resolvedActor = yield* auth
                .resolveHeaders(request.headers)
                .pipe(Effect.orElseSucceed(() => null));
            }

            const workspaceId =
              resolvedActor !== null && resolvedActor._tag === "Member"
                ? resolvedActor.workspaceId
                : undefined;

            if (workspaceId !== undefined && workspaceId.length > 0) {
              const finishedAtMs = yield* Clock.currentTimeMillis;
              yield* maybeStore.value
                .recordDeveloperLog({
                  createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(finishedAtMs)),
                  endpoint: pathname,
                  id: `log_api_${randomTokenHex(8)}`,
                  kind: "api",
                  latencyMs: Math.max(1, finishedAtMs - startedAtMs),
                  method,
                  requestSummary: `${method} ${pathname}`,
                  responseSummary: `HTTP ${String(response.status)}`,
                  statusCode: response.status,
                  workspaceId,
                })
                .pipe(Effect.ignore);
            }
          }

          return yield* finishWithMetrics(response);
        }).pipe(admit, Effect.provideService(RequestAuthMemo, requestAuthMemo));
      }),
    );

    const securityHeadersMiddleware = HttpMiddleware.make((app) =>
      HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.succeed(HttpServerResponse.setHeaders(response, DEFAULT_SECURITY_HEADERS)),
      ).pipe(Effect.andThen(app)),
    );

    yield* router.addGlobalMiddleware((app) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;

        let corsApplied = corsMiddleware;
        if (isPublicDataDeletionStatusRequest(request)) {
          corsApplied = dataDeletionStatusCorsMiddleware;
        } else if (isPublicMcpOrOAuthCorsRequest(request)) {
          corsApplied = publicMcpAndOAuthCorsMiddleware;
        }

        return yield* securityHeadersMiddleware(corsApplied(securityMiddleware(app)));
      }),
    );
  }),
);

/**
 * Unified Peal HTTP router layer derived straight from `@alchemy.run/domain`:
 * - Global split-origin CORS (`PEAL_APP_URL` <-> `PEAL_API_URL`), CSRF protection, RFC 9728 MCP 401 gate, API logs
 * - `GET /healthz` (fast zero-DB liveness probe with `x-posthog-session-id` span correlation)
 * - `GET /readyz` (live PostgreSQL & operational/auth/domain schema readiness probe)
 * - `GET /llms.txt` (machine-readable plain-text overview)
 * - `GET /.well-known/oauth-protected-resource/api/mcp` and `GET /.well-known/oauth-protected-resource`
 *   (RFC 9728 OAuth 2.1 MCP discovery)
 * - `GET /openapi.json` (enriched OpenAPI 3.1.0 matching `buildPealOpenApiDocument()`)
 * - `/v1/...` (generated by `DomainHttp.toHttpApi`)
 * - `POST /api/mcp` (generated by `DomainAi.toMcp` over `McpServer.layerHttp`)
 * - `POST /rpc` (Effect RPC endpoint for `DomainCli.toCli` & Effect UI clients)
 */
export const PealServerRoutes = Layer.mergeAll(
  GlobalSecurityAndAuditMiddleware,
  HealthRoute,
  ReadyRoute,
  OpenApiRoute,
  LlmsTxtRoute,
  OAuthDiscoveryRoute,
  PealRpcRoute,
  PealMcpHttpLayer,
  HttpApiBuilder.layer(PealPublicHttpApi).pipe(
    Layer.provide(PealHttp.layerFor(PealPublicHttpApi)),
    Layer.provide(PublicRestHandlersLive),
    Layer.provide(PealSchemaErrorMiddlewareLive),
  ),
).pipe(
  Layer.provide([HttpPlatform.layer, Etag.layer]),
  Layer.provide([FileSystem.layerNoop({}), Path.layer]),
);

const ResendWebhookRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;

    yield* router.add("POST", "/api/webhooks/resend", (request) =>
      Effect.gen(function* () {
        const rawBody = yield* readBoundedRequestText(request, MAX_RESEND_WEBHOOK_BYTES);

        return yield* processResendWebhook({
          headers: request.headers,
          rawBody,
        }).pipe(
          Effect.provideService(ServerConfig, config),
          Effect.map((outcome) => HttpServerResponse.jsonUnsafe(outcome)),
          Effect.catchTag("ResendWebhookError", (error) =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe({ error: error.reason }, { status: error.status }),
            ),
          ),
        );
      }).pipe(Effect.catch((response) => Effect.succeed(response))),
    );
  }),
);

/**
 * Complete production Peal HTTP router combining domain API/MCP/RPC routes
 * with Better Auth Enterprise (`/api/auth/*`, SAML/SCIM/OAuth 2.1 discovery),
 * Day-1 Social & Ads OAuth onboarding (`/api/oauth/*`), Stripe Checkout/Portal (`/api/billing/*`),
 * Durable Public Visitor routes (`/api/public/review/:token`, `/api/public/connect/:token`),
 * Stripe webhooks (`/webhooks/stripe`), Resend webhooks (`/api/webhooks/resend`),
 * EU PostHog relay (`/pulse/site/e/*`),
 * zero-recompression media presigning, and Enterprise Settings endpoints.
 */
export const PealFullServerRoutes = Layer.mergeAll(
  PealServerRoutes,
  EnterpriseRoutes,
  OAuthConnectRoutes,
  MetaDataDeletionRoutes,
  BillingRoutes,
  PublicVisitorRoutes,
  ResendWebhookRoute,
).pipe(
  Layer.provide([HttpPlatform.layer, Etag.layer]),
  Layer.provide([FileSystem.layerNoop({}), Path.layer]),
);
