import type { Actor, NotSignedIn } from "@peal/domain";
import { buildPealOpenApiDocument, PealApi, PealHttp, PealPublicHttpApi } from "@peal/domain";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpBody from "effect/http/HttpBody";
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
import { SqlClient } from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { AuthService, RequestAuthMemo } from "../auth/AuthService.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { processResendWebhook } from "../mail/ResendWebhook.ts";
import {
  buildOAuthProtectedResourceMetadata,
  buildOAuthProtectedResourceMetadataUrl,
  OAUTH_PROTECTED_RESOURCE_MCP_PATH,
  OAUTH_PROTECTED_RESOURCE_ROOT_PATH,
  PealMcpHttpLayer,
} from "../mcp/PealMcpServer.ts";
import { handleHealthCheck, handleReadinessCheck } from "../runtime/PealRuntime.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import { BillingRoutes } from "./BillingRoutes.ts";
import {
  DomainSyncError,
  SYNCED_DOMAIN_COMMANDS,
  domainSyncErrorsCounter,
  extractSuccessfulRpcExitIds,
  isSuccessfulMcpResponse,
  parseMcpSyncedCommand,
  parseRpcSyncedCommands,
  syncDomainCommandPayload,
  syncDomainCommandSideEffects,
} from "./DomainSync.ts";
import { EnterpriseRoutes } from "./EnterpriseRoutes.ts";
import { randomTokenHex, readBoundedRequestText } from "./HttpHelpers.ts";
import { MetaDataDeletionRoutes } from "./MetaDataDeletionRoutes.ts";
import { OAuthConnectRoutes } from "./OAuthConnectRoutes.ts";
import { PublicRestHandlersLive } from "./PublicRestHandlers.ts";
import { PublicVisitorRoutes } from "./PublicVisitorRoutes.ts";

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
  "/api/oauth/providers",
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
    if (segments.length === 2 && (segments[1] === "checkout" || segments[1] === "portal")) {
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
    "> English-only, USD-only social media scheduling (8 platforms: LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta/Google Ads Change Sheet control plane for teams and AI agents.",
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

/**
 * Effect RPC HTTP transport at `/rpc` consumed by `@peal-social/cli` (`Domain.protocolHttp`)
 * and Effect UI browser clients — backed by the exact same hosted `PealApi` instance.
 */
const PealRpcRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const server = yield* PealApi;

    yield* router.add("*", "/rpc", server.fetch);
  }),
);

const handleDomainSyncFailure = (input: {
  readonly cause?: unknown;
  readonly err: DomainSyncError;
  readonly method: string;
  readonly metricRoute: string;
  readonly pathname: string;
  readonly strictDomainSync: boolean;
}): Effect.Effect<void, DomainSyncError> =>
  Effect.gen(function* () {
    yield* Metric.update(
      Metric.withAttributes(domainSyncErrorsCounter, {
        command: input.err.commandName,
        route: input.metricRoute,
      }),
      1,
    );
    yield* Effect.logError(
      `Domain sync side-effect failed on ${input.method} ${input.pathname} (${input.err.commandName}): ${input.err.reason}`,
      ...(input.cause !== undefined ? [input.cause] : []),
    );
    if (input.strictDomainSync) {
      return yield* input.err;
    }
  });

const buildStrictSyncErrorResponse = (err: DomainSyncError) =>
  HttpServerResponse.jsonUnsafe(
    {
      commandName: err.commandName,
      error: "DomainSyncError",
      reason: err.reason,
    },
    { status: 500 },
  );

/**
 * Global split-origin CORS (`PEAL_APP_URL` <-> `PEAL_API_URL`), CSRF protection on cookie-authenticated
 * mutations, RFC 9728 HTTP 401 `WWW-Authenticate` gate on `/api/mcp`, `kind: "api"` developer logs,
 * and domain-to-OperationalStore/Mailer sync on `/v1/*` commands.
 */
const GlobalSecurityAndAuditMiddleware = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const services = yield* Effect.context();

    const allowedOrigins = new Set<string>();
    const appOrigin = safeOrigin(config.appUrl);
    const apiOrigin = safeOrigin(config.apiUrl);
    if (appOrigin !== null) allowedOrigins.add(appOrigin);
    if (apiOrigin !== null) allowedOrigins.add(apiOrigin);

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
        "x-peal-workspace-id",
        "x-posthog-session-id",
      ],
      allowedMethods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
      allowedOrigins: (origin) => allowedOrigins.has(origin),
      credentials: true,
      exposedHeaders: ["mcp-session-id", "www-authenticate"],
      maxAge: 86_400,
    });

    const securityMiddleware = HttpMiddleware.make((app) =>
      Effect.suspend(() => {
        const requestAuthMemo = new Map<string, Result.Result<Actor, NotSignedIn>>();

        return Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const parsedUrl = new URL(request.url, config.apiUrl);
          const pathname = parsedUrl.pathname;
          const normalizedPath = stripTrailingSlashesKeepRoot(pathname);
          const metricRoute = normalizeHttpRoute(pathname);
          const method = request.method.toUpperCase();
          const requestStartedAtMs = yield* Clock.currentTimeMillis;

          const finishWithMetrics = (
            res: HttpServerResponse.HttpServerResponse,
          ): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
            Effect.gen(function* () {
              const endedAtMs = yield* Clock.currentTimeMillis;
              yield* recordHttpMetrics({
                durationMs: endedAtMs - requestStartedAtMs,
                method,
                route: metricRoute,
                status: res.status,
              });

              return res;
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
          if (normalizedPath === "/api/mcp" && method !== "OPTIONS") {
            const actorOutcome = yield* auth.resolveHeaders(request.headers).pipe(Effect.result);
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

          const isDomainRestCommand = method === "POST" && pathname.startsWith("/v1/");
          const isDomainRpcCall =
            method === "POST" &&
            normalizedPath === "/rpc" &&
            request.headers["upgrade"]?.toLowerCase() !== "websocket";
          const isDomainMcpCall = method === "POST" && normalizedPath === "/api/mcp";
          const isApiLoggedPath = pathname.startsWith("/v1/") || normalizedPath === "/api/mcp";
          const startedAtMs = isApiLoggedPath ? requestStartedAtMs : 0;

          // Enforce a 2 MiB hard body limit before buffering `/v1/*`, `/rpc`, or `/api/mcp` payloads.
          let rawBodyText = "";
          if (isDomainRestCommand || isDomainRpcCall || isDomainMcpCall) {
            const declaredLen = Number(request.headers["content-length"]);
            if (Number.isFinite(declaredLen) && declaredLen > MAX_DOMAIN_BODY_BYTES) {
              return yield* finishWithMetrics(
                HttpServerResponse.jsonUnsafe(
                  { error: `Request payload exceeds ${String(MAX_DOMAIN_BODY_BYTES)} byte limit` },
                  { status: 413 },
                ),
              );
            }

            const bodyResult = yield* request.text.pipe(
              Effect.provideService(HttpServerRequest.MaxBodySize, MAX_DOMAIN_BODY_SIZE),
              Effect.result,
            );
            if (Result.isFailure(bodyResult)) {
              return yield* finishWithMetrics(
                HttpServerResponse.jsonUnsafe(
                  { error: `Request payload exceeds ${String(MAX_DOMAIN_BODY_BYTES)} byte limit` },
                  { status: 413 },
                ),
              );
            }
            if (Buffer.byteLength(bodyResult.success, "utf8") > MAX_DOMAIN_BODY_BYTES) {
              return yield* finishWithMetrics(
                HttpServerResponse.jsonUnsafe(
                  { error: `Request payload exceeds ${String(MAX_DOMAIN_BODY_BYTES)} byte limit` },
                  { status: 413 },
                ),
              );
            }
            rawBodyText = bodyResult.success;
          }

          let response = yield* app.pipe(
            Effect.onError((cause) =>
              Effect.gen(function* () {
                const [errorResponse] = yield* HttpServerError.causeResponse(cause);
                const endedAtMs = yield* Clock.currentTimeMillis;
                yield* recordHttpMetrics({
                  durationMs: endedAtMs - requestStartedAtMs,
                  method,
                  route: metricRoute,
                  status: errorResponse.status,
                });
              }),
            ),
          );

          const runSyncContext = (
            commandName: string,
            effect: Effect.Effect<
              void,
              DomainSyncError,
              ServerConfig | AuthService | typeof PealApi.Client.Identifier
            >,
          ): Effect.Effect<void, DomainSyncError> =>
            effect.pipe(
              Effect.provideContext(services),
              Effect.provideService(ServerConfig, config),
              Effect.provideService(AuthService, auth),
              Effect.provideService(PealApi.Client, peal),
              Effect.catchTag("DomainSyncError", (err) =>
                handleDomainSyncFailure({
                  err,
                  method,
                  metricRoute,
                  pathname,
                  strictDomainSync: config.strictDomainSync,
                }),
              ),
              Effect.catchDefect((defect) =>
                handleDomainSyncFailure({
                  cause: defect,
                  err: new DomainSyncError({
                    commandName,
                    reason: `Unexpected defect: ${String(defect)}`,
                  }),
                  method,
                  metricRoute,
                  pathname,
                  strictDomainSync: config.strictDomainSync,
                }),
              ),
            );

          const strictSyncErrorResponse = (err: DomainSyncError) =>
            finishWithMetrics(buildStrictSyncErrorResponse(err));

          const resolveActorMeta = Effect.gen(function* () {
            if (resolvedActor === null) {
              resolvedActor = yield* auth
                .resolveHeaders(request.headers)
                .pipe(Effect.orElseSucceed(() => null));
            }
            const actorUserId =
              resolvedActor !== null &&
              (resolvedActor._tag === "Member" || resolvedActor._tag === "Person")
                ? resolvedActor.userId
                : undefined;
            const actorEmail =
              resolvedActor !== null &&
              (resolvedActor._tag === "Member" || resolvedActor._tag === "Person")
                ? resolvedActor.email
                : undefined;

            return { actorEmail, actorUserId };
          });

          // 3a. Synchronize successful `/v1/<CommandName>` mutations with OperationalStore/TokenVault/Mailer
          if (isDomainRestCommand && response.status >= 200 && response.status < 300) {
            const commandName = pathname.slice("/v1/".length).split("/")[0] ?? "";
            if (SYNCED_DOMAIN_COMMANDS.has(commandName) && rawBodyText.length > 0) {
              const { actorEmail, actorUserId } = yield* resolveActorMeta;
              const syncResult = yield* runSyncContext(
                commandName,
                syncDomainCommandSideEffects({
                  ...(actorEmail !== undefined ? { actorEmail } : {}),
                  ...(actorUserId !== undefined ? { actorUserId } : {}),
                  commandName,
                  rawBodyText,
                }),
              ).pipe(Effect.result);
              if (Result.isFailure(syncResult)) {
                return yield* strictSyncErrorResponse(syncResult.failure);
              }
            }
          }

          // 3b. Synchronize successful `/rpc` Effect RPC mutations (used by Effect UI app & CLI)
          if (
            isDomainRpcCall &&
            rawBodyText.length > 0 &&
            response.status >= 200 &&
            response.status < 300
          ) {
            const pendingRpcCommands = parseRpcSyncedCommands(rawBodyText);
            if (pendingRpcCommands.size > 0) {
              const { actorEmail, actorUserId } = yield* resolveActorMeta;
              let lineBuffer = "";

              const processRpcText = (
                chunkText: string,
                flush: boolean,
              ): Effect.Effect<void, DomainSyncError> =>
                Effect.gen(function* () {
                  lineBuffer += chunkText;
                  const newlineIndex = lineBuffer.lastIndexOf("\n");
                  let readyText = "";
                  if (flush) {
                    readyText = lineBuffer;
                    lineBuffer = "";
                  } else if (newlineIndex >= 0) {
                    readyText = lineBuffer.slice(0, newlineIndex + 1);
                    lineBuffer = lineBuffer.slice(newlineIndex + 1);
                  }

                  if (readyText.length === 0) {
                    return;
                  }

                  for (const succeededId of extractSuccessfulRpcExitIds(readyText)) {
                    const matched = pendingRpcCommands.get(succeededId);
                    if (matched === undefined) continue;
                    pendingRpcCommands.delete(succeededId);
                    yield* runSyncContext(
                      matched.commandName,
                      syncDomainCommandPayload({
                        ...(actorEmail !== undefined ? { actorEmail } : {}),
                        ...(actorUserId !== undefined ? { actorUserId } : {}),
                        commandName: matched.commandName,
                        payload: matched.payload,
                      }),
                    );
                  }
                });

              if (response.body._tag === "Uint8Array") {
                const syncResult = yield* processRpcText(
                  new TextDecoder().decode(response.body.body),
                  true,
                ).pipe(Effect.result);
                if (Result.isFailure(syncResult)) {
                  return yield* strictSyncErrorResponse(syncResult.failure);
                }
              } else if (response.body._tag === "Stream") {
                const decoder = new TextDecoder();
                const tapped = response.body.stream.pipe(
                  Stream.tap((chunk) =>
                    processRpcText(decoder.decode(chunk, { stream: true }), false),
                  ),
                  Stream.onEnd(Effect.suspend(() => processRpcText(decoder.decode(), true))),
                );
                response = HttpServerResponse.setBody(
                  response,
                  HttpBody.stream(tapped, response.body.contentType, response.body.contentLength),
                );
              }
            }
          }

          // 3c. Synchronize successful `/api/mcp` mutations (e.g. `Peal_ProposeAdChange_send`)
          if (
            isDomainMcpCall &&
            rawBodyText.length > 0 &&
            response.status >= 200 &&
            response.status < 300
          ) {
            const mcpCommand = parseMcpSyncedCommand(rawBodyText);
            if (mcpCommand !== null) {
              const { actorEmail, actorUserId } = yield* resolveActorMeta;
              let synced = false;
              const triggerOnce = (): Effect.Effect<void, DomainSyncError> => {
                if (synced) return Effect.void;
                synced = true;
                return runSyncContext(
                  mcpCommand.commandName,
                  syncDomainCommandPayload({
                    ...(actorEmail !== undefined ? { actorEmail } : {}),
                    ...(actorUserId !== undefined ? { actorUserId } : {}),
                    commandName: mcpCommand.commandName,
                    payload: mcpCommand.payload,
                  }),
                );
              };

              if (response.body._tag === "Uint8Array") {
                const bodyText = new TextDecoder().decode(response.body.body);
                if (isSuccessfulMcpResponse(bodyText)) {
                  const syncResult = yield* triggerOnce().pipe(Effect.result);
                  if (Result.isFailure(syncResult)) {
                    return yield* strictSyncErrorResponse(syncResult.failure);
                  }
                }
              } else if (response.body._tag === "Stream") {
                const decoder = new TextDecoder();
                let mcpBuffer = "";
                const tapped = response.body.stream.pipe(
                  Stream.tap((chunk) => {
                    if (synced || mcpBuffer.length >= 65_536) return Effect.void;
                    mcpBuffer += decoder.decode(chunk, { stream: true });
                    return isSuccessfulMcpResponse(mcpBuffer) ? triggerOnce() : Effect.void;
                  }),
                  Stream.onEnd(
                    Effect.suspend(() => {
                      if (synced) return Effect.void;
                      mcpBuffer += decoder.decode();
                      return isSuccessfulMcpResponse(mcpBuffer) ? triggerOnce() : Effect.void;
                    }),
                  ),
                );
                response = HttpServerResponse.setBody(
                  response,
                  HttpBody.stream(tapped, response.body.contentType, response.body.contentLength),
                );
              }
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
        }).pipe(Effect.provideService(RequestAuthMemo, requestAuthMemo));
      }),
    );

    yield* router.addGlobalMiddleware((app) => corsMiddleware(securityMiddleware(app)));
  }),
);

/**
 * Unified Peal V2 HTTP router layer derived straight from `@alchemy.run/domain`:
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
          Effect.catchTag("ResendWebhookError", (err) =>
            Effect.succeed(
              HttpServerResponse.jsonUnsafe({ error: err.reason }, { status: err.status }),
            ),
          ),
        );
      }).pipe(Effect.catch((res) => Effect.succeed(res))),
    );
  }),
);

/**
 * Complete production Peal V2 HTTP router combining domain API/MCP/RPC routes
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
