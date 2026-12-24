import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type { RequestLimitValues } from "../src/http/RequestLimits.ts";
import { makeRequestLimiter, RequestLimits } from "../src/http/RequestLimits.ts";
import { MAX_MCP_INITIALIZE_BYTES } from "../src/mcp/McpSessions.ts";
import { startMemoryServer } from "./support/memory-server.ts";

const API = "https://api.peal.example";
const ws = "ws_limits";
const other = "ws_other";
const KIB = 1024;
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
  /** A limiter whose requests each take one second, and what became of the ones it was sent. */
  const startLimiter = (limits: Partial<RequestLimitValues>) =>
    Effect.gen(function* () {
      const limiter = yield* makeRequestLimiter;
      const sent = (caller: string) =>
        limiter
          .admit(
            { caller, path: "visitor" },
            limiter.run(Effect.as(Effect.sleep("1 second"), HttpServerResponse.text("done"))),
          )
          .pipe(
            Effect.map((response) => ({ status: response.status })),
            Effect.forkScoped({ startImmediately: true }),
          );

      return { sent };
    }).pipe(
      Effect.updateService(RequestLimits, (defaults) => ({ ...defaults, ...limits })),
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(new Request(API)),
      ),
    );
  const request = HttpServerRequest.fromWeb(new Request(API));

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
    }).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request), Effect.scoped),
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
    }).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request), Effect.scoped),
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
    }).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request), Effect.scoped),
  );
});

describe("MCP sessions", () => {
  const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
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
