import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  CreateWorkspace,
  PealApi,
  pealOperationAuthOf,
  RecordReviewDecision,
  RenameWorkspace,
} from "@peal/domain";
import { ApiErrorEnvelope } from "@peal/shared/Errors";
import {
  AdAccountId,
  ApiKeyId,
  PostId,
  ReviewBatchId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import { unsentOptionsWith } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpLive } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { UnsentOptions } from "../src/runtime/UnsentOptions.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { BatchCreated, decodeJson, makeReviewServer, PublicBatch } from "./review-harness.ts";

const API_ORIGIN = "https://api.peal.example";
const APP_ORIGIN = "https://app.peal.example";
const FOREIGN_MCP_ORIGIN = "https://claude.ai";

const decodeApiError = Schema.decodeUnknownSync(ApiErrorEnvelope);

const makeServerHarness = () =>
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const domainRuntime = makePealRuntimeInMemory();

    const coreInfra = Layer.mergeAll(
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      MediaStorageMemory,
      PostHogServiceMemory,
      PublicHttpLive(),
      ServerConfigTest({
        apiUrl: API_ORIGIN,
        appUrl: APP_ORIGIN,
      }),
    );

    const betterAuth = PealBetterAuthLive.pipe(Layer.provide(coreInfra), Layer.orDie);
    const infra = Layer.mergeAll(
      coreInfra,
      TokenVaultLive.pipe(Layer.provide(coreInfra)),
      betterAuth,
      Layer.succeed(AuthService, auth),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(infra));

    const unsentOptions = Layer.succeed(
      UnsentOptions,
      unsentOptionsWith({ threadsLocationTagging: false }),
    );
    const services = Layer.mergeAll(
      infra,
      externals,
      unsentOptions,
      domainRuntime.layer.pipe(Layer.provide(Layer.mergeAll(externals, unsentOptions))),
    );

    let pealClient: Context.Service.Shape<typeof PealApi.Client> | undefined;
    const capture = Layer.effectDiscard(
      Effect.gen(function* () {
        pealClient = yield* PealApi.Client;
      }),
    ).pipe(Layer.provide(services));

    const { dispose, handler } = HttpRouter.toWebHandler(
      Layer.mergeAll(PealFullServerRoutes, capture).pipe(Layer.provide(services)),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    // Warm up router so captured services are populated
    yield* Effect.promise(() => handler(new Request(`${API_ORIGIN}/healthz`)));

    const workspaceId = WorkspaceId.make("ws_pr_a2");
    const ownerId = UserId.make("usr_pr_a2_owner");
    const agentId = UserId.make("usr_pr_a2_agent");

    yield* auth.registerSession({
      secondFactor: true,
      token: "person_pr_a2",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "owner_pr_a2",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_pr_a2_agent"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "workspace:write", "workspace:publish", "ads:read", "ads:propose"],
      secret: "peal_sk_pr_a2_agent",
      userId: agentId,
      workspaceId,
    });

    if (pealClient === undefined) {
      return yield* Effect.die("PealApi.Client was not captured");
    }

    yield* pealClient.CreateWorkspace(
      new CreateWorkspace({
        name: "Northstar PR-A2",
        ownerId,
        slug: "northstar-pr-a2",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: { authorization: "Bearer person_pr_a2" } },
    );

    return { auth, handler, peal: pealClient, workspaceId };
  }).pipe(Effect.provide(AuthServiceMemory));

describe("PR-A2: Structured JSON 400s, 3 guard fixes, SEC-5, and MCP/OAuth CORS", () => {
  it.live(
    "returns structured JSON ApiErrorEnvelope for malformed JSON, bad query, invalid enum literals, missing fields, 415, and 413",
    () =>
      Effect.gen(function* () {
        const { handler } = yield* makeServerHarness();

        // 1. Raw malformed JSON body -> 400 JSON ApiErrorEnvelope
        const malformedJsonRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/profiles`, {
              body: "{bad",
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(malformedJsonRes.status).toBe(400);
        expect(malformedJsonRes.headers.get("content-type")).toContain("application/json");
        const malformedRaw: unknown = yield* Effect.promise(() => malformedJsonRes.json());
        const malformedBody = decodeApiError(malformedRaw);
        expect(malformedBody.error.code).toBe("INVALID_REQUEST");
        expect(malformedBody.error.message.toLowerCase()).toContain("json");
        expect(malformedBody.error.retryable).toBe(false);
        expect(malformedBody.error.transient).toBe(false);
        expect(malformedBody.error.fieldIssues?.[0]?.location).toBe("payload");

        // 2. Bad query parameter (?limit=abc) -> 400 JSON ApiErrorEnvelope with query field path
        const badQueryRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/profiles?limit=abc`, {
              headers: { authorization: "Bearer peal_sk_pr_a2_agent" },
              method: "GET",
            }),
          ),
        );
        expect(badQueryRes.status).toBe(400);
        expect(badQueryRes.headers.get("content-type")).toContain("application/json");
        const badQueryRaw: unknown = yield* Effect.promise(() => badQueryRes.json());
        const badQueryBody = decodeApiError(badQueryRaw);
        expect(badQueryBody.error.code).toBe("INVALID_REQUEST");
        expect(badQueryBody.error.retryable).toBe(false);
        expect(badQueryBody.error.transient).toBe(false);
        expect(badQueryBody.error.fieldIssues?.[0]?.location).toBe("query");
        expect(badQueryBody.error.fieldIssues?.[0]?.field).toBe("query.limit");

        // 3. Invalid enum literal (platform: "invalid") -> 400 JSON ApiErrorEnvelope with accepted[]
        const badEnumRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/posts/validate`, {
              body: JSON.stringify({
                parts: [{ text: "Hello Northstar" }],
                targets: [{ platform: "invalid", targetId: "tgt_1" }],
              }),
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(badEnumRes.status).toBe(400);
        expect(badEnumRes.headers.get("content-type")).toContain("application/json");
        const badEnumRaw: unknown = yield* Effect.promise(() => badEnumRes.json());
        const badEnumBody = decodeApiError(badEnumRaw);
        expect(badEnumBody.error.code).toBe("INVALID_REQUEST");
        const platformIssue = badEnumBody.error.fieldIssues?.find(
          (issue) => issue.field === "payload.targets[0].platform",
        );
        expect(platformIssue).toBeDefined();
        expect(platformIssue?.location).toBe("payload");
        expect(platformIssue?.accepted).toEqual([...allSocialPlatforms]);

        // 4. Missing required field on domain command POST /v1/CreatePost ({}) -> 400 JSON ApiErrorEnvelope
        const missingInputRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/CreatePost`, {
              body: "{}",
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(missingInputRes.status).toBe(400);
        expect(missingInputRes.headers.get("content-type")).toContain("application/json");
        const missingInputRaw: unknown = yield* Effect.promise(() => missingInputRes.json());
        const missingInputBody = decodeApiError(missingInputRaw);
        expect(missingInputBody.error.code).toBe("INVALID_REQUEST");
        expect(
          missingInputBody.error.fieldIssues?.some((issue) => issue.field === "payload.input"),
        ).toBe(true);

        // 4b. Multiple invalid fields return all fieldIssues (`errors: "all"`)
        const multiFieldRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/CreatePost`, {
              body: JSON.stringify({
                input: {
                  idempotencyKey: 123,
                  parts: "not-an-array",
                  postId: 456,
                },
              }),
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(multiFieldRes.status).toBe(400);
        const multiFieldRaw: unknown = yield* Effect.promise(() => multiFieldRes.json());
        const multiFieldBody = decodeApiError(multiFieldRaw);
        expect(multiFieldBody.error.code).toBe("INVALID_REQUEST");
        expect(multiFieldBody.error.fieldIssues?.length ?? 0).toBeGreaterThanOrEqual(2);

        // 5. Unsupported Content-Type: text/plain -> 415 JSON ApiErrorEnvelope
        const unsupportedTypeRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/profiles`, {
              body: "displayName=Northstar",
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "text/plain",
              },
              method: "POST",
            }),
          ),
        );
        expect(unsupportedTypeRes.status).toBe(415);
        expect(unsupportedTypeRes.headers.get("content-type")).toContain("application/json");
        const unsupportedTypeRaw: unknown = yield* Effect.promise(() => unsupportedTypeRes.json());
        const unsupportedTypeBody = decodeApiError(unsupportedTypeRaw);
        expect(unsupportedTypeBody.error.code).toBe("INVALID_REQUEST");
        expect(unsupportedTypeBody.error.retryable).toBe(false);
        expect(unsupportedTypeBody.error.transient).toBe(false);

        // 6. Oversized payload (> 2 MiB) -> 413 JSON ApiErrorEnvelope
        const oversizedBody = JSON.stringify({
          displayName: "Northstar",
          externalId: "x".repeat(2_200_000),
        });
        const tooLargeRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/profiles`, {
              body: oversizedBody,
              headers: {
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(tooLargeRes.status).toBe(413);
        expect(tooLargeRes.headers.get("content-type")).toContain("application/json");
        const tooLargeRaw: unknown = yield* Effect.promise(() => tooLargeRes.json());
        const tooLargeBody = decodeApiError(tooLargeRaw);
        expect(tooLargeBody.error.code).toBe("INVALID_REQUEST");
        expect(tooLargeBody.error.retryable).toBe(false);
        expect(tooLargeBody.error.transient).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.live(
    "throws HumanSessionRequired on RenameWorkspace, ConnectAdAccount, and RecordReviewDecision for API keys while keeping SEC-5 routes unexposed and Visitor review links working",
    () =>
      Effect.gen(function* () {
        const { handler, peal, workspaceId } = yield* makeServerHarness();

        // 1. RenameWorkspace with API key -> HumanSessionRequired (not Forbidden)
        const renameOutcome = yield* peal
          .RenameWorkspace(
            new RenameWorkspace({
              name: "Agent Rename",
              timeZone: TimeZone.make("UTC"),
              workspaceId,
            }),
            { headers: { authorization: "Bearer peal_sk_pr_a2_agent" } },
          )
          .pipe(Effect.result);
        expect(Result.isFailure(renameOutcome)).toBe(true);
        if (Result.isFailure(renameOutcome)) {
          expect(renameOutcome.failure._tag).toBe("HumanSessionRequired");
        }

        // 2. ConnectAdAccount with API key -> HumanSessionRequired (not Forbidden)
        const connectAdOutcome = yield* peal
          .ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: AdAccountId.make("ad_guard_check"),
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "Guard Check Ads",
              externalAccountId: "act_guard_check",
              network: "meta",
              vaultRef: "vault:guard",
              workspaceId,
            }),
            { headers: { authorization: "Bearer peal_sk_pr_a2_agent" } },
          )
          .pipe(Effect.result);
        expect(Result.isFailure(connectAdOutcome)).toBe(true);
        if (Result.isFailure(connectAdOutcome)) {
          expect(connectAdOutcome.failure._tag).toBe("HumanSessionRequired");
        }

        // 3. SEC-5: Direct HTTP /v1/ConnectSocialAccount and /v1/ConnectAdAccount return 404 even for owner
        const httpConnectSocial = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/ConnectSocialAccount`, {
              body: JSON.stringify({ input: {} }),
              headers: {
                authorization: "Bearer owner_pr_a2",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(httpConnectSocial.status).toBe(404);

        const httpConnectAd = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/ConnectAdAccount`, {
              body: JSON.stringify({ input: {} }),
              headers: {
                authorization: "Bearer owner_pr_a2",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(httpConnectAd.status).toBe(404);

        // 4. RecordReviewDecision with API key -> HumanSessionRequired, while external Visitor /review/:token succeeds
        const reviewServer = yield* makeReviewServer({ uncheckedMedia: true });
        const createdPost = yield* reviewServer.createPost("post_guard_1", {
          text: "Review guard test copy",
        });
        expect(createdPost.status).toBe(200);

        const batchRes = yield* reviewServer.createBatch(["post_guard_1"]);
        expect(batchRes.status).toBe(201);
        const batch = yield* decodeJson(BatchCreated, batchRes.text);

        // API key/MCP token calling RecordReviewDecision gets HumanSessionRequired
        const agentDecisionOutcome = yield* reviewServer.peal
          .RecordReviewDecision(
            new RecordReviewDecision({
              comment: "Agent trying to approve",
              decision: "approved",
              postId: PostId.make("post_guard_1"),
              reviewBatchId: ReviewBatchId.make(batch.reviewBatchId),
              reviewerName: "Agent",
              revision: 0,
              tokenDigest: null,
            }),
            { headers: { authorization: "Bearer agent_token" } },
          )
          .pipe(Effect.result);
        expect(Result.isFailure(agentDecisionOutcome)).toBe(true);
        if (Result.isFailure(agentDecisionOutcome)) {
          expect(agentDecisionOutcome.failure._tag).toBe("HumanSessionRequired");
        }

        // External visitor using /api/public/review/:token still succeeds 100%
        const publicViewRes = yield* reviewServer.request(`/api/public/review/${batch.token}`);
        expect(publicViewRes.status).toBe(200);
        const publicBatch = yield* decodeJson(PublicBatch, publicViewRes.text);
        const contentDigest = publicBatch.posts[0]?.contentDigest;
        expect(contentDigest).toBeDefined();

        const visitorDecisionRes = yield* reviewServer.request(
          `/api/public/review/${batch.token}/decisions`,
          {
            body: {
              comment: "Looks great",
              contentDigest: contentDigest ?? "",
              decision: "approved",
              postId: "post_guard_1",
              reviewerName: "Dana",
            },
          },
        );
        expect(visitorDecisionRes.status).toBe(200);
      }).pipe(Effect.scoped),
  );

  it.live(
    "matches PEAL_OPERATION_AUTH scopes against live HTTP runtime for WorkspaceAnalytics.get",
    () =>
      Effect.gen(function* () {
        const { auth, handler, workspaceId } = yield* makeServerHarness();
        const declaredAuth = pealOperationAuthOf("Peal.WorkspaceAnalytics.get");
        expect(declaredAuth).toEqual({
          auth: "api-key-or-oauth",
          scopes: ["workspace:read", "ads:read"],
        });

        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_ads_only"),
          revoked: false,
          role: "editor",
          scopes: ["ads:read"],
          secret: "peal_sk_ads_only_pr_a2",
          userId: UserId.make("usr_pr_a2_ads_only"),
          workspaceId: WorkspaceId.make(workspaceId),
        });
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_both_scopes"),
          revoked: false,
          role: "editor",
          scopes: declaredAuth?.auth === "api-key-or-oauth" ? declaredAuth.scopes : [],
          secret: "peal_sk_both_scopes_pr_a2",
          userId: UserId.make("usr_pr_a2_both_scopes"),
          workspaceId: WorkspaceId.make(workspaceId),
        });

        const adsOnlyRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/WorkspaceAnalytics/${workspaceId}`, {
              headers: { authorization: "Bearer peal_sk_ads_only_pr_a2" },
              method: "GET",
            }),
          ),
        );
        expect(adsOnlyRes.status).toBe(403);

        const bothScopesRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/v1/WorkspaceAnalytics/${workspaceId}`, {
              headers: { authorization: "Bearer peal_sk_both_scopes_pr_a2" },
              method: "GET",
            }),
          ),
        );
        expect(bothScopesRes.status).toBe(200);
      }).pipe(Effect.scoped),
  );

  it.live(
    "serves wildcard non-credentialed CORS for OAuth discovery, DCR, token, and Bearer /api/mcp while keeping cookie routes strict",
    () =>
      Effect.gen(function* () {
        const { handler } = yield* makeServerHarness();

        // 1. Cross-origin GET + OPTIONS on RFC 9728 protected resource metadata
        const discoveryOptions = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/.well-known/oauth-protected-resource/api/mcp`, {
              headers: {
                "access-control-request-method": "GET",
                origin: FOREIGN_MCP_ORIGIN,
              },
              method: "OPTIONS",
            }),
          ),
        );
        expect(discoveryOptions.status).toBe(204);
        expect(discoveryOptions.headers.get("access-control-allow-origin")).toBe("*");
        expect(discoveryOptions.headers.get("access-control-allow-credentials")).toBeNull();

        const discoveryGet = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/.well-known/oauth-protected-resource/api/mcp`, {
              headers: { origin: FOREIGN_MCP_ORIGIN },
              method: "GET",
            }),
          ),
        );
        expect(discoveryGet.status).toBe(200);
        expect(discoveryGet.headers.get("access-control-allow-origin")).toBe("*");
        expect(discoveryGet.headers.get("access-control-allow-credentials")).toBeNull();

        // 2. Cross-origin OPTIONS preflight on OAuth authorization server, openid-configuration, DCR, and token
        for (const path of [
          "/.well-known/oauth-authorization-server",
          "/.well-known/openid-configuration",
          "/api/auth/oauth2/register",
          "/api/auth/oauth2/token",
        ]) {
          const preflight = yield* Effect.promise(() =>
            handler(
              new Request(`${API_ORIGIN}${path}`, {
                headers: {
                  "access-control-request-headers": "authorization, content-type",
                  "access-control-request-method": path.startsWith("/api/auth/") ? "POST" : "GET",
                  origin: FOREIGN_MCP_ORIGIN,
                },
                method: "OPTIONS",
              }),
            ),
          );
          expect(preflight.status, path).toBe(204);
          expect(preflight.headers.get("access-control-allow-origin"), path).toBe("*");
          expect(preflight.headers.get("access-control-allow-credentials"), path).toBeNull();
        }

        // 3. Cross-origin OPTIONS preflight + POST on /api/mcp (Bearer + 401 WWW-Authenticate probe)
        const mcpPreflight = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/mcp`, {
              headers: {
                "access-control-request-headers":
                  "authorization, content-type, mcp-protocol-version, mcp-session-id",
                "access-control-request-method": "POST",
                origin: FOREIGN_MCP_ORIGIN,
              },
              method: "OPTIONS",
            }),
          ),
        );
        expect(mcpPreflight.status).toBe(204);
        expect(mcpPreflight.headers.get("access-control-allow-origin")).toBe("*");
        expect(mcpPreflight.headers.get("access-control-allow-credentials")).toBeNull();
        const allowedHeaders =
          mcpPreflight.headers.get("access-control-allow-headers")?.toLowerCase() ?? "";
        expect(allowedHeaders).toContain("mcp-protocol-version");
        expect(allowedHeaders).toContain("mcp-session-id");

        const mcpUnauthorizedPost = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/mcp`, {
              body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: {} }),
              headers: {
                "content-type": "application/json",
                origin: FOREIGN_MCP_ORIGIN,
              },
              method: "POST",
            }),
          ),
        );
        expect(mcpUnauthorizedPost.status).toBe(401);
        expect(mcpUnauthorizedPost.headers.get("access-control-allow-origin")).toBe("*");
        expect(mcpUnauthorizedPost.headers.get("access-control-allow-credentials")).toBeNull();
        expect(mcpUnauthorizedPost.headers.get("access-control-expose-headers")).toContain(
          "www-authenticate",
        );

        const mcpBearerPost = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/mcp`, {
              body: JSON.stringify({
                id: 1,
                jsonrpc: "2.0",
                method: "initialize",
                params: {
                  capabilities: {},
                  clientInfo: { name: "claude-web", version: "1.0.0" },
                  protocolVersion: "2025-11-25",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer peal_sk_pr_a2_agent",
                "content-type": "application/json",
                origin: FOREIGN_MCP_ORIGIN,
              },
              method: "POST",
            }),
          ),
        );
        expect(mcpBearerPost.status).toBe(200);
        expect(mcpBearerPost.headers.get("access-control-allow-origin")).toBe("*");
        expect(mcpBearerPost.headers.get("access-control-allow-credentials")).toBeNull();
        expect(mcpBearerPost.headers.get("access-control-expose-headers")).toContain(
          "mcp-session-id",
        );
        const mcpBearerText = yield* Effect.promise(() => mcpBearerPost.text());
        expect(mcpBearerText).toContain('"protocolVersion":"2025-11-25"');
        expect(mcpBearerText).not.toContain("-32700");

        // 4. Cookie-authenticated routes MUST still reject foreign origins and allow trusted appOrigin with credentials
        const foreignCookieRoute = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/config`, {
              headers: { origin: FOREIGN_MCP_ORIGIN },
              method: "GET",
            }),
          ),
        );
        expect(foreignCookieRoute.headers.get("access-control-allow-origin")).toBeNull();

        const foreignCookieMcp = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/mcp`, {
              body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "initialize", params: {} }),
              headers: {
                "content-type": "application/json",
                cookie: "better-auth.session_token=owner_pr_a2",
                origin: FOREIGN_MCP_ORIGIN,
              },
              method: "POST",
            }),
          ),
        );
        expect(foreignCookieMcp.headers.get("access-control-allow-origin")).toBeNull();

        const trustedCookieRoute = yield* Effect.promise(() =>
          handler(
            new Request(`${API_ORIGIN}/api/config`, {
              headers: { origin: APP_ORIGIN },
              method: "GET",
            }),
          ),
        );
        expect(trustedCookieRoute.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
        expect(trustedCookieRoute.headers.get("access-control-allow-credentials")).toBe("true");
      }).pipe(Effect.scoped),
  );
});
