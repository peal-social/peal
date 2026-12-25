import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Zlib from "node:zlib";
import { BunFileSystem } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { buildPealOpenApiDocument, CreateWorkspace, PealApi } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  acceptedCoding,
  compressAnswer,
  DYNAMIC_CODINGS,
  ifNoneMatchMatches,
  STATIC_CODINGS,
} from "../src/http/AnswerCompression.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { StaticAppSpaRoutes } from "../src/http/StaticAppSpaRoutes.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { inAWeek, startMemoryServer } from "./support/memory-server.ts";

const API = "https://api.peal.example";
const APP = "https://app.peal.example";
const WS = "ws_compress";
const OWNER = "usr_compress_owner";

const decompressBody = (encoding: string | null, raw: Uint8Array): Uint8Array => {
  if (encoding === "zstd") {
    return new Uint8Array(Zlib.zstdDecompressSync(raw));
  }
  if (encoding === "br") {
    return new Uint8Array(Zlib.brotliDecompressSync(raw));
  }
  if (encoding === "gzip") {
    return new Uint8Array(Zlib.gunzipSync(raw));
  }

  return raw;
};

const readWireBytes = (response: Response) =>
  Effect.promise(async () => new Uint8Array(await response.arrayBuffer()));

const varyIncludesAcceptEncoding = (response: Response): boolean =>
  (response.headers.get("vary") ?? "")
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .includes("accept-encoding");

const syntheticPostText = (index: number, repeatCount = 1): string =>
  Array.from(
    { length: repeatCount },
    (_, chunk) =>
      `Synthetic release note #${String(index)}-${String(chunk)}: scheduling multi-network campaign copy with varied topics, quarterly milestones, regional notes, and editorial review context across channels.`,
  ).join(" ");

const startServerWithPosts = (
  postCount: number,
  options?: Parameters<typeof startMemoryServer>[0] & { readonly repeatText?: number },
) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer(options);
    yield* server.signIn("person", OWNER);
    yield* server.signIn("owner", OWNER, { id: WS, role: "owner" });
    yield* server.createWorkspace("person", { id: WS, name: "compress-lab", ownerId: OWNER });

    let lastReceiptText = "";
    const repeatText = options?.repeatText ?? 1;
    for (let index = 0; index < postCount; index += 1) {
      const created = yield* server.send("owner", "CreatePost", {
        idempotencyKey: `compress_post_${String(index)}`,
        parts: [{ mediaIds: [], text: syntheticPostText(index, repeatText) }],
        postId: `post_cmp_${String(index)}`,
        targets: [
          {
            platform: "linkedin",
            socialAccountId: "soc_cmp_1",
            targetId: `tgt_cmp_${String(index)}`,
          },
        ],
        workspaceId: WS,
      });
      expect(created.status).toBe(200);
      lastReceiptText = created.text;
    }

    if (postCount > 0) {
      const receipt = Schema.decodeSync(
        Schema.fromJsonString(Schema.Struct({ stream: Schema.String, version: Schema.Finite })),
      )(lastReceiptText);
      const caughtUp = yield* Effect.promise(() =>
        server.handler(
          new Request(
            `${API}/v1/WorkspacePosts/${WS}?stream=${encodeURIComponent(receipt.stream)}&version=${String(receipt.version)}`,
            { headers: { authorization: "Bearer owner" } },
          ),
        ),
      );
      expect(caughtUp.status).toBe(200);
      yield* readWireBytes(caughtUp);
    }

    return server;
  });

const startFullEnterpriseServer = Effect.gen(function* () {
  const configLayer = ServerConfigTest({
    apiUrl: API,
    appUrl: APP,
    strictDomainSync: true,
  });
  const baseInfra = Layer.mergeAll(
    configLayer,
    PublicHttpFake(() => Effect.die("unexpected outbound HTTP")),
  );
  const coreServices = Layer.mergeAll(
    baseInfra,
    MediaStorageMemory,
    MailerMemory,
    PostHogServiceMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(baseInfra)),
    AdAdapterRegistryLive.pipe(Layer.provide(baseInfra)),
    OperationalStoreMemory,
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(coreServices)),
    TokenVaultLive.pipe(Layer.provide(coreServices)),
  );
  const fullInfra = Layer.mergeAll(
    coreServices,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(coreServices, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(fullInfra));
  const runtime = makePealRuntimeInMemory();
  const fullLayer = Layer.mergeAll(
    fullInfra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );
  const context = yield* Layer.build(fullLayer);

  const auth = yield* AuthService.pipe(Effect.provide(context));
  const store = yield* OperationalStore.pipe(Effect.provide(context));
  const peal = yield* PealApi.Client.pipe(Effect.provide(context));

  yield* auth
    .registerSession({
      email: "owner@compress.example",
      secondFactor: true,
      token: "ent_person",
      userId: UserId.make(OWNER),
    })
    .pipe(Effect.provide(context));
  yield* auth
    .registerSession({
      email: "owner@compress.example",
      role: "owner",
      secondFactor: true,
      token: "ent_owner",
      userId: UserId.make(OWNER),
      workspaceId: WorkspaceId.make(WS),
    })
    .pipe(Effect.provide(context));
  yield* store
    .upsertMembership({
      email: "owner@compress.example",
      mfaEnabled: true,
      name: "Owner",
      role: "owner",
      userId: OWNER,
      workspaceId: WS,
    })
    .pipe(Effect.provide(context));
  yield* peal
    .CreateWorkspace(
      new CreateWorkspace({
        name: "Enterprise Compress",
        ownerId: UserId.make(OWNER),
        slug: "enterprise-compress",
        timeZone: TimeZone.make("UTC"),
        workspaceId: WorkspaceId.make(WS),
      }),
      { headers: Headers.fromInput({ authorization: "Bearer ent_person" }) },
    )
    .pipe(Effect.provide(context));

  const { dispose, handler } = HttpRouter.toWebHandler(
    PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));

  return { handler };
});

describe("Accept-Encoding negotiation and ETag matching", () => {
  it("negotiates zstd and gzip for dynamic codings, never br, and respects q-values", () => {
    expect(acceptedCoding(undefined, DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("", DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("gzip, deflate, br, zstd", DYNAMIC_CODINGS)).toBe("zstd");
    expect(acceptedCoding("gzip, deflate, br", DYNAMIC_CODINGS)).toBe("gzip");
    expect(acceptedCoding("br", DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("zstd;q=0, gzip", DYNAMIC_CODINGS)).toBe("gzip");
    expect(acceptedCoding("zstd;q=0, gzip;q=0", DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("zstd;q=0.5, gzip;q=1.0", DYNAMIC_CODINGS)).toBe("gzip");
    expect(acceptedCoding("*", DYNAMIC_CODINGS)).toBe("gzip");
    expect(acceptedCoding("*;q=0", DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("gzip;q=0, *", DYNAMIC_CODINGS)).toBeNull();
    expect(acceptedCoding("GZIP ; q=0.8 , ZSTD ; q=0.9", DYNAMIC_CODINGS)).toBe("zstd");
    expect(acceptedCoding("gzip;q=1.5", DYNAMIC_CODINGS)).toBeNull();
  });

  it("negotiates zstd, br, and gzip for cached static assets", () => {
    expect(acceptedCoding("gzip, deflate, br, zstd", STATIC_CODINGS)).toBe("zstd");
    expect(acceptedCoding("gzip, deflate, br", STATIC_CODINGS)).toBe("br");
    expect(acceptedCoding("br;q=0.2, gzip;q=0.9", STATIC_CODINGS)).toBe("gzip");
  });

  it("matches If-None-Match weak and strong ETags per RFC 9110", () => {
    expect(ifNoneMatchMatches('"abc-zstd"', '"abc-zstd"')).toBe(true);
    expect(ifNoneMatchMatches('W/"abc-zstd"', '"abc-zstd"')).toBe(true);
    // RFC 9110 §8.8.3: lowercase `w/` is not a valid weak indicator.
    expect(ifNoneMatchMatches('w/"abc-zstd"', '"abc-zstd"')).toBe(false);
    expect(ifNoneMatchMatches('"other", "abc-zstd"', '"abc-zstd"')).toBe(true);
    expect(ifNoneMatchMatches("*", '"abc-zstd"')).toBe(true);
    expect(ifNoneMatchMatches('"abc"', '"abc-zstd"')).toBe(false);
    expect(ifNoneMatchMatches(undefined, '"abc-zstd"')).toBe(false);
  });
});

describe("compressAnswer guardrails", () => {
  const bigJson = JSON.stringify({
    items: Array.from({ length: 40 }, (_, index) => ({
      id: `item_${String(index)}`,
      text: syntheticPostText(index),
    })),
  });

  it.live(
    "skips no-transform, event-stream, already encoded, ETag, small, binary, and non-200 answers",
    () =>
      Effect.gen(function* () {
        const noTransform = yield* compressAnswer(
          HttpServerResponse.text(bigJson, { contentType: "application/json" }).pipe(
            HttpServerResponse.setHeader("cache-control", "private, no-transform, no-store"),
          ),
          "zstd, gzip",
        );
        expect(noTransform.headers["content-encoding"]).toBeUndefined();
        expect(noTransform.headers["vary"]).toBeUndefined();

        const sse = yield* compressAnswer(
          HttpServerResponse.text(`data: ${bigJson}\n\n`, { contentType: "text/event-stream" }),
          "zstd, gzip",
        );
        expect(sse.headers["content-encoding"]).toBeUndefined();
        expect(sse.headers["vary"]).toBeUndefined();

        const preEncoded = yield* compressAnswer(
          HttpServerResponse.text(bigJson, { contentType: "application/json" }).pipe(
            HttpServerResponse.setHeader("content-encoding", "gzip"),
          ),
          "zstd, gzip",
        );
        expect(preEncoded.headers["content-encoding"]).toBe("gzip");

        const withEtag = yield* compressAnswer(
          HttpServerResponse.text(bigJson, { contentType: "application/json" }).pipe(
            HttpServerResponse.setHeader("etag", '"strong-1"'),
          ),
          "zstd, gzip",
        );
        expect(withEtag.headers["content-encoding"]).toBeUndefined();

        const small = yield* compressAnswer(
          HttpServerResponse.text('{"ok":true}', { contentType: "application/json" }),
          "zstd, gzip",
        );
        expect(small.headers["content-encoding"]).toBeUndefined();

        const noContent = yield* compressAnswer(HttpServerResponse.empty({ status: 204 }), "zstd");
        expect(noContent.headers["content-encoding"]).toBeUndefined();

        const notFound = yield* compressAnswer(
          HttpServerResponse.text(bigJson, { contentType: "application/json", status: 404 }),
          "zstd, gzip",
        );
        expect(notFound.headers["content-encoding"]).toBeUndefined();

        const png = yield* compressAnswer(
          HttpServerResponse.uint8Array(new Uint8Array(4096), { contentType: "image/png" }),
          "zstd, gzip",
        );
        expect(png.headers["content-encoding"]).toBeUndefined();

        const alreadyVary = yield* compressAnswer(
          HttpServerResponse.text(bigJson, { contentType: "application/json" }).pipe(
            HttpServerResponse.setHeader("vary", "Origin, Accept-Encoding"),
          ),
          "gzip",
        );
        expect(alreadyVary.headers["content-encoding"]).toBe("gzip");
        expect(alreadyVary.headers["vary"]).toBe("Origin, Accept-Encoding");
      }),
  );
});

describe("/rpc and /v1 HTTP response compression", () => {
  it.live(
    "compresses /rpc application/x-ndjson with zstd and gzip to byte-identical payloads",
    () =>
      Effect.gen(function* () {
        const server = yield* startServerWithPosts(25);
        const rpcBody = `${JSON.stringify({
          _tag: "Request",
          headers: [],
          id: "1",
          payload: { key: WS },
          tag: "WorkspacePosts.get",
        })}\n`;

        const fetchRpc = (acceptEncoding?: string) =>
          Effect.promise(() =>
            server.handler(
              new Request(`${API}/rpc`, {
                body: rpcBody,
                headers: {
                  authorization: "Bearer owner",
                  "content-type": "application/x-ndjson",
                  ...(acceptEncoding !== undefined ? { "accept-encoding": acceptEncoding } : {}),
                },
                method: "POST",
              }),
            ),
          );

        const rawRes = yield* fetchRpc();
        expect(rawRes.status).toBe(200);
        expect(rawRes.headers.get("content-type")).toContain("application/x-ndjson");
        expect(rawRes.headers.get("content-encoding")).toBeNull();
        expect(varyIncludesAcceptEncoding(rawRes)).toBe(true);
        const rawBytes = yield* readWireBytes(rawRes);
        expect(rawBytes.byteLength).toBeGreaterThan(4096);

        const qZeroRes = yield* fetchRpc("zstd;q=0, gzip;q=0");
        expect(qZeroRes.headers.get("content-encoding")).toBeNull();
        expect(varyIncludesAcceptEncoding(qZeroRes)).toBe(true);
        const qZeroBytes = yield* readWireBytes(qZeroRes);
        expect(qZeroBytes).toEqual(rawBytes);

        // Dynamic responses must never use brotli (avoids Bun CompressionStream quality-11 CPU trap).
        const brOnlyRes = yield* fetchRpc("br");
        expect(brOnlyRes.headers.get("content-encoding")).toBeNull();
        expect(varyIncludesAcceptEncoding(brOnlyRes)).toBe(true);
        const brOnlyBytes = yield* readWireBytes(brOnlyRes);
        expect(brOnlyBytes).toEqual(rawBytes);

        for (const coding of ["zstd", "gzip"] as const) {
          const res = yield* fetchRpc(coding === "zstd" ? "gzip, deflate, br, zstd" : "gzip");
          expect(res.status).toBe(200);
          expect(res.headers.get("content-encoding")).toBe(coding);
          expect(varyIncludesAcceptEncoding(res)).toBe(true);
          const wireBytes = yield* readWireBytes(res);
          expect(Number(res.headers.get("content-length"))).toBe(wireBytes.byteLength);
          expect(wireBytes.byteLength).toBeLessThan(rawBytes.byteLength / 2);
          expect(decompressBody(coding, wireBytes)).toEqual(rawBytes);
        }

        // Batched multi-view read compresses when every call is an allowed .get read.
        const batchBody = `${[
          "WorkspaceMembers.get",
          "WorkspacePosts.get",
          "WorkspaceConnections.get",
        ]
          .map((tag, index) =>
            JSON.stringify({
              _tag: "Request",
              headers: [],
              id: String(index + 1),
              payload: { key: WS },
              tag,
            }),
          )
          .join("\n")}\n`;
        const batchRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/rpc`, {
              body: batchBody,
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "content-type": "application/x-ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(batchRes.status).toBe(200);
        expect(batchRes.headers.get("content-encoding")).toBe("zstd");

        // BREACH defense-in-depth: WorkspaceWebhooks.get can hold credential-bearing URLs and must
        // NEVER be compressed (solo or inside a batch).
        const webhooksBatchBody = `${["WorkspacePosts.get", "WorkspaceWebhooks.get"]
          .map((tag, index) =>
            JSON.stringify({
              _tag: "Request",
              headers: [],
              id: String(index + 1),
              payload: { key: WS },
              tag,
            }),
          )
          .join("\n")}\n`;
        const webhooksBatchRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/rpc`, {
              body: webhooksBatchBody,
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "content-type": "application/x-ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(webhooksBatchRes.status).toBe(200);
        expect(webhooksBatchRes.headers.get("content-encoding")).toBeNull();

        // A batch mixing a read with a write command must NEVER be compressed.
        const mixedBody = `${[
          {
            _tag: "Request",
            headers: [],
            id: "1",
            payload: { key: WS },
            tag: "WorkspacePosts.get",
          },
          {
            _tag: "Request",
            headers: [],
            id: "2",
            payload: {
              input: {
                expiresAt: inAWeek(),
                postIds: ["post_cmp_0"],
                reviewBatchId: "rvb_no_compress",
                title: "Secret Link Batch",
                workspaceId: WS,
              },
            },
            tag: "CreateReviewBatch",
          },
        ]
          .map((item) => JSON.stringify(item))
          .join("\n")}\n`;
        const mixedRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/rpc`, {
              body: mixedBody,
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "content-type": "application/x-ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(mixedRes.status).toBe(200);
        expect(mixedRes.headers.get("content-encoding")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.live(
    "compresses /v1 JSON reads across direct and outbox sizes while excluding SSE, connect-sessions, and mutations",
    () =>
      Effect.gen(function* () {
        // 20 posts x ~4 KB each ensures > 64 KB (exercises RequestLimits outbox + saved-byte refund) quickly.
        const server = yield* startServerWithPosts(20, {
          limits: {
            caller: { bytes: 512 * 1024, calls: 16, liveReads: 10, open: 100 },
          },
          repeatText: 20,
        });

        const getPosts = (acceptEncoding?: string) =>
          Effect.promise(() =>
            server.handler(
              new Request(`${API}/v1/WorkspacePosts/${WS}`, {
                headers: {
                  authorization: "Bearer owner",
                  ...(acceptEncoding !== undefined ? { "accept-encoding": acceptEncoding } : {}),
                },
              }),
            ),
          );

        const rawRes = yield* getPosts();
        expect(rawRes.status).toBe(200);
        expect(rawRes.headers.get("content-encoding")).toBeNull();
        expect(varyIncludesAcceptEncoding(rawRes)).toBe(true);
        const rawBytes = yield* readWireBytes(rawRes);
        expect(rawBytes.byteLength).toBeGreaterThan(64 * 1024);

        for (const coding of ["zstd", "gzip"] as const) {
          const res = yield* getPosts(coding);
          expect(res.status).toBe(200);
          expect(res.headers.get("content-encoding")).toBe(coding);
          expect(varyIncludesAcceptEncoding(res)).toBe(true);
          const wireBytes = yield* readWireBytes(res);
          expect(Number(res.headers.get("content-length"))).toBe(wireBytes.byteLength);
          expect(wireBytes.byteLength).toBeLessThan(rawBytes.byteLength / 3);
          expect(decompressBody(coding, wireBytes)).toEqual(rawBytes);
        }

        // Repeated compressed reads must never leak caller byte allowance.
        for (let i = 0; i < 6; i += 1) {
          const repeated = yield* getPosts("zstd");
          expect(repeated.status).toBe(200);
          expect(repeated.headers.get("content-encoding")).toBe("zstd");
          yield* readWireBytes(repeated);
        }

        // HEAD requests must never be compressed.
        const headRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/WorkspacePosts/${WS}`, {
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
              },
              method: "HEAD",
            }),
          ),
        );
        expect(headRes.headers.get("content-encoding")).toBeNull();

        // SSE /watch stream must NEVER be compressed.
        const watchRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/WorkspacePosts/${WS}/watch`, {
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
              },
            }),
          ),
        );
        expect(watchRes.status).toBe(200);
        expect(watchRes.headers.get("content-type")).toContain("text/event-stream");
        expect(watchRes.headers.get("content-encoding")).toBeNull();
        yield* Effect.promise(() => watchRes.body?.cancel() ?? Promise.resolve());

        // /v1/connect-sessions/:id carries a capability connectUrl and must NEVER be compressed.
        const createProfileRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/profiles/by-external/ext_compress_1`, {
              body: JSON.stringify({ displayName: "Connect Session Profile", timeZone: "UTC" }),
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "content-type": "application/json",
                "x-peal-workspace-id": WS,
              },
              method: "PUT",
            }),
          ),
        );
        expect(createProfileRes.status).toBe(200);
        const createProfileJson = yield* Effect.promise(() => createProfileRes.json());
        const createdProfile = Schema.decodeUnknownSync(
          Schema.Struct({ data: Schema.Struct({ id: Schema.String }) }),
        )(createProfileJson);

        const createSessionRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/connect-sessions`, {
              body: JSON.stringify({
                platform: "linkedin",
                profileId: createdProfile.data.id,
                redirectUrl: `https://client.example/callback?context=${"a".repeat(1200)}`,
              }),
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "content-type": "application/json",
                "x-peal-workspace-id": WS,
              },
              method: "POST",
            }),
          ),
        );
        expect(createSessionRes.status).toBe(200);
        expect(createSessionRes.headers.get("content-encoding")).toBeNull();
        const createSessionJson = yield* Effect.promise(() => createSessionRes.json());
        const createdSession = Schema.decodeUnknownSync(
          Schema.Struct({ data: Schema.Struct({ id: Schema.String }) }),
        )(createSessionJson);

        const getSessionRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/connect-sessions/${createdSession.data.id}`, {
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
                "x-peal-workspace-id": WS,
              },
            }),
          ),
        );
        expect(getSessionRes.status).toBe(200);
        expect(getSessionRes.headers.get("content-encoding")).toBeNull();
        const sessionBytes = yield* readWireBytes(getSessionRes);
        expect(sessionBytes.byteLength).toBeGreaterThan(1024);

        // /v1/WorkspaceWebhooks/:id can hold credential-bearing endpoint URLs and must NEVER be compressed.
        for (let idx = 0; idx < 12; idx += 1) {
          const registered = yield* server.send("owner", "RegisterWebhookEndpoint", {
            endpointId: `whk_cmp_${String(idx)}`,
            events: ["post.published", "post.failed"],
            secret: `whsec_synthetic_compress_test_${String(idx)}`,
            url: `https://hooks.example.test/receiver/${String(idx)}?token=synthetic_${"k".repeat(80)}`,
            workspaceId: WS,
          });
          expect(registered.status).toBe(200);
        }
        const getWebhooksRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/v1/WorkspaceWebhooks/${WS}`, {
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer owner",
              },
            }),
          ),
        );
        expect(getWebhooksRes.status).toBe(200);
        expect(getWebhooksRes.headers.get("content-encoding")).toBeNull();
        const webhooksBytes = yield* readWireBytes(getWebhooksRes);
        expect(webhooksBytes.byteLength).toBeGreaterThan(1024);

        // GET /openapi.json returns cached compressed bytes and 304 on matching ETag.
        const openApiRes = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/openapi.json`, {
              headers: { "accept-encoding": "gzip, deflate, br, zstd" },
            }),
          ),
        );
        expect(openApiRes.status).toBe(200);
        expect(openApiRes.headers.get("content-encoding")).toBe("zstd");
        expect(varyIncludesAcceptEncoding(openApiRes)).toBe(true);
        const openApiEtag = openApiRes.headers.get("etag");
        expect(openApiEtag).toBeTruthy();
        const openApiWire = yield* readWireBytes(openApiRes);
        expect(JSON.parse(new TextDecoder().decode(decompressBody("zstd", openApiWire)))).toEqual(
          buildPealOpenApiDocument(),
        );

        const openApi304 = yield* Effect.promise(() =>
          server.handler(
            new Request(`${API}/openapi.json`, {
              headers: {
                "accept-encoding": "gzip, deflate, br, zstd",
                "if-none-match": openApiEtag ?? "",
              },
            }),
          ),
        );
        expect(openApi304.status).toBe(304);
        expect(openApi304.headers.get("etag")).toBe(openApiEtag);
        expect((yield* readWireBytes(openApi304)).byteLength).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.live(
    "never compresses /api/auth/*, /api/session, API key creation, or share-link secret endpoints",
    () =>
      Effect.gen(function* () {
        const { handler } = yield* startFullEnterpriseServer;

        // /api/auth/* must NEVER be compressed.
        const authRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API}/api/auth/ok`, {
              headers: { "accept-encoding": "zstd, gzip" },
            }),
          ),
        );
        expect(authRes.headers.get("content-encoding")).toBeNull();

        // /api/session must NEVER be compressed.
        const sessionRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API}/api/session`, {
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer ent_owner",
              },
            }),
          ),
        );
        expect(sessionRes.status).toBe(200);
        expect(sessionRes.headers.get("content-encoding")).toBeNull();

        // Secret-bearing API key creation must NEVER be compressed even with a large payload name.
        const apiKeyRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API}/api/enterprise/${WS}/api-keys`, {
              body: JSON.stringify({
                name: `Synthetic Key ${"alpha ".repeat(220)}`,
                scopes: ["workspace:read", "workspace:write"],
              }),
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer ent_owner",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(apiKeyRes.status).toBe(201);
        expect(apiKeyRes.headers.get("content-encoding")).toBeNull();
        const apiKeyBytes = yield* readWireBytes(apiKeyRes);
        expect(apiKeyBytes.byteLength).toBeGreaterThan(1024);

        // Connect link creation (returns raw capability token) must NEVER be compressed.
        const connectLinkRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API}/api/workspaces/${WS}/connect-links`, {
              body: JSON.stringify({
                allowedAdNetworks: [],
                allowedPlatforms: ["linkedin"],
                label: "Client Link",
              }),
              headers: {
                "accept-encoding": "zstd, gzip",
                authorization: "Bearer ent_owner",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(connectLinkRes.status).toBe(201);
        expect(connectLinkRes.headers.get("content-encoding")).toBeNull();

        // Health probe (small) is never compressed.
        const healthRes = yield* Effect.promise(() =>
          handler(
            new Request(`${API}/healthz`, {
              headers: { "accept-encoding": "zstd, gzip" },
            }),
          ),
        );
        expect(healthRes.status).toBe(200);
        expect(healthRes.headers.get("content-encoding")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.live(
    "compresses MCP read calls (tools/list and _get) while leaving MCP writes uncompressed",
    () =>
      Effect.gen(function* () {
        const server = yield* startServerWithPosts(25);
        const sendMcp = (
          payload: Schema.JsonObject,
          sessionId?: string,
          acceptEncoding = "zstd, gzip",
        ) =>
          Effect.promise(() =>
            server.handler(
              new Request(`${API}/api/mcp`, {
                body: JSON.stringify(payload),
                headers: {
                  accept: "application/json, text/event-stream",
                  "accept-encoding": acceptEncoding,
                  authorization: "Bearer owner",
                  "content-type": "application/json",
                  "mcp-protocol-version": "2025-11-25",
                  ...(sessionId !== undefined ? { "mcp-session-id": sessionId } : {}),
                },
                method: "POST",
              }),
            ),
          );

        const initRes = yield* sendMcp({
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "compress-test", version: "1.0.0" },
            protocolVersion: "2025-11-25",
          },
        });
        expect(initRes.status).toBe(200);
        expect(initRes.headers.get("content-encoding")).toBeNull();
        const sessionId = initRes.headers.get("mcp-session-id") ?? undefined;
        expect(sessionId).toBeTruthy();

        const listRes = yield* sendMcp(
          { id: 2, jsonrpc: "2.0", method: "tools/list", params: {} },
          sessionId,
        );
        expect(listRes.status).toBe(200);
        expect(listRes.headers.get("content-encoding")).toBe("zstd");
        expect(varyIncludesAcceptEncoding(listRes)).toBe(true);
        const listWire = yield* readWireBytes(listRes);
        const listJson = new TextDecoder().decode(decompressBody("zstd", listWire));
        expect(listJson).toContain("Peal_WorkspacePosts_get");

        const readRes = yield* sendMcp(
          {
            id: 3,
            jsonrpc: "2.0",
            method: "tools/call",
            params: { arguments: { key: WS }, name: "Peal_WorkspacePosts_get" },
          },
          sessionId,
        );
        expect(readRes.status).toBe(200);
        expect(readRes.headers.get("content-encoding")).toBe("zstd");
        const readWire = yield* readWireBytes(readRes);
        const readJson = new TextDecoder().decode(decompressBody("zstd", readWire));
        expect(readJson).toContain("post_cmp_0");

        // MCP write tool must NEVER be compressed.
        const writeRes = yield* sendMcp(
          {
            id: 4,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: {
                input: {
                  idempotencyKey: "mcp_write_no_cmp",
                  parts: [{ mediaIds: [], text: syntheticPostText(999).repeat(8) }],
                  postId: "post_mcp_no_cmp",
                  targets: [
                    {
                      platform: "linkedin",
                      socialAccountId: "soc_cmp_1",
                      targetId: "tgt_mcp_no_cmp",
                    },
                  ],
                  workspaceId: WS,
                },
              },
              name: "Peal_CreatePost_send",
            },
          },
          sessionId,
        );
        expect(writeRes.status).toBe(200);
        expect(writeRes.headers.get("content-encoding")).toBeNull();
      }).pipe(Effect.scoped),
  );
});

describe("StaticAppSpaRoutes cached compression and ETag/304", () => {
  it.live(
    "caches compressed SPA assets (zstd, br, gzip) and returns 304 Not Modified on matching ETag",
    () =>
      Effect.gen(function* () {
        const distDir = mkdtempSync(path.join(tmpdir(), "peal-static-compress-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            rmSync(distDir, { force: true, recursive: true });
          }),
        );

        mkdirSync(path.join(distDir, "assets"), { recursive: true });
        const indexHtml = `<!doctype html><html><head><title>Peal</title></head><body><div id="app"></div><!-- ${"pad ".repeat(400)} --></body></html>`;
        const appJs = `export const items = ${JSON.stringify(Array.from({ length: 120 }, (_, i) => syntheticPostText(i)))};\n`;
        const appCss = Array.from(
          { length: 80 },
          (_, i) => `.peal-rule-${String(i)} { display: flex; gap: 12px; color: #111827; }\n`,
        ).join("");
        const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${"<circle cx='32' cy='32' r='16'/>".repeat(80)}</svg>`;
        const logoPng = new Uint8Array(2048).fill(0x89);
        const robotsTxt = "User-agent: *\nDisallow:\n";

        writeFileSync(path.join(distDir, "index.html"), indexHtml);
        writeFileSync(path.join(distDir, "assets", "app.js"), appJs);
        writeFileSync(path.join(distDir, "assets", "app.css"), appCss);
        writeFileSync(path.join(distDir, "favicon.svg"), faviconSvg);
        writeFileSync(path.join(distDir, "assets", "logo.png"), logoPng);
        writeFileSync(path.join(distDir, "robots.txt"), robotsTxt);

        const { dispose, handler } = HttpRouter.toWebHandler(
          StaticAppSpaRoutes.pipe(
            Layer.provide([
              ServerConfigTest({
                apiUrl: API,
                appDistDir: Option.some(distDir),
                appUrl: APP,
              }),
              BunFileSystem.layer,
              Path.layer,
            ]),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        // JS bundle compresses with zstd, br, and gzip and caches distinct ETags.
        const etags = new Map<string, string>();
        for (const [acceptEncoding, expectedCoding] of [
          ["gzip, deflate, br, zstd", "zstd"],
          ["gzip, deflate, br", "br"],
          ["gzip", "gzip"],
        ] as const) {
          const res = yield* Effect.promise(() =>
            handler(
              new Request(`${APP}/assets/app.js`, {
                headers: { "accept-encoding": acceptEncoding },
              }),
            ),
          );
          expect(res.status).toBe(200);
          expect(res.headers.get("content-encoding")).toBe(expectedCoding);
          expect(varyIncludesAcceptEncoding(res)).toBe(true);
          expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
          const etag = res.headers.get("etag");
          expect(etag).toBeTruthy();
          etags.set(expectedCoding, etag ?? "");

          const wireBytes = yield* readWireBytes(res);
          expect(Number(res.headers.get("content-length"))).toBe(wireBytes.byteLength);
          expect(wireBytes.byteLength).toBeLessThan(appJs.length / 3);
          expect(new TextDecoder().decode(decompressBody(expectedCoding, wireBytes))).toBe(appJs);

          // Second request hits cache and returns identical ETag + bytes.
          const second = yield* Effect.promise(() =>
            handler(
              new Request(`${APP}/assets/app.js`, {
                headers: { "accept-encoding": acceptEncoding },
              }),
            ),
          );
          expect(second.status).toBe(200);
          expect(second.headers.get("etag")).toBe(etag);
          const secondBytes = yield* readWireBytes(second);
          expect(secondBytes).toEqual(wireBytes);

          // Matching If-None-Match returns 304 Not Modified with empty body.
          const notModified = yield* Effect.promise(() =>
            handler(
              new Request(`${APP}/assets/app.js`, {
                headers: {
                  "accept-encoding": acceptEncoding,
                  "if-none-match": etag ?? "",
                },
              }),
            ),
          );
          expect(notModified.status).toBe(304);
          expect(notModified.headers.get("etag")).toBe(etag);
          expect(varyIncludesAcceptEncoding(notModified)).toBe(true);
          expect((yield* readWireBytes(notModified)).byteLength).toBe(0);
        }

        expect(new Set(etags.values()).size).toBe(3);

        // Weak ETag match on CSS + SPA fallback HTML + SVG.
        const cssRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/app.css`, {
              headers: { "accept-encoding": "gzip" },
            }),
          ),
        );
        expect(cssRes.headers.get("content-encoding")).toBe("gzip");
        const cssEtag = cssRes.headers.get("etag") ?? "";
        const css304 = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/app.css`, {
              headers: {
                "accept-encoding": "gzip",
                "if-none-match": `W/${cssEtag}`,
              },
            }),
          ),
        );
        expect(css304.status).toBe(304);

        const svgRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/favicon.svg`, {
              headers: { "accept-encoding": "zstd" },
            }),
          ),
        );
        expect(svgRes.headers.get("content-encoding")).toBe("zstd");
        const svgBytes = yield* readWireBytes(svgRes);
        expect(new TextDecoder().decode(decompressBody("zstd", svgBytes))).toBe(faviconSvg);

        const spaRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/ws_demo/publish`, {
              headers: { "accept-encoding": "gzip" },
            }),
          ),
        );
        expect(spaRes.status).toBe(200);
        expect(spaRes.headers.get("content-encoding")).toBe("gzip");
        expect(spaRes.headers.get("cache-control")).toBe("no-cache");
        const spaBytes = yield* readWireBytes(spaRes);
        expect(new TextDecoder().decode(decompressBody("gzip", spaBytes))).toBe(indexHtml);

        // Binary (.png) and small (< 1024 B robots.txt) stay uncompressed, but still support ETag/304.
        const pngRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/logo.png`, {
              headers: { "accept-encoding": "zstd, gzip" },
            }),
          ),
        );
        expect(pngRes.status).toBe(200);
        expect(pngRes.headers.get("content-encoding")).toBeNull();
        expect(varyIncludesAcceptEncoding(pngRes)).toBe(false);
        const pngEtag = pngRes.headers.get("etag") ?? "";
        expect(pngEtag).toBeTruthy();
        expect(
          (yield* Effect.promise(() =>
            handler(
              new Request(`${APP}/assets/logo.png`, {
                headers: { "if-none-match": pngEtag },
              }),
            ),
          )).status,
        ).toBe(304);

        const robotsRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/robots.txt`, {
              headers: { "accept-encoding": "zstd, gzip" },
            }),
          ),
        );
        expect(robotsRes.status).toBe(200);
        expect(robotsRes.headers.get("content-encoding")).toBeNull();
        expect(robotsRes.headers.get("etag")).toBeTruthy();
      }).pipe(Effect.scoped),
  );

  it.live(
    "seeds prebuilt .br sidecars with <hash>-br ETag and 304 revalidation without recompressing",
    () =>
      Effect.gen(function* () {
        const distDir = mkdtempSync(path.join(tmpdir(), "peal-static-sidecar-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            rmSync(distDir, { force: true, recursive: true });
          }),
        );

        mkdirSync(path.join(distDir, "assets"), { recursive: true });
        const indexHtml = "<!doctype html><html><body>shell</body></html>";
        const appJs = `export const data = ${JSON.stringify(Array.from({ length: 120 }, (_, i) => syntheticPostText(i)))};\n`;
        // Prebuild with level 1 so wire bytes differ measurably from in-process level 9 if recompressed.
        const sidecarBr = new Uint8Array(
          Zlib.brotliCompressSync(Buffer.from(appJs, "utf8"), {
            params: { [Zlib.constants.BROTLI_PARAM_QUALITY]: 1 },
          }),
        );
        writeFileSync(path.join(distDir, "index.html"), indexHtml);
        writeFileSync(path.join(distDir, "assets", "bundle.js"), appJs);
        writeFileSync(path.join(distDir, "assets", "bundle.js.br"), sidecarBr);

        const { dispose, handler } = HttpRouter.toWebHandler(
          StaticAppSpaRoutes.pipe(
            Layer.provide([
              ServerConfigTest({
                apiUrl: API,
                appDistDir: Option.some(distDir),
                appUrl: APP,
              }),
              BunFileSystem.layer,
              Path.layer,
            ]),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        // Prebuilt .br sidecar is served verbatim with "<hash>-br" ETag when br is accepted.
        const brRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/bundle.js`, {
              headers: { "accept-encoding": "gzip, deflate, br, zstd" },
            }),
          ),
        );
        expect(brRes.status).toBe(200);
        expect(brRes.headers.get("content-encoding")).toBe("br");
        const brEtag = brRes.headers.get("etag") ?? "";
        expect(brEtag).toMatch(/^"[0-9a-f]{24}-br"$/u);
        const brWire = yield* readWireBytes(brRes);
        expect(brWire).toEqual(sidecarBr);

        const br304 = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/bundle.js`, {
              headers: {
                "accept-encoding": "gzip, deflate, br, zstd",
                "if-none-match": brEtag,
              },
            }),
          ),
        );
        expect(br304.status).toBe(304);
        expect(br304.headers.get("etag")).toBe(brEtag);

        // Clients without br still receive cached zstd/gzip on the same asset with distinct ETags.
        const gzipRes = yield* Effect.promise(() =>
          handler(
            new Request(`${APP}/assets/bundle.js`, {
              headers: { "accept-encoding": "gzip" },
            }),
          ),
        );
        expect(gzipRes.status).toBe(200);
        expect(gzipRes.headers.get("content-encoding")).toBe("gzip");
        expect(gzipRes.headers.get("etag")).toMatch(/^"[0-9a-f]{24}-gzip"$/u);
        const gzipWire = yield* readWireBytes(gzipRes);
        expect(new TextDecoder().decode(decompressBody("gzip", gzipWire))).toBe(appJs);
      }).pipe(Effect.scoped),
  );
});
