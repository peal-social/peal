import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { buildPealOpenApiDocument, pealMcpExpose } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const wsId = WorkspaceId.make("ws_http_mcp_1");
const ownerId = UserId.make("usr_http_owner");
const agentId = UserId.make("usr_mcp_agent");

const HealthSchema = Schema.Struct({
  ok: Schema.Boolean,
  posthogSessionId: Schema.optional(Schema.String),
});

const ReadySchema = Schema.Struct({
  checks: Schema.Struct({
    database: Schema.Literals(["ok", "error"]),
    schema: Schema.Literals(["ok", "error"]),
  }),
  mode: Schema.Literals(["memory", "postgres"]),
  ok: Schema.Boolean,
  posthogSessionId: Schema.optional(Schema.String),
});

const OAuthMetaSchema = Schema.Struct({
  resource: Schema.String,
  scopes_supported: Schema.Array(Schema.String),
});

const CommandReceiptSchema = Schema.Struct({
  stream: Schema.String,
  version: Schema.Finite,
});

const WorkspacePostsViewSchema = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      previewText: Schema.String,
      status: Schema.String,
    }),
  ),
});

const McpListToolsResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      tools: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  }),
);

const McpCallToolResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      content: Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
      isError: Schema.Boolean,
      structuredContent: Schema.optional(Schema.Unknown),
    }),
  }),
);

const makeServerLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );

  const seedTokens = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      yield* auth.registerSession({
        secondFactor: true,
        token: "person_token",
        userId: ownerId,
      });
      yield* auth.registerSession({
        role: "owner",
        secondFactor: true,
        token: "owner_token",
        userId: ownerId,
        workspaceId: wsId,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_mcp_agent"),
        revoked: false,
        role: "editor",
        scopes: ["workspace:read", "workspace:write", "ads:read", "ads:propose"],
        secret: "agent_token",
        userId: agentId,
        workspaceId: wsId,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  return Layer.mergeAll(PealServerRoutes, seedTokens).pipe(Layer.provide(runtimeWithAuth));
};

describe("Unified @alchemy.run/domain HTTP API, OpenAPI, Fern Export, and MCP Server", () => {
  it.live(
    "serves /healthz, RFC 9728 OAuth metadata, /openapi.json in sync with packages/sdk/fern/openapi/openapi.json, and /v1 endpoints",
    () =>
      Effect.gen(function* () {
        const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer(), {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const healthRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/healthz", {
              headers: { "x-posthog-session-id": "ph_sess_99" },
            }),
          ),
        );
        expect(healthRes.status).toBe(200);
        const healthRaw = yield* Effect.promise(() => healthRes.json());
        const healthJson = Schema.decodeUnknownSync(HealthSchema)(healthRaw);
        expect(healthJson.ok).toBe(true);
        expect(healthJson.posthogSessionId).toBe("ph_sess_99");

        const readyRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/readyz", {
              headers: { "x-posthog-session-id": "ph_sess_99" },
            }),
          ),
        );
        expect(readyRes.status).toBe(200);
        const readyRaw = yield* Effect.promise(() => readyRes.json());
        const readyJson = Schema.decodeUnknownSync(ReadySchema)(readyRaw);
        expect(readyJson.ok).toBe(true);
        expect(readyJson.mode).toBe("memory");
        expect(readyJson.checks).toEqual({ database: "ok", schema: "ok" });
        expect(readyJson.posthogSessionId).toBe("ph_sess_99");

        const oauthRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/.well-known/oauth-protected-resource")),
        );
        expect(oauthRes.status).toBe(200);
        const oauthRaw = yield* Effect.promise(() => oauthRes.json());
        const oauthJson = Schema.decodeUnknownSync(OAuthMetaSchema)(oauthRaw);
        expect(oauthJson.resource).toBe("https://api.peal.example/api/mcp");
        expect(oauthJson.scopes_supported).toContain("ads:propose");

        // RFC 9728 §3.1 path-scoped discovery for the `/api/mcp` resource serves the same metadata
        // without demanding credentials.
        const scopedOauthRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/.well-known/oauth-protected-resource/api/mcp"),
          ),
        );
        expect(scopedOauthRes.status).toBe(200);
        const scopedOauthRaw = yield* Effect.promise(() => scopedOauthRes.json());
        expect(scopedOauthRaw).toEqual(oauthRaw);

        // /openapi.json matches buildPealOpenApiDocument(), and packages/sdk/fern/openapi/openapi.json carries every route path
        const openApiRes = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/openapi.json")),
        );
        expect(openApiRes.status).toBe(200);
        const servedSpec = yield* Effect.promise(() => openApiRes.json());
        expect(servedSpec).toEqual(buildPealOpenApiDocument());

        const fernSpecPath = path.resolve(
          import.meta.dirname,
          "../../sdk/fern/openapi/openapi.json",
        );
        const fernSpecRaw = readFileSync(fernSpecPath, "utf-8");
        expect(fernSpecRaw).toContain('"x-fern-sdk-group-name": "posts"');
        expect(fernSpecRaw).toContain('"x-fern-sdk-method-name": "proposeChange"');
        expect(fernSpecRaw).toContain('"x-fern-streaming"');
        expect(fernSpecRaw).toContain('"x-fern-global-headers"');
        expect(fernSpecRaw).toContain('"$ref": "#/components/schemas/CommandReceipt"');
        // Only the public `/v1/capabilities` endpoint explicitly declares `"security": []`.
        expect(fernSpecRaw.match(/"security": \[\]/gu)).toHaveLength(1);
        expect(fernSpecRaw).toContain('"x-peal-auth": "human-session"');
        expect(fernSpecRaw).toContain('"x-fern-ignore": true');
        expect(fernSpecRaw).not.toContain('"Infinity"');

        // DomainHttp.toHttpApi command + read-your-writes view round-trip
        const wsRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/v1/CreateWorkspace", {
              body: JSON.stringify({
                input: {
                  name: "Northstar HTTP",
                  ownerId,
                  slug: "northstar-http",
                  timeZone: "America/New_York",
                },
              }),
              headers: {
                authorization: "Bearer person_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(wsRes.status).toBe(200);
        const wsRaw = yield* Effect.promise(() => wsRes.json());
        const wsReceipt = Schema.decodeUnknownSync(CommandReceiptSchema)(wsRaw);
        expect(wsReceipt.stream).toMatch(/^Workspace\/ws_[0-9a-f]{32}$/u);

        const postRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/v1/CreatePost", {
              body: JSON.stringify({
                input: {
                  idempotencyKey: "http_post_1",
                  parts: [{ mediaIds: [], text: "Published via @alchemy.run/domain/Http!" }],
                  postId: "post_http_1",
                  targets: [
                    {
                      platform: "linkedin",
                      socialAccountId: "soc_li_1",
                      targetId: "tgt_http_1",
                    },
                  ],
                  workspaceId: wsId,
                },
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(postRes.status).toBe(200);
        const postRaw = yield* Effect.promise(() => postRes.json());
        const postReceipt = Schema.decodeUnknownSync(CommandReceiptSchema)(postRaw);

        const viewRes = yield* Effect.promise(() =>
          handler(
            new Request(
              `https://api.peal.example/v1/WorkspacePosts/${wsId}?stream=${encodeURIComponent(postReceipt.stream)}&version=${String(postReceipt.version)}`,
              {
                headers: { authorization: "Bearer owner_token" },
              },
            ),
          ),
        );
        expect(viewRes.status).toBe(200);
        expect(viewRes.headers.get("cache-control")).toBe("private, no-store");
        const viewRaw = yield* Effect.promise(() => viewRes.json());
        const postsView = Schema.decodeUnknownSync(WorkspacePostsViewSchema)(viewRaw);
        expect(postsView.posts["post_http_1"]?.status).toBe("draft");
      }).pipe(Effect.scoped),
  );

  it.live(
    "serves Streamable HTTP MCP via @alchemy.run/domain/Ai with human-only ad approvals structurally omitted",
    () =>
      Effect.gen(function* () {
        const { dispose, handler } = HttpRouter.toWebHandler(makeServerLayer(), {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        let sessionId: string | undefined;

        const sendMcp = (bodyJson: string, extraHeaders?: Readonly<Record<string, string>>) =>
          Effect.gen(function* () {
            const response = yield* Effect.promise(() =>
              handler(
                new Request("https://api.peal.example/api/mcp", {
                  body: bodyJson,
                  headers: {
                    accept: "application/json, text/event-stream",
                    "content-type": "application/json",
                    "mcp-protocol-version": "2025-11-25",
                    ...(sessionId !== undefined ? { "mcp-session-id": sessionId } : {}),
                    ...extraHeaders,
                  },
                  method: "POST",
                }),
              ),
            );
            sessionId ??= response.headers.get("mcp-session-id") ?? undefined;

            return yield* Effect.promise(() => response.text());
          });

        // RFC 9728: Unauthenticated MCP calls MUST return HTTP 401 with WWW-Authenticate resource_metadata
        const unauthMcpRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({ id: 0, jsonrpc: "2.0", method: "tools/list", params: {} }),
              headers: {
                accept: "application/json, text/event-stream",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
              },
              method: "POST",
            }),
          ),
        );
        expect(unauthMcpRes.status).toBe(401);
        const challenge = unauthMcpRes.headers.get("www-authenticate") ?? "";
        expect(challenge).toContain(
          'resource_metadata="https://api.peal.example/.well-known/oauth-protected-resource/api/mcp"',
        );

        // The advertised metadata URL resolves and names exactly the resource that was challenged.
        const advertisedMetadataUrl = /resource_metadata="(?<url>[^"]+)"/u.exec(challenge)
          ?.groups?.["url"];
        expect(advertisedMetadataUrl).toBeDefined();
        const advertisedRes = yield* Effect.promise(() =>
          handler(new Request(advertisedMetadataUrl ?? "")),
        );
        expect(advertisedRes.status).toBe(200);
        const advertisedRaw = yield* Effect.promise(() => advertisedRes.json());
        const advertisedJson = Schema.decodeUnknownSync(OAuthMetaSchema)(advertisedRaw);
        expect(advertisedJson.resource).toBe("https://api.peal.example/api/mcp");

        const authHeader = { authorization: "Bearer agent_token" };

        yield* sendMcp(
          JSON.stringify({
            id: 1,
            jsonrpc: "2.0",
            method: "initialize",
            params: {
              capabilities: {},
              clientInfo: { name: "peal-test", version: "0.1.0" },
              protocolVersion: "2025-11-25",
            },
          }),
          authHeader,
        );
        yield* sendMcp(
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          authHeader,
        );

        const listedRaw = yield* sendMcp(
          JSON.stringify({ id: 2, jsonrpc: "2.0", method: "tools/list", params: {} }),
          authHeader,
        );
        const listed = Schema.decodeSync(McpListToolsResponseSchema)(listedRaw);
        const names = listed.result.tools.map((tool) => tool.name);

        expect(names.length).toBe(pealMcpExpose.length);
        expect(names).toContain("Peal_CreatePost_send");
        expect(names).toContain("Peal_ProposeAdChange_send");
        expect(names).toContain("Peal_WorkspacePosts_get");
        expect(names).toContain("Peal_WorkspaceAds_get");

        expect(names).not.toContain("Peal_ApproveAdChange_send");
        expect(names).not.toContain("Peal_RejectAdChange_send");
        expect(names).not.toContain("Peal_ResolveAdChangeOutcome_send");
        expect(names).not.toContain("Peal_RollbackAdChange_send");
        expect(names).not.toContain("Peal_ConfigureAdAccountWrites_send");
        expect(names).not.toContain("Peal_EraseWorkspace_send");
        expect(names).not.toContain("Peal_CancelSubscription_send");

        const createdRaw = yield* sendMcp(
          JSON.stringify({
            id: 3,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                input: {
                  idempotencyKey: "mcp_post_1",
                  parts: [{ mediaIds: [], text: "Drafted by Claude over @alchemy.run/domain/Ai!" }],
                  postId: "post_mcp_1",
                  targets: [
                    {
                      platform: "bluesky",
                      socialAccountId: "soc_bsky_1",
                      targetId: "tgt_mcp_1",
                    },
                  ],
                  workspaceId: wsId,
                },
              },
              name: "Peal_CreatePost_send",
            },
          }),
          authHeader,
        );
        const created = Schema.decodeSync(McpCallToolResponseSchema)(createdRaw);
        expect(created.result.isError).toBe(false);

        const readBackRaw = yield* sendMcp(
          JSON.stringify({
            id: 4,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: { key: wsId },
              name: "Peal_WorkspacePosts_get",
            },
          }),
          authHeader,
        );
        const readBack = Schema.decodeSync(McpCallToolResponseSchema)(readBackRaw);
        expect(readBack.result.isError).toBe(false);
        expect(JSON.stringify(readBack.result.structuredContent)).toContain("post_mcp_1");

        // Unauthenticated tool call must also be rejected at the HTTP transport layer with 401
        const anonRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 5,
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  arguments: { key: wsId },
                  name: "Peal_WorkspacePosts_get",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
                ...(sessionId !== undefined ? { "mcp-session-id": sessionId } : {}),
              },
              method: "POST",
            }),
          ),
        );
        expect(anonRes.status).toBe(401);
      }).pipe(Effect.scoped),
  );
});
