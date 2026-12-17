import type { Actor } from "@peal/domain";
import { buildPealOpenApiDocument, PealApi, PealHttp, PealPublicHttpApi } from "@peal/domain";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { AuthService } from "../auth/AuthService.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { buildOAuthProtectedResourceMetadata, PealMcpHttpLayer } from "../mcp/PealMcpServer.ts";
import { handleHealthCheck } from "../runtime/PealRuntime.ts";
import { BillingRoutes } from "./BillingRoutes.ts";
import { EnterpriseRoutes } from "./EnterpriseRoutes.ts";
import { randomTokenHex } from "./HttpHelpers.ts";
import { OAuthConnectRoutes } from "./OAuthConnectRoutes.ts";
import { PublicVisitorRoutes } from "./PublicVisitorRoutes.ts";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_DOMAIN_BODY_BYTES = 2 * 1024 * 1024;
const MAX_DOMAIN_BODY_SIZE = ByteSize.mebibytes(2);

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
  pathname === "/webhooks/stripe" ||
  pathname.startsWith("/pulse/site/e") ||
  pathname.startsWith("/api/public/");

const buildLlmsTxt = (apiUrl: string, appUrl: string): string => {
  const apiBase = apiUrl.replace(/\/+$/u, "");
  const appBase = appUrl.replace(/\/+$/u, "");

  return [
    "# Peal — Open-Source Social Scheduling & Ads Control Plane",
    "",
    "> English-only, USD-only social media scheduling (8 platforms: LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta/Google Ads Change Sheet control plane for teams and AI agents.",
    "",
    "## Endpoints",
    `- OpenAPI 3.1.0 Spec: ${apiBase}/openapi.json`,
    `- Remote MCP (Streamable HTTP + OAuth 2.1): ${apiBase}/api/mcp`,
    `- OAuth 2.1 Protected Resource Metadata (RFC 9728): ${apiBase}/.well-known/oauth-protected-resource`,
    `- OAuth 2.1 Authorization Server Metadata: ${apiBase}/.well-known/oauth-authorization-server`,
    `- Health Probe: ${apiBase}/healthz`,
    `- Web App: ${appBase}`,
    "",
    "## Safety Rules",
    "- AI agents & API keys may draft/schedule posts and propose Ads Change Sheets (`ads:propose`), but can NEVER approve paid ad spend (`ApproveAdChange`), execute rollbacks (`RollbackAdChange`), configure spend caps, cancel subscriptions, or erase workspaces.",
    "- X link posts ($0.20) are hard-blocked on Peal Cloud unless the workspace configures a verified BYO X App or runs self-hosted (`PEAL_BILLING_ENABLED=false`).",
    "",
  ].join("\n");
};

const HealthRoute = HttpRouter.add("GET", "/healthz", (request) =>
  Effect.map(handleHealthCheck(request.headers), (health) => HttpServerResponse.jsonUnsafe(health)),
);

const OpenApiRoute = HttpRouter.add("GET", "/openapi.json", () =>
  Effect.succeed(
    HttpServerResponse.jsonUnsafe(buildPealOpenApiDocument()).pipe(
      HttpServerResponse.setHeader("cache-control", "public, max-age=300"),
    ),
  ),
);

const LlmsTxtRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const body = buildLlmsTxt(config.apiUrl, config.appUrl);

    yield* router.add("GET", "/llms.txt", () =>
      Effect.succeed(
        HttpServerResponse.text(body, {
          contentType: "text/plain; charset=utf-8",
          status: 200,
        }).pipe(HttpServerResponse.setHeader("cache-control", "public, max-age=3600")),
      ),
    );
  }),
);

const OAuthDiscoveryRoute = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const metadata = buildOAuthProtectedResourceMetadata(config.apiUrl);

    yield* router.add("GET", "/.well-known/oauth-protected-resource", () =>
      Effect.succeed(HttpServerResponse.jsonUnsafe(metadata)),
    );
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

/**
 * Global split-origin CORS (`PEAL_APP_URL` <-> `PEAL_API_URL`), CSRF protection on cookie-authenticated
 * mutations, RFC 9728 HTTP 401 `WWW-Authenticate` gate on `/api/mcp`, 2 MiB hard body cap on domain
 * endpoints, and `kind: "api"` developer logs for authenticated workspace members.
 */
const GlobalSecurityAndAuditMiddleware = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const auth = yield* AuthService;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);

    const allowedOrigins = new Set<string>();
    const appOrigin = safeOrigin(config.appUrl);
    const apiOrigin = safeOrigin(config.apiUrl);
    if (appOrigin !== null) allowedOrigins.add(appOrigin);
    if (apiOrigin !== null) allowedOrigins.add(apiOrigin);

    const apiBase = config.apiUrl.replace(/\/+$/u, "");
    const resourceMetadataUrl = `${apiBase}/.well-known/oauth-protected-resource`;

    const corsMiddleware = HttpMiddleware.cors({
      allowedHeaders: [
        "accept",
        "authorization",
        "content-type",
        "last-event-id",
        "mcp-protocol-version",
        "mcp-session-id",
        "x-peal-connect-token",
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
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parsedUrl = new URL(request.url, config.apiUrl);
        const pathname = parsedUrl.pathname;
        const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
        const method = request.method.toUpperCase();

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
              return HttpServerResponse.jsonUnsafe(
                { error: "CSRF validation failed: untrusted request origin" },
                { status: 403 },
              );
            }
          }
        }

        // 2. RFC 9728 OAuth 2.1 Protected Resource HTTP 401 gate on `/api/mcp`
        let resolvedActor: Actor | null = null;
        if (normalizedPath === "/api/mcp" && method !== "OPTIONS") {
          const actorOutcome = yield* auth.resolveHeaders(request.headers).pipe(Effect.result);
          if (Result.isFailure(actorOutcome)) {
            return HttpServerResponse.jsonUnsafe(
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
            );
          }
          resolvedActor = actorOutcome.success;
        }

        const isDomainPost =
          method === "POST" &&
          (pathname.startsWith("/v1/") ||
            (normalizedPath === "/rpc" &&
              request.headers["upgrade"]?.toLowerCase() !== "websocket") ||
            normalizedPath === "/api/mcp");
        const isApiLoggedPath = pathname.startsWith("/v1/") || normalizedPath === "/api/mcp";
        const startedAtMs = isApiLoggedPath ? yield* Clock.currentTimeMillis : 0;

        // 3. Enforce a 2 MiB hard body cap on `/v1/*`, `/rpc`, and `/api/mcp` payloads
        if (isDomainPost) {
          const declaredLen = Number(request.headers["content-length"]);
          if (Number.isFinite(declaredLen) && declaredLen > MAX_DOMAIN_BODY_BYTES) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Request payload exceeds ${String(MAX_DOMAIN_BODY_BYTES)} byte limit` },
              { status: 413 },
            );
          }

          const bodyResult = yield* request.arrayBuffer.pipe(
            Effect.provideService(HttpServerRequest.MaxBodySize, MAX_DOMAIN_BODY_SIZE),
            Effect.result,
          );
          if (
            Result.isFailure(bodyResult) ||
            bodyResult.success.byteLength > MAX_DOMAIN_BODY_BYTES
          ) {
            return HttpServerResponse.jsonUnsafe(
              { error: `Request payload exceeds ${String(MAX_DOMAIN_BODY_BYTES)} byte limit` },
              { status: 413 },
            );
          }
        }

        const response = yield* app;

        // 4. Persist `kind: "api"` developer logs ONLY for authenticated workspace members
        // (never trust unauthenticated `x-peal-workspace-id` headers or path segments).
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

        return response;
      }),
    );

    yield* router.addGlobalMiddleware((app) => corsMiddleware(securityMiddleware(app)));
  }),
);

/**
 * Unified Peal V2 HTTP router layer derived straight from `@alchemy.run/domain`:
 * - Global split-origin CORS, CSRF protection, RFC 9728 MCP 401 gate, 2 MiB body cap, API logs
 * - `GET /healthz`, `GET /llms.txt`, `GET /.well-known/oauth-protected-resource`, `GET /openapi.json`
 * - `/v1/...` (`DomainHttp.toHttpApi`), `POST /api/mcp` (`DomainAi.toMcp`), `POST /rpc` (Effect RPC)
 */
export const PealServerRoutes = Layer.mergeAll(
  GlobalSecurityAndAuditMiddleware,
  HealthRoute,
  OpenApiRoute,
  LlmsTxtRoute,
  OAuthDiscoveryRoute,
  PealRpcRoute,
  PealMcpHttpLayer,
  HttpApiBuilder.layer(PealPublicHttpApi).pipe(Layer.provide(PealHttp.layerFor(PealPublicHttpApi))),
).pipe(
  Layer.provide([HttpPlatform.layer, Etag.layer]),
  Layer.provide([FileSystem.layerNoop({}), Path.layer]),
);

/**
 * Complete production Peal V2 HTTP router combining domain API/MCP/RPC routes
 * with Better Auth Enterprise, Day-1 Social & Ads OAuth, Stripe Billing, and Public Visitors.
 */
export const PealFullServerRoutes = Layer.mergeAll(
  PealServerRoutes,
  EnterpriseRoutes,
  OAuthConnectRoutes,
  BillingRoutes,
  PublicVisitorRoutes,
).pipe(
  Layer.provide([HttpPlatform.layer, Etag.layer]),
  Layer.provide([FileSystem.layerNoop({}), Path.layer]),
);
