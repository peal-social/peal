import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { maxValidationDiagnostics } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { maxMediaPerPost, maxPostParts, maxPostTargets } from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { withoutS3 } from "./media-harness.ts";

const scope = Scope.makeUnsafe();
let handler: (request: Request) => Promise<Response>;
let loggedEndpoints: Effect.Effect<ReadonlyArray<string>, unknown>;
const relayedForwardedFor: Array<string | undefined> = [];

/** A route that reads its whole body and sets no limit of its own. */
const EchoLengthRoute = HttpRouter.use((router) =>
  router.add("POST", "/test/echo-length", (request) =>
    Effect.map(request.text, (text) => HttpServerResponse.jsonUnsafe({ length: text.length })),
  ),
);

/** What each path of the synthetic PostHog host answers. */
const upstream = new Map([
  ["/array/phc_other/config.js", { body: "alert(1)", type: "application/javascript" }],
  ["/array/phc_test_key/config", { body: "{}", type: "application/json" }],
  ["/external_surveys/other", { body: "<script>alert(1)</script>", type: "text/html" }],
  ["/s/", { body: '{"status":1}', type: "application/json; charset=utf-8" }],
  ["/shared/image.svg", { body: "<svg/>", type: "image/svg+xml" }],
  ["/static/lazy-recorder.js", { body: "recorder()", type: "text/javascript" }],
]);

beforeAll(async () => {
  const wsId = WorkspaceId.make("ws_limits");
  const userId = UserId.make("usr_limits");
  const fakeHttp = PublicHttpFake((request) => {
    relayedForwardedFor.push(request.headers["x-forwarded-for"]);
    const reply = upstream.get(new URL(request.url).pathname);

    return reply === undefined
      ? { body: "{}", status: 404 }
      : { body: reply.body, headers: { "content-type": reply.type }, status: 200 };
  });
  const baseInfra = Layer.mergeAll(
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      posthogPublicKey: Option.some("phc_test_key"),
      trustProxyHeader: "cf-connecting-ip",
      ...withoutS3,
    }),
    fakeHttp,
    OperationalStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra)),
  );
  const infra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));
  const appLayer = makePealRuntimeInMemory().layer.pipe(
    Layer.provideMerge(externals),
    Layer.provideMerge(infra),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* Layer.build(appLayer);
      const context = Layer.succeedContext(services);
      const auth = yield* Effect.provide(AuthService, context);
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_limits"),
        revoked: false,
        role: "editor",
        scopes: ["workspace:read"],
        secret: "peal_sk_limits",
        userId,
        workspaceId: wsId,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_uploads"),
        revoked: false,
        role: "editor",
        scopes: ["workspace:write"],
        secret: "peal_sk_uploads",
        userId,
        workspaceId: wsId,
      });
      const store = yield* Effect.provide(OperationalStore, context);
      loggedEndpoints = store
        .listDeveloperLogs(wsId)
        .pipe(Effect.map((logs) => logs.map((log) => log.endpoint ?? "")));
      const web = HttpRouter.toWebHandler(
        Layer.mergeAll(PealFullServerRoutes, EchoLengthRoute).pipe(Layer.provide(context)),
        { disableLogger: true },
      );
      yield* Scope.addFinalizer(
        scope,
        Effect.promise(() => web.dispose()),
      );
      handler = (request) => web.handler(request);
    }).pipe(Scope.provide(scope)),
  );
});

afterAll(() => Effect.runPromise(Scope.close(scope, Effect.runSync(Effect.exit(Effect.void)))));

const send = (
  path: string,
  {
    body,
    headers = {},
    method,
  }: {
    readonly body?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly method: string;
  },
): Promise<Response> =>
  handler(
    new Request(`https://api.peal.example${path}`, {
      ...(body !== undefined ? { body } : {}),
      headers: {
        authorization: "Bearer peal_sk_limits",
        "content-type": "application/json",
        ...headers,
      },
      method,
    }),
  );

const ValidationSchema = Schema.Struct({
  data: Schema.Struct({
    issues: Schema.Array(Schema.Struct({ code: Schema.String })),
    valid: Schema.Boolean,
  }),
});

describe("post validation of the largest posts", () => {
  it("returns a bounded report, and lets other work run meanwhile", async () => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 1);
    const media = { byteSize: 1, contentType: "application/pdf" };
    const response = await send("/v1/posts/validate", {
      body: JSON.stringify({
        parts: Array.from({ length: maxPostParts }, () => ({
          media: Array.from({ length: maxMediaPerPost }, () => media),
          text: "é".repeat(20_000),
        })),
        targets: Array.from({ length: maxPostTargets }, (_, index) => ({
          platform: "threads",
          targetId: `tgt_${String(index)}`,
        })),
      }),
      method: "POST",
    });
    clearInterval(timer);

    expect(response.status).toBe(200);
    const report = Schema.decodeUnknownSync(ValidationSchema)(await response.json());
    expect(report.data.valid).toBe(false);
    expect(report.data.issues).toHaveLength(maxValidationDiagnostics);
    expect(ticks).toBeGreaterThan(5);
  });

  it("reports every account when a few share the same rules", async () => {
    const response = await send("/v1/posts/validate", {
      body: JSON.stringify({
        parts: [{ text: "Synthetic post" }],
        targets: [
          { platform: "instagram", targetId: "ig_1" },
          { platform: "instagram", targetId: "ig_2" },
          { platform: "linkedin", targetId: "li_1" },
        ],
      }),
      method: "POST",
    });

    expect(await response.json()).toMatchObject({
      data: {
        issues: [
          { code: "media_required", partIndex: 0, platform: "instagram", targetId: "ig_1" },
          { code: "media_required", partIndex: 0, platform: "instagram", targetId: "ig_2" },
        ],
        valid: false,
      },
    });
  });

  it("reports the same copy on several X accounts once for each account after the first", async () => {
    const response = await send("/v1/posts/validate", {
      body: JSON.stringify({
        parts: [{ text: "Synthetic post" }],
        targets: [
          { platform: "x", targetId: "x_1" },
          { platform: "linkedin", targetId: "li_1" },
          { platform: "x", targetId: "x_2" },
          { platform: "x", targetId: "x_3" },
        ],
      }),
      method: "POST",
    });

    const { data } = Schema.decodeUnknownSync(
      Schema.Struct({
        data: Schema.Struct({
          issues: Schema.Array(Schema.Struct({ code: Schema.String, targetId: Schema.String })),
        }),
      }),
    )(await response.json());
    expect(
      data.issues
        .filter((issue) => issue.code === "X_CROSS_ACCOUNT_DUPLICATE")
        .map((issue) => issue.targetId),
    ).toEqual(["x_2", "x_3"]);
  });

  it("refuses more parts than a post can have", async () => {
    const response = await send("/v1/posts/validate", {
      body: JSON.stringify({
        parts: Array.from({ length: maxPostParts + 1 }, () => ({ text: "" })),
        targets: [{ platform: "x", targetId: "x_1" }],
      }),
      method: "POST",
    });

    expect(response.status).toBe(400);
  });
});

describe("REST body limit", () => {
  const oversized = JSON.stringify({ displayName: "a".repeat(2 * 1024 * 1024) });

  it.each([
    ["POST", "/v1/profiles"],
    ["PUT", "/v1/profiles/by-external/ext_1"],
    ["PATCH", "/v1/ads/accounts/ad_1"],
    ["DELETE", "/v1/media/uploads/med_1"],
  ])("refuses an oversized %s body", async (method, path) => {
    expect((await send(path, { body: oversized, method })).status).toBe(413);
  });

  it("still reads the body of a PUT and of a DELETE without one", async () => {
    // Both reach their own scope check, so the limit let them through.
    expect(
      (
        await send("/v1/profiles/by-external/ext_1", {
          body: '{"displayName":"Synthetic"}',
          method: "PUT",
        })
      ).status,
    ).toBe(403);
    expect((await send("/v1/media/uploads/med_1", { method: "DELETE" })).status).toBe(403);
  });
});

describe("other spellings of a path", () => {
  const oversized = JSON.stringify({ text: "a".repeat(2 * 1024 * 1024) });
  const validPost = JSON.stringify({
    parts: [{ text: "Synthetic post" }],
    targets: [{ platform: "linkedin", targetId: "li_1" }],
  });
  const mcpInitialize = JSON.stringify({
    id: 1,
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      capabilities: {},
      clientInfo: { name: "synthetic", version: "1.0.0" },
      protocolVersion: "2025-11-25",
    },
  });

  it.each([
    "//v1/posts/validate",
    "/v1//posts/validate",
    "/%761/posts/validate",
    "/V1/posts/validate",
    "/v1/posts/validate/;a=b",
  ])("serves %s with the REST body limit and log", async (path) => {
    expect((await send(path, { body: validPost, method: "POST" })).status).toBe(200);
    expect((await send(path, { body: oversized, method: "POST" })).status).toBe(413);
    expect(await Effect.runPromise(loggedEndpoints)).toContain(
      path.replace("//", "/").replace(/;.*$/u, ""),
    );
  });

  it.each([
    ["PUT", "//v1/profiles/by-external/ext_1"],
    ["PATCH", "/%761/ads/accounts/ad_1"],
    ["DELETE", "/V1/media/uploads/med_1"],
    ["POST", "/rpc"],
    ["POST", "//rpc"],
    ["POST", "/%72pc"],
    ["POST", "/RPC;a"],
    ["POST", "//api/mcp"],
    ["POST", "/api/%6dcp"],
    ["POST", "/API/mcp/"],
  ])("refuses an oversized %s %s body", async (method, path) => {
    expect((await send(path, { body: oversized, method })).status).toBe(413);
  });

  it("keeps the RPC limit when the request claims to be a WebSocket upgrade", async () => {
    expect(
      (await send("/rpc", { body: oversized, headers: { upgrade: "websocket" }, method: "POST" }))
        .status,
    ).toBe(413);
  });

  it.each(["/api/mcp", "//api/mcp", "/api//mcp", "/api/%6dcp", "/API/MCP", "/api/mcp;a"])(
    "asks for sign-in on %s",
    async (path) => {
      const accept = { accept: "application/json, text/event-stream" };
      const anonymous = await send(path, {
        body: mcpInitialize,
        headers: { ...accept, authorization: "" },
        method: "POST",
      });
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata=");

      expect(
        (await send(path, { body: mcpInitialize, headers: accept, method: "POST" })).status,
      ).toBe(200);
    },
  );
});

describe("body limit of routes without their own", () => {
  it("applies the server's default", async () => {
    expect(
      (await send("/test/echo-length", { body: "a".repeat(1024), method: "POST" })).status,
    ).toBe(200);
    expect(
      (await send("/test/echo-length", { body: "a".repeat(2 * 1024 * 1024 + 1), method: "POST" }))
        .status,
    ).toBe(413);
  });

  it("does not lower the limit of media uploads", async () => {
    const byteSize = 3 * 1024 * 1024;
    const authorization = "Bearer peal_sk_uploads";
    const presigned = await send("/api/media/presign", {
      body: JSON.stringify({
        byteSize,
        filename: "large.png",
        mimeType: "image/png",
        workspaceId: "ws_limits",
      }),
      headers: { authorization },
      method: "POST",
    });
    const { mediaAssetId } = Schema.decodeUnknownSync(
      Schema.Struct({ mediaAssetId: Schema.String }),
    )(await presigned.json());
    const response = await send(`/api/media/local/ws_limits/${mediaAssetId}`, {
      body: "a".repeat(byteSize),
      headers: { authorization, "content-type": "image/png" },
      method: "PUT",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ byteSize });
  });
});

describe("PostHog relay", () => {
  it.each([
    ["/external_surveys/other", "application/octet-stream"],
    ["/shared/image.svg", "application/octet-stream"],
    ["/array/phc_other/config.js", "application/octet-stream"],
    ["/static/lazy-recorder.js", "text/javascript"],
    ["/array/phc_test_key/config", "application/json"],
  ])("serves %s as %s that no page can run as its own document", async (path, contentType) => {
    const response = await send(`/pulse/site/e${path}`, { method: "GET" });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(contentType);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(await response.text()).toBe(upstream.get(path)?.body ?? "");
  });

  it("keeps recording uploads working", async () => {
    const response = await send("/pulse/site/e/s/", { body: "{}", method: "POST" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 1 });
  });

  it("tells PostHog the address the trusted proxy names, and no other one", async () => {
    relayedForwardedFor.length = 0;
    const cfResponse = await send("/pulse/site/e/s/", {
      body: "{}",
      headers: {
        "cf-connecting-ip": "198.51.100.7",
        "x-forwarded-for": "192.0.2.1, 203.0.113.9",
      },
      method: "POST",
    });
    expect(cfResponse.status).toBe(200);
    expect(relayedForwardedFor.at(-1)).toBe("198.51.100.7");

    relayedForwardedFor.length = 0;
    const proxyResponse = await send("/pulse/site/e/s/", {
      body: "{}",
      headers: {
        "x-forwarded-for": "192.0.2.1, 203.0.113.9",
      },
      method: "POST",
    });
    expect(proxyResponse.status).toBe(200);
    expect(relayedForwardedFor.at(-1)).toBe("127.0.0.1");
  });
});
