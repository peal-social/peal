import { describe, expect, it } from "@effect/vitest";
import { maxRpcCallsPerRequest, NotSignedIn } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { RequestAuthMemo, resolveOncePerTurn } from "../src/auth/AuthContext.ts";
import { AuthService, AuthServiceMemory } from "../src/auth/AuthService.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { networkOf } from "../src/http/RequestCallers.ts";
import type { RequestLimitValues } from "../src/http/RequestLimits.ts";
import { makeRequestLimiter, RequestLimits } from "../src/http/RequestLimits.ts";
import { MAX_MCP_INITIALIZE_BYTES } from "../src/mcp/McpSessions.ts";
import { inAWeek, startMemoryServer } from "./support/memory-server.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const API = "https://api.peal.example";
const ws = "ws_limits";
const other = "ws_other";
const KIB = 1024;
const MAX_BODY = 1024 * KIB;
const lots = { bytes: 1024 * KIB, calls: 16, liveReads: 30, open: 200 };

/** A server with two workspaces, each with its own owner and about 250 KB of posts. */
const startServer = (options?: Parameters<typeof startMemoryServer>[0]) =>
  Effect.gen(function* () {
    const server = yield* startMemoryServer(options);
    const createPost = (workspaceId: string, postId: string, text = "x") =>
      server.send(workspaceId, "CreatePost", {
        idempotencyKey: `${workspaceId}_${postId}`,
        parts: Array.from({ length: 5 }, () => ({ mediaIds: [], text: text.repeat(5000) })),
        postId: `${workspaceId}_${postId}`,
        targets: [
          {
            platform: "linkedin",
            socialAccountId: "soc_1",
            targetId: `tgt_${workspaceId}_${postId}`,
          },
        ],
        workspaceId,
      });
    for (const id of [ws, other]) {
      yield* server.signIn(`${id}_person`, `usr_${id}`);
      yield* server.signIn(id, `usr_${id}`, { id, role: "owner" });
      yield* server.createWorkspace(`${id}_person`, {
        id,
        name: id.replace("_", "-"),
        ownerId: `usr_${id}`,
      });
      for (let i = 0; i < 10; i += 1) {
        expect((yield* createPost(id, `post_${String(i)}`)).status).toBe(200);
      }
    }

    const send = (
      path: string,
      token: string,
      {
        headers,
        ...init
      }: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
    ) =>
      Effect.promise(() =>
        server.handler(
          new Request(`${API}${path}`, {
            ...init,
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
              ...headers,
            },
          }),
        ),
      );

    return {
      ...server,
      command: server.send,
      createPost,
      /** Asks for a workspace's posts, and leaves the answer unread. */
      list: (id: string) => send(`/v1/WorkspacePosts/${id}`, id),
      send,
      watch: (id: string) => send(`/v1/WorkspacePosts/${id}/watch`, id),
    };
  });

const textOf = (response: Response) => Effect.promise(() => response.text());
const expectLater = (sent: Effect.Effect<Response>, status: number) =>
  Effect.map(sent, (response) => {
    expect(response.status).toBe(status);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  });

describe("answers that wait to be read", () => {
  it.live("are limited for each caller, until some are read", () =>
    Effect.gen(function* () {
      const server = yield* startServer({ limits: { caller: { ...lots, bytes: 600 * KIB } } });
      const first = yield* server.list(ws);
      const second = yield* server.list(ws);
      expect([first.status, second.status]).toEqual([200, 200]);
      yield* expectLater(server.list(ws), 429);
      // Another caller still has all of their own room.
      expect((yield* server.list(other)).status).toBe(200);

      expect((yield* textOf(first)).length).toBeGreaterThan(200 * KIB);
      expect((yield* server.list(ws)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("are limited for all callers together", () =>
    Effect.gen(function* () {
      const server = yield* startServer({ limits: { everyone: { ...lots, bytes: 400 * KIB } } });
      expect((yield* server.list(ws)).status).toBe(200);
      yield* expectLater(server.list(other), 503);
    }).pipe(Effect.scoped),
  );

  it.live("count every call of an /rpc request, whose answer still arrives whole", () =>
    Effect.gen(function* () {
      const server = yield* startServer({ limits: { caller: { ...lots, bytes: 1000 * KIB } } });
      const get = (id: number) => ({
        _tag: "Request",
        headers: [],
        id: String(id),
        payload: { key: ws },
        tag: "WorkspacePosts.get",
      });
      const calls = (count: number) =>
        server.rpc(
          ws,
          Array.from({ length: count }, (_, i) => get(i)),
        );
      const three = yield* calls(3);
      expect(three.status).toBe(200);
      expect(three.text.match(/"_tag":"Exit"/gu)).toHaveLength(3);
      expect((yield* calls(5)).status).toBe(429);
    }).pipe(Effect.scoped),
  );

  it.live("are given up when nobody reads them", () =>
    Effect.gen(function* () {
      const server = yield* startServer({
        limits: {
          caller: { ...lots, bytes: 400 * KIB },
          readingGrace: Duration.millis(100),
          slowestReadBytesPerSecond: 1024 * KIB,
        },
      });
      const unread = yield* server.list(ws);
      expect(unread.status).toBe(200);
      expect((yield* server.list(ws)).status).toBe(429);
      yield* Effect.sleep("600 millis");
      const again = yield* server.list(ws);
      expect(again.status).toBe(200);
      expect((yield* textOf(again)).length).toBeGreaterThan(200 * KIB);
      const late = yield* Effect.promise(() =>
        unread.text().then(
          () => "all of it",
          () => "cut off",
        ),
      );
      expect(late).toBe("cut off");
    }).pipe(Effect.scoped),
  );
});

describe("the paths with limits", () => {
  it.live("are the same however they are written, and leave the health check alone", () =>
    Effect.gen(function* () {
      const server = yield* startMemoryServer({ limits: { caller: { ...lots, open: 0 } } });
      const statusOf = (path: string) =>
        Effect.promise(async () => (await server.handler(new Request(`${API}${path}`))).status);
      const limited = [
        "/api/auth/sso/saml2/sp/acs/peal_ws",
        "/api/mcp",
        "/api/public/connect/con_token",
        "/api/public/review/rev_token",
        "/api/public/review/rev_token/decisions",
        "/API/public//review/rev%5Ftoken",
        "/rpc",
        "/v1/WorkspacePosts/ws",
        "/v1/WorkspacePosts/ws/watch",
        "/%76%31/WorkspacePosts/ws",
      ];
      const statuses = yield* Effect.forEach(limited, statusOf, { concurrency: 1 });
      expect(statuses).toEqual(limited.map(() => 429));
      const health = yield* statusOf("/healthz");
      expect(health).toBe(200);
    }).pipe(Effect.scoped),
  );
});

describe("live reads", () => {
  it.live("are limited for each caller, until one is closed", () =>
    Effect.gen(function* () {
      const server = yield* startServer({ limits: { caller: { ...lots, liveReads: 2 } } });
      const first = yield* server.watch(ws);
      expect(first.status).toBe(200);
      expect((yield* server.watch(ws)).status).toBe(200);
      // However the address is written.
      yield* expectLater(server.send(`//v1/WorkspacePosts/${ws}/%77atch`, ws), 429);
      expect((yield* server.watch(other)).status).toBe(200);

      yield* Effect.promise(() => first.body?.cancel() ?? Promise.resolve());
      expect((yield* server.watch(ws)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("keep only the newest state for a reader that is behind", () =>
    Effect.gen(function* () {
      const server = yield* startServer();
      const { body } = yield* server.watch(ws);
      for (let i = 0; i < 12; i += 1) {
        expect((yield* server.createPost(ws, `late_${String(i)}`)).status).toBe(200);
        yield* Effect.sleep("20 millis");
      }

      const reader = body?.pipeThrough(new TextDecoderStream()).getReader();
      let received = "";
      yield* Effect.promise(async () => {
        while (!received.includes("late_11")) {
          const part = await reader?.read();
          if (part?.done !== false) {
            break;
          }
          received += part.value;
        }
        await reader?.cancel();
      }).pipe(Effect.timeout("5 seconds"));
      expect(received).toContain("late_11");
      // The state from when it opened, and the newest one.
      expect(received.match(/^data:/gmu)?.length).toBeLessThanOrEqual(3);
    }).pipe(Effect.scoped),
  );
});

describe("the turn of a request", () => {
  /** A limiter whose requests take one second by default, and what became of the ones it was sent. */
  const startLimiter = (limits: Partial<RequestLimitValues> = {}) =>
    Effect.gen(function* () {
      const limiter = yield* makeRequestLimiter;
      /** Sends one request, or one to `/rpc` that makes this many calls. */
      const sent = (
        caller: string,
        { calls = 1, takes = "1 second" }: { calls?: number; takes?: Duration.Input } = {},
      ) =>
        limiter
          .admit(
            { caller: { keys: [caller], signedIn: true }, path: calls === 1 ? "visitor" : "rpc" },
            limiter.run(MAX_BODY, Effect.as(Effect.sleep(takes), HttpServerResponse.text("done"))),
          )
          .pipe(
            Effect.map((response) => ({ status: response.status })),
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(
                calls === 1
                  ? new Request(API)
                  : new Request(API, { body: "{}\n".repeat(calls), method: "POST" }),
              ),
            ),
            Effect.forkScoped({ startImmediately: true }),
            // A body arrives in real time, whatever the test's clock says.
            Effect.tap(() => TestClock.withLive(Effect.sleep(calls === 1 ? 0 : "20 millis"))),
          );

      return { sent };
    }).pipe(Effect.updateService(RequestLimits, (defaults) => ({ ...defaults, ...limits })));

  it.effect("comes once an earlier one of the same caller is done", () =>
    Effect.gen(function* () {
      const { sent } = yield* startLimiter({ caller: { ...lots, calls: 1 } });
      const first = yield* sent("busy");
      const second = yield* sent("busy");
      const elsewhere = yield* sent("another");
      yield* TestClock.adjust("1 second");
      expect([first.pollUnsafe(), elsewhere.pollUnsafe()].every((exit) => exit !== undefined)).toBe(
        true,
      );
      expect(second.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(second)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.effect("is refused when it doesn't come soon, and its place is free again", () =>
    Effect.gen(function* () {
      const { sent } = yield* startLimiter({
        caller: { ...lots, calls: 1, open: 2 },
        longestWait: Duration.millis(500),
      });
      const first = yield* sent("busy");
      const second = yield* sent("busy");
      expect((yield* Effect.flatMap(sent("busy"), Fiber.join)).status).toBe(429);
      yield* TestClock.adjust("500 millis");
      expect((yield* Fiber.join(second)).status).toBe(429);
      yield* TestClock.adjust("500 millis");
      expect((yield* Fiber.join(first)).status).toBe(200);

      const next = yield* sent("busy");
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(next)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the next one when a caller leaves", () =>
    Effect.gen(function* () {
      const { sent } = yield* startLimiter({ caller: { ...lots, calls: 1 } });
      const first = yield* sent("busy");
      const leaving = yield* sent("busy");
      const second = yield* sent("busy");
      yield* Fiber.interrupt(leaving);
      yield* Fiber.interrupt(first);
      yield* TestClock.adjust("1 second");
      expect((yield* Fiber.join(second)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.effect("comes at once for a full /rpc request next to a long one", () =>
    Effect.gen(function* () {
      const { sent } = yield* startLimiter();
      const long = yield* sent("busy", { takes: "1 minute" });
      const batch = yield* sent("busy", { calls: maxRpcCallsPerRequest });
      const single = yield* sent("busy");
      yield* TestClock.adjust("1 second");
      expect(long.pollUnsafe()).toBeUndefined();
      expect([batch, single].map((fiber) => fiber.pollUnsafe())).toEqual([
        Exit.succeed({ status: 200 }),
        Exit.succeed({ status: 200 }),
      ]);
    }).pipe(Effect.scoped),
  );

  /** One call runs for a minute, a request that needs all places waits, and one more is behind it. */
  const startQueue = Effect.gen(function* () {
    const { sent } = yield* startLimiter({
      caller: { ...lots, calls: maxRpcCallsPerRequest },
      longestWait: Duration.seconds(30),
    });
    yield* sent("busy", { takes: "1 minute" });
    const batch = yield* sent("busy", { calls: maxRpcCallsPerRequest });
    yield* TestClock.adjust("20 seconds");
    const single = yield* sent("busy");
    yield* TestClock.adjust("9 seconds");
    expect([batch, single].map((fiber) => fiber.pollUnsafe())).toEqual([undefined, undefined]);

    return { batch, single };
  });

  it.effect("goes to the next one as soon as a request gives up waiting", () =>
    Effect.gen(function* () {
      const { batch, single } = yield* startQueue;
      yield* TestClock.adjust("1 second");
      expect(batch.pollUnsafe()).toEqual(Exit.succeed({ status: 429 }));
      yield* TestClock.adjust("1 second");
      expect(single.pollUnsafe()).toEqual(Exit.succeed({ status: 200 }));
    }).pipe(Effect.scoped),
  );

  it.effect("goes to the next one as soon as a waiting caller leaves", () =>
    Effect.gen(function* () {
      const { batch, single } = yield* startQueue;
      yield* Fiber.interrupt(batch);
      yield* TestClock.adjust("1 second");
      expect(single.pollUnsafe()).toEqual(Exit.succeed({ status: 200 }));
    }).pipe(Effect.scoped),
  );
});

describe("a key that is revoked before its request runs", () => {
  /** A server where a key can write posts, and one request at a time gets its turn. */
  const startWithKey = Effect.gen(function* () {
    const lookedUp = yield* Deferred.make<void>();
    const inTheWay = yield* Deferred.make<void>();
    const server = yield* startServer({
      limits: { everyone: { ...lots, calls: 1 } },
      storeLayer: Layer.effect(
        OperationalStore,
        Effect.map(OperationalStore, (inner) => ({
          ...inner,
          getMediaAsset: () =>
            Deferred.succeed(lookedUp, undefined).pipe(
              Effect.andThen(Deferred.await(inTheWay)),
              Effect.as(null),
            ),
        })),
      ).pipe(Layer.provide(OperationalStoreMemory)),
    });
    yield* server.auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_1"),
      revoked: false,
      role: "editor",
      scopes: ["workspace:read", "workspace:write"],
      secret: "leaked",
      userId: UserId.make("usr_editor"),
      workspaceId: WorkspaceId.make(ws),
    });
    const started = yield* server.send("/api/mcp", "leaked", {
      body: encodeJson({
        id: 1,
        jsonrpc: "2.0",
        method: "initialize",
        params: {
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
          protocolVersion: "2025-11-25",
        },
      }),
      headers: { accept: "application/json, text/event-stream" },
      method: "POST",
    });
    yield* textOf(started);
    const mcpHeaders = {
      accept: "application/json, text/event-stream",
      "mcp-session-id": started.headers.get("mcp-session-id") ?? "",
    };
    const post = (postId: string, mediaIds: string[] = []) => ({
      idempotencyKey: postId,
      parts: [{ mediaIds, text: "Text" }],
      postId,
      targets: [{ platform: "linkedin", socialAccountId: "soc_1", targetId: `tgt_${postId}` }],
      workspaceId: ws,
    });
    /** The same command over each way in. */
    const requests = [
      {
        body: encodeJson({ input: post("over_v1") }),
        headers: {},
        path: "/v1/CreatePost",
        postId: "over_v1",
      },
      {
        body: `${encodeJson({
          _tag: "Request",
          headers: [],
          id: "1",
          payload: { input: post("over_rpc") },
          tag: "CreatePost",
        })}\n`,
        headers: {},
        path: "/rpc",
        postId: "over_rpc",
      },
      {
        body: encodeJson({
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { input: post("over_mcp") }, name: "Peal_CreatePost_send" },
        }),
        headers: mcpHeaders,
        path: "/api/mcp",
        postId: "over_mcp",
      },
    ];
    type Sent = (typeof requests)[number];
    const send = ({ headers, path }: Sent, body: ReadableStream<Uint8Array> | string) =>
      Effect.flatMap(server.send(path, "leaked", { body, headers, method: "POST" }), textOf);

    return {
      ...server,
      /** Lets go of the request that holds the only turn. */
      clearTheWay: Deferred.succeed(inTheWay, undefined),
      /** Sends a bodyless GET with the leaked API key. */
      get: (path: string) => server.send(path, "leaked"),
      /** Takes the only turn, and keeps it. */
      getInTheWay: Effect.gen(function* () {
        yield* Effect.forkScoped(
          server.command(ws, "CreatePost", post("in_the_way", ["med_missing"])),
          { startImmediately: true },
        );
        yield* Deferred.await(lookedUp);
      }),
      listed: Effect.flatMap(server.list(ws), textOf),
      requests,
      revoke: server.auth.revokeApiKey(WorkspaceId.make(ws), ApiKeyId.make("key_1")),
      send,
      sendAll: Effect.forEach(
        requests,
        (request) => Effect.forkScoped(send(request, request.body), { startImmediately: true }),
        { concurrency: 1 },
      ),
    };
  });

  it.live("does nothing with a body that was still arriving", () =>
    Effect.gen(function* () {
      const server = yield* startWithKey;
      const held = yield* Effect.forEach(
        server.requests,
        (request) =>
          Effect.gen(function* () {
            const bytes = new TextEncoder().encode(request.body);
            let finish = () => {};
            const body = new ReadableStream<Uint8Array>({
              start: (controller) => {
                controller.enqueue(bytes.slice(0, 5));
                finish = () => {
                  controller.enqueue(bytes.slice(5));
                  controller.close();
                };
              },
            });
            const answer = yield* Effect.forkScoped(server.send(request, body), {
              startImmediately: true,
            });

            return { answer, finish };
          }),
        { concurrency: 1 },
      );
      yield* Effect.sleep("50 millis");
      yield* server.revoke;
      for (const { answer, finish } of held) {
        finish();
        const text = yield* Fiber.join(answer);
        expect(text).toContain("NotSignedIn");
      }
      const posts = yield* server.listed;
      expect(server.requests.filter(({ postId }) => posts.includes(postId))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live("does nothing once its turn comes", () =>
    Effect.gen(function* () {
      const server = yield* startWithKey;
      yield* server.getInTheWay;
      const waiting = yield* server.sendAll;
      yield* Effect.sleep("50 millis");
      expect(waiting.map((answer) => answer.pollUnsafe())).toEqual(waiting.map(() => undefined));
      yield* server.revoke;
      yield* server.clearTheWay;
      for (const answer of waiting) {
        const text = yield* Fiber.join(answer);
        expect(text).toContain("NotSignedIn");
      }
      const posts = yield* server.listed;
      expect(server.requests.filter(({ postId }) => posts.includes(postId))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live("does nothing on a queued bodyless GET once its turn comes", () =>
    Effect.gen(function* () {
      const server = yield* startWithKey;
      yield* server.getInTheWay;
      const waiting = yield* Effect.forkScoped(
        Effect.flatMap(server.get(`/v1/WorkspacePosts/${ws}`), (response) =>
          Effect.map(textOf(response), (text) => ({ status: response.status, text })),
        ),
        { startImmediately: true },
      );
      yield* Effect.sleep("50 millis");
      expect(waiting.pollUnsafe()).toBeUndefined();
      yield* server.revoke;
      yield* server.clearTheWay;
      const result = yield* Fiber.join(waiting);
      expect(result.status).toBe(401);
      expect(result.text).toContain("NotSignedIn");
      expect(result.text).not.toContain(`${ws}_post_0`);
    }).pipe(Effect.scoped),
  );

  it.live("works until then, over every way in", () =>
    Effect.gen(function* () {
      const server = yield* startWithKey;
      yield* server.getInTheWay;
      const waiting = yield* server.sendAll;
      yield* server.clearTheWay;
      yield* Effect.forEach(waiting, Fiber.join, { concurrency: 1 });
      const posts = yield* server.listed;
      expect(server.requests.filter(({ postId }) => !posts.includes(postId))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live(
    "reuses the request auth memo for zero-wait bodyless GETs, and clears it after body reads or queue waits",
    () =>
      Effect.gen(function* () {
        let authLookups = 0;
        const authLayer = Layer.effect(
          AuthService,
          Effect.map(AuthService, (inner) => ({
            ...inner,
            resolveHeaders: resolveOncePerTurn((headers) =>
              Effect.suspend(() => {
                if (headers["authorization"] === `Bearer ${ws}`) {
                  authLookups += 1;
                }

                return inner.resolveHeaders(headers);
              }),
            ),
          })),
        ).pipe(Layer.provide(AuthServiceMemory));

        const lookedUp = yield* Deferred.make<void>();
        const inTheWay = yield* Deferred.make<void>();
        const server = yield* startServer({
          authLayer,
          limits: { everyone: { ...lots, calls: 1 } },
          storeLayer: Layer.effect(
            OperationalStore,
            Effect.map(OperationalStore, (inner) => ({
              ...inner,
              getMediaAsset: () =>
                Deferred.succeed(lookedUp, undefined).pipe(
                  Effect.andThen(Deferred.await(inTheWay)),
                  Effect.as(null),
                ),
            })),
          ).pipe(Layer.provide(OperationalStoreMemory)),
        });

        // 1. Zero-wait bodyless GET reuses the admit auth lookup (1 lookup, not 2).
        authLookups = 0;
        const immediateGet = yield* server.list(ws);
        expect(immediateGet.status).toBe(200);
        yield* textOf(immediateGet);
        expect(authLookups).toBe(1);

        // 2. Body-bearing POST still clears the memo after reading its body (2 lookups).
        authLookups = 0;
        const postRes = yield* server.createPost(ws, "after_body");
        expect(postRes.status).toBe(200);
        expect(authLookups).toBe(2);

        // 3. Queued bodyless GET clears the memo after waiting for its turn (2 lookups).
        const blocker = yield* Effect.forkScoped(
          server.command(ws, "CreatePost", {
            idempotencyKey: "block_get_turn",
            parts: [{ mediaIds: ["med_missing"], text: "Blocking" }],
            postId: "block_get_turn",
            targets: [
              { platform: "linkedin", socialAccountId: "soc_1", targetId: "tgt_block_get_turn" },
            ],
            workspaceId: ws,
          }),
          { startImmediately: true },
        );
        yield* Deferred.await(lookedUp);

        authLookups = 0;
        const queuedGet = yield* Effect.forkScoped(
          Effect.flatMap(server.list(ws), (response) =>
            Effect.map(textOf(response), () => response.status),
          ),
          { startImmediately: true },
        );
        yield* Effect.sleep("50 millis");
        expect(queuedGet.pollUnsafe()).toBeUndefined();
        expect(authLookups).toBe(1);

        yield* Deferred.succeed(inTheWay, undefined);
        const queuedStatus = yield* Fiber.join(queuedGet);
        expect(queuedStatus).toBe(200);
        yield* Fiber.join(blocker);
        expect(authLookups).toBe(2);

        // 4. Uncounted internal requests (`caller: null`) keep the memo on GET and clear it on POST.
        const limiter = yield* makeRequestLimiter;
        const memoSizes = yield* Effect.forEach(
          [new Request(API, { method: "GET" }), new Request(API, { body: "{}", method: "POST" })],
          (request) => {
            const memo = new Map([["entry", Result.fail(new NotSignedIn())]]);

            return limiter
              .admit(
                { caller: null, path: "rest" },
                limiter.run(
                  MAX_BODY,
                  Effect.sync(() => HttpServerResponse.text("ok")),
                ),
              )
              .pipe(
                Effect.provideService(
                  HttpServerRequest.HttpServerRequest,
                  HttpServerRequest.fromWeb(request),
                ),
                Effect.provideService(RequestAuthMemo, memo),
                Effect.map(() => memo.size),
              );
          },
          { concurrency: 1 },
        );
        expect(memoSizes).toEqual([1, 0]);
      }).pipe(Effect.scoped),
  );
});

describe("callers who aren't signed in", () => {
  /** A body that starts, and never ends. */
  const unfinished = (start = "{") =>
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode(start));
      },
    });
  const sendUnfinished = (
    server: { readonly handler: (request: Request) => Promise<Response> },
    path: string,
    address: string,
  ) =>
    Effect.promise(async () => {
      const response = await server.handler(
        new Request(`${API}${path}`, {
          body: unfinished(),
          headers: { "cf-connecting-ip": address, "content-type": "application/json" },
          method: "POST",
        }),
      );

      return response.status;
    }).pipe(Effect.forkScoped({ startImmediately: true }));
  /** The addresses of `count` review links to all posts of a workspace. */
  const makeLinks = (
    server: Effect.Success<ReturnType<typeof startServer>>,
    id: string,
    count: number,
  ) =>
    Effect.forEach(
      Array.from({ length: count }, (_, i) => `rvb_${id}_${String(i)}`),
      (reviewBatchId) =>
        server
          .command(id, "CreateReviewBatch", {
            expiresAt: inAWeek(),
            postIds: Array.from({ length: 10 }, (_, i) => `${id}_post_${String(i)}`),
            reviewBatchId,
            title: "Posts",
            workspaceId: id,
          })
          .pipe(
            Effect.map(
              ({ text }) => `/api/public/review/${/rev_[0-9a-f]{40}/u.exec(text)?.[0] ?? text}`,
            ),
          ),
      { concurrency: 1 },
    );

  it.live("count for the workspace that made their link, however many links it makes", () =>
    Effect.gen(function* () {
      const server = yield* startServer({ limits: { caller: { ...lots, bytes: 600 * KIB } } });
      const links = yield* makeLinks(server, ws, 3);
      const [elsewhere = ""] = yield* makeLinks(server, other, 1);
      const open = (link: string, address: string) =>
        Effect.promise(() =>
          server.handler(
            new Request(`${API}${link}`, { headers: { "cf-connecting-ip": address } }),
          ),
        );
      const statuses = yield* Effect.forEach(
        links,
        (link, i) => Effect.map(open(link, `192.0.2.${String(i)}`), ({ status }) => status),
        { concurrency: 1 },
      );
      expect(statuses).toEqual([200, 200, 429]);
      // The people of that workspace and the visitors of another one have room of their own.
      expect((yield* server.list(ws)).status).toBe(200);
      expect((yield* open(elsewhere, "192.0.2.9")).status).toBe(200);
      // One address counts through all links too.
      expect((yield* open(elsewhere, "192.0.2.10")).status).toBe(200);
      expect((yield* open(elsewhere, "192.0.2.11")).status).toBe(429);
    }).pipe(Effect.scoped),
  );

  it.live("take no turn from others while their requests are still arriving", () =>
    Effect.gen(function* () {
      const server = yield* startServer({
        limits: {
          bodyDeadline: Duration.millis(500),
          caller: { ...lots, calls: 1, open: 4 },
          everyone: { ...lots, calls: 1 },
        },
      });
      const links = yield* makeLinks(server, ws, 3);
      const sent = yield* Effect.forEach(
        links.flatMap((link) => [link, link]),
        (link, i) => sendUnfinished(server, `${link}/decisions`, `192.0.2.${String(i)}`),
        { concurrency: 1 },
      );
      yield* Effect.sleep("100 millis");
      expect((yield* server.list(other)).status).toBe(200);
      expect((yield* server.list(ws)).status).toBe(200);
      const statuses = yield* Effect.forEach(sent, Fiber.join, { concurrency: 1 });
      expect(statuses).toEqual([408, 408, 408, 408, 429, 429]);
    }).pipe(Effect.scoped),
  );

  it.live("leave room for those who are, and count once for each network", () =>
    Effect.gen(function* () {
      const server = yield* startServer({
        limits: {
          bodyDeadline: Duration.millis(800),
          caller: { ...lots, open: 3 },
          everyone: { ...lots, open: 6 },
          visitors: { ...lots, open: 5 },
        },
      });
      const sent = yield* Effect.forEach(
        [
          "2001:db8:1:1::1",
          "2001:db8:1:1:ffff::2",
          "2001:DB8:1:1:0:0:0:3",
          "2001:db8:1:1::4",
          "2001:db8:1:2::1",
          "2001:db8:1:3::1",
          "2001:db8:1:4::1",
        ],
        (address) => sendUnfinished(server, "/rpc", address),
        { concurrency: 1 },
      );
      yield* Effect.sleep("100 millis");
      expect((yield* server.list(ws)).status).toBe(200);
      const statuses = yield* Effect.forEach(sent, Fiber.join, { concurrency: 1 });
      expect(statuses).toEqual([408, 408, 408, 429, 408, 408, 503]);
    }).pipe(Effect.scoped),
  );

  it.effect("are the same one from every address of their network", () =>
    Effect.sync(() => {
      expect(
        [
          "192.0.2.7",
          "192.0.2.7:4711",
          "::ffff:192.0.2.7",
          "[::ffff:c000:207]:4711",
          "2001:db8:0:7::1",
          "2001:DB8::7:ffff:0:0:9%eth0",
          "[2001:db8:0:7:1:2:3:4]:4711",
          "2001:db8:0:8::1",
          "unknown",
        ].map(networkOf),
      ).toEqual([
        "192.0.2.7",
        "192.0.2.7",
        "192.0.2.7",
        "192.0.2.7",
        "2001:db8:0:7::/64",
        "2001:db8:0:7::/64",
        "2001:db8:0:7::/64",
        "2001:db8:0:8::/64",
        "unknown",
      ]);
    }),
  );
});

describe("what is counted", () => {
  const caller = { keys: ["one"], signedIn: true };
  const answerTo = (
    limiter: Effect.Success<typeof makeRequestLimiter>,
    request: Request,
    answer: Effect.Effect<HttpServerResponse.HttpServerResponse>,
  ) =>
    limiter
      .admit({ caller, path: "rest" }, limiter.run(MAX_BODY, answer))
      .pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromWeb(request),
        ),
      );

  it.live("is a body as it arrives, until its request is answered", () =>
    Effect.gen(function* () {
      const limiter = yield* makeRequestLimiter;
      let finish = () => {};
      const slow = new ReadableStream<Uint8Array>({
        start: (controller) => {
          controller.enqueue(new Uint8Array(100 * KIB));
          finish = () => {
            controller.close();
          };
        },
      });
      const send = (body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>) =>
        answerTo(
          limiter,
          new Request(API, { body, method: "POST" }),
          Effect.sync(() => HttpServerResponse.text("done")),
        ).pipe(Effect.map(({ status }) => status));
      const first = yield* Effect.forkScoped(send(slow), { startImmediately: true });
      yield* Effect.sleep("50 millis");
      const tooMuch = yield* send(new Uint8Array(100 * KIB));
      const fitting = yield* send(new Uint8Array(40 * KIB));
      finish();
      const finished = yield* Fiber.join(first);
      const afterwards = yield* send(new Uint8Array(100 * KIB));
      expect({ afterwards, finished, fitting, tooMuch }).toEqual({
        afterwards: 200,
        finished: 200,
        fitting: 200,
        tooMuch: 429,
      });
    }).pipe(
      Effect.updateService(RequestLimits, (defaults) => ({
        ...defaults,
        caller: { ...lots, bytes: 150 * KIB },
      })),
      Effect.scoped,
    ),
  );

  it.live("is close to the memory that unread answers take", () =>
    Effect.gen(function* () {
      const limiter = yield* makeRequestLimiter;
      const usedMemory = Effect.gen(function* () {
        for (let i = 0; i < 3; i += 1) {
          Bun.gc(true);
          yield* Effect.sleep("50 millis");
        }

        return process.memoryUsage().external;
      });
      const before = yield* usedMemory;
      const size = 4 * 1024 * KIB;
      const unread = yield* Effect.forEach(
        Array.from({ length: 12 }, (_, i) => String(i)),
        (text) =>
          answerTo(
            limiter,
            new Request(API),
            Effect.sync(() => HttpServerResponse.jsonUnsafe(text.padEnd(size, "x"))),
          ),
        { concurrency: 1 },
      );
      const held = (yield* usedMemory) - before;
      expect(unread.map(({ status }) => status)).toEqual(unread.map(() => 200));
      expect(held / (unread.length * size)).toBeLessThan(1.5);
    }).pipe(Effect.scoped),
  );
});

describe("MCP sessions", () => {
  const startMcp = (mcpSessions?: Parameters<typeof startServer>[0]) =>
    Effect.gen(function* () {
      const server = yield* startServer(mcpSessions);
      const post = (token: string, message: Schema.Json, sessionId?: string) =>
        server.send("/api/mcp", token, {
          body: encodeJson(message),
          headers: {
            accept: "application/json, text/event-stream",
            ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
          },
          method: "POST",
        });
      const start = (token: string, meta: Record<string, Schema.Json> = {}) =>
        post(token, {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            _meta: meta,
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
            protocolVersion: "2025-11-25",
          },
        });
      const startedId = (token: string) =>
        Effect.map(start(token), (response) => {
          expect(response.status).toBe(200);
          return response.headers.get("mcp-session-id") ?? "";
        });
      const use = (token: string, sessionId: string) =>
        post(token, { id: 2, jsonrpc: "2.0", method: "tools/list" }, sessionId);

      return { ...server, start, startedId, use };
    });

  it.live("don't start with more about the client than the server wants to keep", () =>
    Effect.gen(function* () {
      const server = yield* startMcp();
      const objects = (count: number) => Array.from({ length: count }, () => ({}));
      expect((yield* server.start(ws, { a: objects(1000) })).status).toBe(200);
      const res = yield* server.start(ws, { a: objects(MAX_MCP_INITIALIZE_BYTES / 2) });
      expect(res.status).toBe(413);
    }).pipe(Effect.scoped),
  );

  it.live("end one person's oldest when they have too many, and nobody else's", () =>
    Effect.gen(function* () {
      const server = yield* startMcp({ mcpSessions: { perPerson: 2 } });
      const theirs = yield* server.startedId(other);
      const first = yield* server.startedId(ws);
      const second = yield* server.startedId(ws);
      expect((yield* server.use(ws, first)).status).toBe(200);
      const third = yield* server.startedId(ws);

      expect((yield* server.use(ws, second)).status).toBe(404);
      expect((yield* server.use(ws, first)).status).toBe(200);
      expect((yield* server.use(ws, third)).status).toBe(200);
      expect((yield* server.use(other, theirs)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("answer only the person who started them", () =>
    Effect.gen(function* () {
      const server = yield* startMcp();
      const theirs = yield* server.startedId(other);
      expect((yield* server.use(ws, theirs)).status).toBe(404);
      const end = yield* server.send("/api/mcp", ws, {
        headers: { "mcp-session-id": theirs },
        method: "DELETE",
      });
      expect(end.status).toBe(404);
      expect((yield* server.use(other, theirs)).status).toBe(200);
    }).pipe(Effect.scoped),
  );

  it.live("end when nobody used them for a while", () =>
    Effect.gen(function* () {
      const server = yield* startMcp({
        mcpSessions: { idle: Duration.millis(300), sweepEvery: Duration.millis(30) },
      });
      const unused = yield* server.startedId(ws);
      const used = yield* server.startedId(ws);
      for (let i = 0; i < 5; i += 1) {
        yield* Effect.sleep("100 millis");
        expect((yield* server.use(ws, used)).status).toBe(200);
      }
      expect((yield* server.use(ws, unused)).status).toBe(404);
    }).pipe(Effect.scoped),
  );
});
