import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { rpcPaths, servePeal } from "../src/Http.ts";
import { fetchForImport } from "../src/Media/Import.ts";
import { PublicHttp } from "../src/Outbound/PublicHttp.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { subjectOf } from "../src/Public/RateLimit.ts";
import { WorkspaceLimits } from "../src/Public/WorkspaceLimits.ts";
import { browser, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

// The public API's rest, through HTTP over every model in memory: the
// lists of what a workspace saved, its connect links and the posts waiting
// for an approval; a file imported from an address through the guarded
// client; and the rate limit per key. Synthetic ids and text only.

/**
 * The live clock, which `toNextMinute` moves on to the start of the next
 * minute. The rate limit counts in the clock's minutes: a burst sent right
 * after `toNextMinute` has the whole minute, longer than a test may run,
 * where one sent on the live clock may cross into the next minute and be
 * counted afresh.
 */
const minuteClock = () => {
  let offset = 0;
  const layer = Layer.effect(
    Clock.Clock,
    Effect.clockWith((live) => {
      const millis = () => live.currentTimeMillisUnsafe() + offset;
      const nanos = () => live.currentTimeNanosUnsafe() + BigInt(offset) * 1_000_000n;
      return Effect.succeed<Clock.Clock>({
        currentTimeMillisUnsafe: millis,
        currentTimeMillis: Effect.sync(millis),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: live.monotonicTimeNanos,
        sleep: (duration) => live.sleep(duration),
      });
    }),
  );
  const toNextMinute = Effect.clockWith((live) =>
    Effect.sync(() => {
      const now = live.currentTimeMillisUnsafe() + offset;
      offset += 60_000 - (now % 60_000);
    }),
  );
  return { layer, toNextMinute };
};

const served = (settings: Record<string, string> = {}, clock: Layer.Layer<never> = Layer.empty) => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
          ...settings,
        }),
      ),
    ),
    Layer.provide(clock),
  );
};

type Answer = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: any;
};

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const response = yield* HttpClient.execute(
      body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body),
    );
    const text = yield* response.text;

    return {
      status: response.status,
      headers: response.headers,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const permissions = [
  "post:read",
  "post:update",
  "media:read",
  "media:upload",
  "social-accounts:read",
  "social-accounts:connect",
];

const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: slugOf(`rest-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, permissions);

    return { workspaceId, key: { authorization: `Bearer ${key}` } };
  });

describe("the public API's lists", () => {
  it.live(
    "list the workspace's tags, signatures and queues, its connect links and the posts waiting for an approval",
    () =>
      Effect.gen(function* () {
        const { key } = yield* opened("rest-lists");
        assert.deepStrictEqual((yield* call("GET", "/api/v1/tags", key)).body, { items: [] });
        const tag = yield* call("POST", "/api/v1/tags", key, { name: "Launch", colour: "blue" });
        assert.strictEqual(tag.status, 200);
        yield* call("POST", "/api/v1/tags", key, { name: "Later", colour: "red" });
        const tags = yield* call("GET", "/api/v1/tags", key);
        assert.strictEqual(tags.status, 200);
        assert.deepStrictEqual(
          tags.body.items.map((each: { name: string }) => each.name),
          ["Launch", "Later"],
        );
        yield* call("POST", "/api/v1/signatures", key, {
          name: "Sign-off",
          text: "Synthetic sign-off",
          scope: { type: "workspace" },
        });
        assert.strictEqual((yield* call("GET", "/api/v1/signatures", key)).body.items.length, 1);
        const queue = yield* call("POST", "/api/v1/queues", key, {
          name: "Mornings",
          week: [{ day: "monday", time: "09:30" }],
          timeZone: "Europe/Paris",
          socialAccountIds: [],
        });
        assert.strictEqual(queue.status, 200);
        assert.deepStrictEqual(
          (yield* call("GET", "/api/v1/queues", key)).body.items.map(
            (each: { id: string }) => each.id,
          ),
          [queue.body.id],
        );
        assert.deepStrictEqual((yield* call("GET", "/api/v1/social-account-sets", key)).body, {
          items: [],
        });

        const link = yield* call("POST", "/api/v1/connect-links", key, { platforms: ["mastodon"] });
        assert.strictEqual(link.status, 200);
        const links = yield* call("GET", "/api/v1/connect-links", key);
        assert.deepStrictEqual(
          links.body.items.map((each: { id: string }) => each.id),
          [link.body.id],
        );
        assert.notInclude(JSON.stringify(links.body), link.body.url);

        const waiting = yield* call("GET", "/api/v1/approvals", key);
        assert.strictEqual(waiting.status, 200);
        assert.deepStrictEqual(waiting.body.items, []);
      }).pipe(Effect.provide(served())),
  );
});

describe("importing a file from an address", () => {
  it.live(
    "refuses an address that is not public, and a file of no type Peal stores, storing nothing",
    () =>
      Effect.gen(function* () {
        const { key } = yield* opened("rest-import");
        const refused = yield* call("POST", "/api/v1/media/import", key, {
          url: "http://127.0.0.1/synthetic.png",
        });
        assert.strictEqual(refused.status, 422);
        assert.strictEqual(refused.body.reason, "refused");
        // The made-up receiver answers 200 with nothing: no type Peal stores.
        const untyped = yield* call("POST", "/api/v1/media/import", key, {
          url: "https://receiver.fake.invalid/synthetic.png",
        });
        assert.strictEqual(untyped.status, 415);
        assert.deepStrictEqual((yield* call("GET", "/api/v1/media", key)).body.items, []);
      }).pipe(Effect.provide(served())),
  );

  const png = new Uint8Array(
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const answering = (status: number, headers: Record<string, string>, body: Uint8Array) =>
    Layer.succeed(
      PublicHttp,
      PublicHttp.of({ send: () => Effect.succeed({ status, headers, body, overflowed: false }) }),
    );

  it.effect(
    "takes the type the address names, and refuses an answer that is not 200 or not a stored type",
    () =>
      Effect.gen(function* () {
        const fetched = yield* fetchForImport("https://files.example.test/a.png").pipe(
          Effect.provide(answering(200, { "content-type": "image/png; charset=binary" }, png)),
        );
        assert.strictEqual(fetched.contentType, "image/png");
        assert.strictEqual(fetched.bytes.byteLength, png.byteLength);
        const missing = yield* fetchForImport("https://files.example.test/a.png").pipe(
          Effect.provide(answering(404, {}, new Uint8Array())),
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(missing));
        const svg = yield* fetchForImport("https://files.example.test/a.svg").pipe(
          Effect.provide(answering(200, { "content-type": "image/svg+xml" }, png)),
          Effect.flip,
        );
        assert.strictEqual(svg.reason, "unsupportedType");
      }),
  );
});

describe("the rate limit", () => {
  // Each test's own clock, set to a minute's start just before its burst.
  const restClock = minuteClock();
  const protocolClock = minuteClock();
  it.live(
    "refuses a key past its requests a minute, 429 with Retry-After's seconds, and tells each answer where it stands",
    () =>
      Effect.gen(function* () {
        const { key } = yield* opened("rest-limit");
        yield* restClock.toNextMinute;
        const first = yield* call("GET", "/api/v1/tags", key);
        assert.strictEqual(first.status, 200);
        assert.strictEqual(first.headers["ratelimit-limit"], "3");
        assert.strictEqual(first.headers["ratelimit-remaining"], "2");
        yield* call("GET", "/api/v1/tags", key);
        yield* call("GET", "/api/v1/tags", key);
        const refused = yield* call("GET", "/api/v1/tags", key);
        assert.strictEqual(refused.status, 429);
        assert.strictEqual(refused.body.code, "rate_limited");
        assert.isAbove(refused.body.retryAfterSeconds, 0);
        assert.strictEqual(refused.headers["retry-after"], String(refused.body.retryAfterSeconds));
        assert.strictEqual(refused.headers["ratelimit-limit"], "3");
        assert.strictEqual(refused.headers["ratelimit-remaining"], "0");
        assert.isAbove(Number(refused.headers["ratelimit-reset"]), 0);
        // Another key of the same workspace counts on its own.
        const other = yield* opened("rest-limit-other");
        assert.strictEqual((yield* call("GET", "/api/v1/tags", other.key)).status, 200);
        // The next minute counts afresh.
        yield* restClock.toNextMinute;
        const next = yield* call("GET", "/api/v1/tags", key);
        assert.strictEqual(next.status, 200);
        assert.strictEqual(next.headers["ratelimit-remaining"], "2");
      }).pipe(Effect.provide(served({ PEAL_API_REQUESTS_PER_MINUTE: "3" }, restClock.layer))),
  );

  it.live(
    "counts a key's calls over the Domain protocol and MCP with its API requests, never a browser's",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("rest-limit-protocol");
        const server = yield* HttpServer.HttpServer;
        const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
        const links = yield* ShortLinksApi.client.pipe(
          Effect.provide(
            Domain.protocolHttp(`http://127.0.0.1:${port}${rpcPaths["short-links"]}`).pipe(
              Layer.provide(FetchHttpClient.layer),
            ),
          ),
        );
        // The key on each message, as the command line sends it.
        const overRpc = (headers: Record<string, string>) =>
          Effect.exit(links.ChooseDefault({ workspaceId, byDefault: true }, { headers }));
        yield* protocolClock.toNextMinute;
        assert.strictEqual((yield* call("GET", "/api/v1/tags", key)).status, 200);
        // Refused by the model (the key may not change settings), yet counted.
        const second = yield* overRpc(key);
        assert.isTrue(
          Exit.isFailure(second) && JSON.stringify(second).includes("MissingPermission"),
        );
        yield* overRpc(key);
        const past = yield* overRpc(key);
        assert.isTrue(
          Exit.isFailure(past) && !JSON.stringify(past).includes("MissingPermission"),
          JSON.stringify(past),
        );
        const mcp = yield* call(
          "POST",
          "/mcp",
          { ...key, accept: "application/json, text/event-stream" },
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: { name: "test", version: "0.0.0" },
            },
          },
        );
        assert.strictEqual(mcp.status, 429);
        assert.isAbove(Number(mcp.headers["retry-after"]), 0);
      }).pipe(
        Effect.scoped,
        Effect.provide(served({ PEAL_API_REQUESTS_PER_MINUTE: "3" }, protocolClock.layer)),
      ),
  );

  it.live("holds a workspace to the limit staff set for it, in the server's place", () =>
    Effect.gen(function* () {
      const { workspaceId, key } = yield* opened("rest-limit-own");
      yield* (yield* WorkspaceLimits).set(workspaceId, {
        perMinute: 5,
        reason: "A synthetic import",
        setBy: "staff-1",
        setAt: new Date(),
      });
      const first = yield* call("GET", "/api/v1/tags", key);
      assert.strictEqual(first.headers["ratelimit-limit"], "5");
    }).pipe(Effect.provide(served({ PEAL_API_REQUESTS_PER_MINUTE: "3" }))),
  );

  it("counts a key, and an application for each person it acts for; a browser's session counts nothing", () => {
    const via = (
      credential:
        | { readonly _tag: "ApiKey"; readonly keyId: string }
        | { readonly _tag: "OAuth"; readonly clientId: string }
        | { readonly _tag: "Session"; readonly secondFactor: boolean },
    ) => ({
      _tag: "Member" as const,
      userId: "u-1",
      workspaceId: "ws-1",
      permissions: [],
      via: credential,
    });
    assert.strictEqual(subjectOf(via({ _tag: "ApiKey", keyId: "k-1" }) as never), "key:k-1");
    assert.strictEqual(subjectOf(via({ _tag: "OAuth", clientId: "c-1" }) as never), "app:c-1:u-1");
    assert.strictEqual(
      subjectOf(via({ _tag: "Session", secondFactor: false }) as never),
      undefined,
    );
  });
});
