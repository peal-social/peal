import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { PublicApi } from "peal-contract/PublicApi";
import { type Actor, member, staff } from "peal-domain-shared/Actor";
import { dateAt } from "../src/Dates.ts";
import {
  type GuardedRoute,
  IdempotencyKeys,
  inUseRetryAfterSeconds,
  MemoryIdempotencyKeys,
  maxStoredBodyBytes,
  replayHeader,
  replayRuleOf,
  type StoredAnswer,
  withIdempotencyGuard,
} from "../src/Public/Idempotency.ts";

const apiKey = { _tag: "ApiKey", keyId: "key-synthetic-replay" } as const;
const author = member("ws-synthetic-replay", ["post:create"], "user-synthetic-replay", apiKey);

/** A request to `path`, under `key`, with a JSON body. */
const requestOf = <T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE" | "GET",
  path: string,
  body: T,
  headers: Record<string, string> = {},
) =>
  HttpServerRequest.fromWeb(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "idempotency-key": "key-synthetic-1",
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );

const textOf = (response: HttpServerResponse.HttpServerResponse): string =>
  response.body._tag === "Uint8Array" ? new TextDecoder().decode(response.body.body) : "";

/** A handler that counts its runs, and answers `status` with its run number in the body. */
const counting = (status = 201, extra: Readonly<Record<string, Schema.Json>> = {}) => {
  let runs = 0;
  return {
    runs: () => runs,
    handler: Effect.sync(() => {
      runs += 1;
      return HttpServerResponse.jsonUnsafe(
        { id: "post-synthetic-1", run: runs, ...extra },
        { status },
      );
    }),
  };
};

/** The memory store, with some of its methods changed. */
const wrapped = (
  change: (store: IdempotencyKeys["Service"]) => Partial<IdempotencyKeys["Service"]>,
) =>
  Layer.effect(
    IdempotencyKeys,
    Effect.map(IdempotencyKeys, (store) => IdempotencyKeys.of({ ...store, ...change(store) })),
  ).pipe(Layer.provide(MemoryIdempotencyKeys));

/** The memory store, with every answer `complete` was handed kept for the test to read. */
const spied = () => {
  const kept: Array<StoredAnswer | undefined> = [];
  const layer = wrapped((store) => ({
    complete: (scopeKey, token, until, answer, answerUntil) =>
      Effect.sync(() => kept.push(answer)).pipe(
        Effect.andThen(store.complete(scopeKey, token, until, answer, answerUntil)),
      ),
  }));
  return { kept, layer };
};

/** The public API's routes, as the router would match a test's request to one: by its exact path. */
const routes: Array<{ readonly pattern: RegExp; readonly route: Omit<GuardedRoute, "params"> }> =
  [];
HttpApi.reflect(PublicApi, {
  onGroup: () => {},
  onEndpoint: ({ endpoint, group }) => {
    routes.push({
      pattern: new RegExp(`^${endpoint.path.replaceAll(/:([^/]+)/gu, "(?<$1>[^/]+)")}/?$`, "u"),
      route: { method: endpoint.method, path: endpoint.path, rule: replayRuleOf(endpoint, group) },
    });
  },
});

const routeOf = (request: HttpServerRequest.HttpServerRequest): GuardedRoute => {
  const path = new URL(request.url, "http://localhost").pathname;
  for (const { pattern, route } of routes) {
    const match = route.method === request.method ? pattern.exec(path) : null;
    if (match !== null) return { ...route, params: { ...match.groups } };
  }
  throw new Error(`No route for ${request.method} ${path}`);
};

const guarded = (
  actor: Actor,
  request: HttpServerRequest.HttpServerRequest,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, unknown>,
) =>
  Effect.flatMap(IdempotencyKeys, (store) =>
    withIdempotencyGuard(store, actor, request, routeOf(request), handler),
  );

describe("public API Idempotency-Key replay", () => {
  it.effect(
    "gives the first answer back, with its status and body, and runs the endpoint once",
    () =>
      Effect.gen(function* () {
        const endpoint = counting(201);
        const body = { content: { parts: [{ text: "Synthetic draft" }] } };
        const first = yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", body),
          endpoint.handler,
        );
        const again = yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", body),
          endpoint.handler,
        );

        assert.strictEqual(endpoint.runs(), 1);
        assert.strictEqual(first.status, 201);
        assert.isUndefined(first.headers[replayHeader]);
        assert.strictEqual(again.status, 201);
        assert.strictEqual(again.headers[replayHeader], "true");
        assert.strictEqual(textOf(again), textOf(first));
        assert.deepStrictEqual(JSON.parse(textOf(again)), { id: "post-synthetic-1", run: 1 });
        if (again.body._tag !== "Uint8Array") return assert.fail(again.body._tag);
        assert.isTrue(again.body.contentType.startsWith("application/json"));
      }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("gives back an answer with no body, as such", () =>
    Effect.gen(function* () {
      let runs = 0;
      const handler = Effect.sync(() => {
        runs += 1;
        return HttpServerResponse.empty({ status: 204 });
      });
      yield* guarded(
        author,
        requestOf("DELETE", "/api/v1/posts/post-synthetic-1", undefined),
        handler,
      );
      const again = yield* guarded(
        author,
        requestOf("DELETE", "/api/v1/posts/post-synthetic-1", undefined),
        handler,
      );
      assert.strictEqual(runs, 1);
      assert.strictEqual(again.status, 204);
      assert.strictEqual(again.body._tag, "Empty");
      assert.strictEqual(again.headers[replayHeader], "true");
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("refuses another payload under the key with IdempotencyKeyReused", () =>
    Effect.gen(function* () {
      const endpoint = counting();
      yield* guarded(author, requestOf("PUT", "/api/v1/posts/p1", { text: "a" }), endpoint.handler);
      const other = yield* guarded(
        author,
        requestOf("PUT", "/api/v1/posts/p1", { text: "b" }),
        endpoint.handler,
      );
      assert.strictEqual(other.status, 409);
      assert.strictEqual(JSON.parse(textOf(other))._tag, "IdempotencyKeyReused");
      assert.strictEqual(endpoint.runs(), 1);
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect(
    "refuses the same request while the first runs, which runs once, then gives its answer back",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        let runs = 0;
        const slow = Effect.gen(function* () {
          runs += 1;
          yield* Deferred.succeed(started, undefined);
          yield* Deferred.await(finish);

          return HttpServerResponse.jsonUnsafe({ id: "post-synthetic-1", run: runs });
        });
        const request = () => requestOf("PATCH", "/api/v1/webhooks/wh1", { description: "x" });

        const first = yield* Effect.forkChild(guarded(author, request(), slow));
        yield* Deferred.await(started);

        // Four identical requests at once while the first still runs.
        const duplicates = yield* Effect.forEach(
          [1, 2, 3, 4],
          () => guarded(author, request(), slow),
          {
            concurrency: 4,
          },
        );
        for (const duplicate of duplicates) {
          assert.strictEqual(duplicate.status, 409);
          assert.strictEqual(duplicate.headers["retry-after"], String(inUseRetryAfterSeconds));
          assert.deepStrictEqual(JSON.parse(textOf(duplicate)), {
            _tag: "IdempotencyKeyInUse",
            retryAfterSeconds: inUseRetryAfterSeconds,
          });
        }

        yield* Deferred.succeed(finish, undefined);
        const answered = yield* Fiber.join(first);
        assert.strictEqual(answered.status, 200);

        const after = yield* guarded(author, request(), slow);
        assert.strictEqual(after.headers[replayHeader], "true");
        assert.strictEqual(textOf(after), textOf(answered));
        assert.strictEqual(runs, 1);
      }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("concurrent identical requests run the endpoint once", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      let runs = 0;
      const handler = Effect.gen(function* () {
        runs += 1;
        yield* Deferred.await(gate);

        return HttpServerResponse.jsonUnsafe({ run: runs });
      });
      // The endpoint answers once the four others were refused.
      let refused = 0;
      const answers = yield* Effect.forEach(
        [1, 2, 3, 4, 5],
        () =>
          guarded(author, requestOf("POST", "/api/v1/posts", { text: "same" }), handler).pipe(
            Effect.tap((answer) =>
              Effect.suspend(() => {
                if (answer.status === 409) refused += 1;
                return refused === 4 ? Deferred.succeed(gate, undefined) : Effect.void;
              }),
            ),
          ),
        { concurrency: 5 },
      );
      assert.strictEqual(runs, 1);
      assert.strictEqual(answers.filter((answer) => answer.status === 200).length, 1);
      assert.strictEqual(answers.filter((answer) => answer.status === 409).length, 4);
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("a slow endpoint keeps its key for as long as it runs", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      let runs = 0;
      const slow = Effect.gen(function* () {
        runs += 1;
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(finish);

        return HttpServerResponse.jsonUnsafe({ run: runs });
      });
      const request = () => requestOf("POST", "/api/v1/posts", { text: "slow" });

      const first = yield* Effect.forkChild(guarded(author, request(), slow));
      yield* Deferred.await(started);
      // Five minutes pass, well past the 60-second lease, in steps the renewal keeps up with.
      for (let step = 0; step < 30; step += 1) yield* TestClock.adjust("10 seconds");

      const meanwhile = yield* guarded(author, request(), counting(200).handler);
      assert.strictEqual(meanwhile.status, 409);
      assert.strictEqual(JSON.parse(textOf(meanwhile))._tag, "IdempotencyKeyInUse");

      yield* Deferred.succeed(finish, undefined);
      yield* Fiber.join(first);
      assert.strictEqual(runs, 1);
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("a lease no process renews lapses, and the same request then runs", () => {
    // The process that ran the first request died: it renews, completes and releases nothing.
    let dead = false;
    const layer = wrapped((store) => ({
      renew: (...args) => (dead ? Effect.void : store.renew(...args)),
      complete: (...args) => (dead ? Effect.void : store.complete(...args)),
      release: (...args) => (dead ? Effect.void : store.release(...args)),
    }));
    return Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const request = () => requestOf("POST", "/api/v1/posts", { text: "orphan" });
      yield* Effect.forkChild(
        guarded(
          author,
          request(),
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        ),
      );
      yield* Deferred.await(started);
      dead = true;

      yield* TestClock.adjust("30 seconds");
      assert.strictEqual((yield* guarded(author, request(), counting(200).handler)).status, 409);

      yield* TestClock.adjust("31 seconds");
      dead = false;
      const endpoint = counting(200);
      const after = yield* guarded(author, request(), endpoint.handler);
      assert.strictEqual(after.status, 200);
      assert.isUndefined(after.headers[replayHeader]);
      assert.strictEqual(endpoint.runs(), 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a first request that fails does not hold the key: the same one runs again", () =>
    Effect.gen(function* () {
      const request = () => requestOf("POST", "/api/v1/posts", { text: "retry" });
      let runs = 0;
      const flaky = (status: number) =>
        Effect.sync(() => {
          runs += 1;
          return HttpServerResponse.jsonUnsafe({ run: runs }, { status });
        });

      assert.strictEqual((yield* guarded(author, request(), flaky(500))).status, 500);
      assert.strictEqual((yield* guarded(author, request(), flaky(400))).status, 400);
      const failed = yield* guarded(author, request(), Effect.fail("synthetic failure")).pipe(
        Effect.flip,
      );
      assert.strictEqual(failed, "synthetic failure");

      const succeeded = yield* guarded(author, request(), flaky(200));
      assert.strictEqual(succeeded.status, 200);
      assert.isUndefined(succeeded.headers[replayHeader]);
      assert.strictEqual(runs, 3);
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect(
    "a request cut off before its answer holds its key for one lease, then the same one runs",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        // The endpoint's side effect, such as a call to a platform, counted on every run.
        let sideEffects = 0;
        const request = () => requestOf("POST", "/api/v1/posts", { text: "cut off" });
        const cutOff = yield* Effect.forkChild(
          guarded(
            author,
            request(),
            Effect.gen(function* () {
              sideEffects += 1;
              yield* Deferred.succeed(started, undefined);
              return yield* Effect.never;
            }),
          ),
        );
        yield* Deferred.await(started);
        // The lease was last renewed at 40 seconds, up to 100; the client gives up at 50.
        yield* TestClock.adjust("50 seconds");
        yield* Fiber.interrupt(cutOff);

        const handler = Effect.sync(() => {
          sideEffects += 1;
          return HttpServerResponse.jsonUnsafe({ run: sideEffects });
        });
        const during = yield* guarded(author, request(), handler);
        assert.strictEqual(during.status, 409);
        assert.strictEqual(JSON.parse(textOf(during))._tag, "IdempotencyKeyInUse");

        // Held one full lease from the interruption, past the last renewal's 100 seconds.
        yield* TestClock.adjust("59 seconds");
        const late = yield* guarded(author, request(), handler);
        assert.strictEqual(late.status, 409);
        assert.strictEqual(sideEffects, 1);

        yield* TestClock.adjust("2 seconds");
        const after = yield* guarded(author, request(), handler);
        assert.strictEqual(after.status, 200);
        assert.isUndefined(after.headers[replayHeader]);
        assert.strictEqual(sideEffects, 2);
      }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("never gives an answer to another workspace, member, key or set of permissions", () =>
    Effect.gen(function* () {
      const endpoint = counting(200);
      const body = { text: "shared key" };
      yield* guarded(author, requestOf("POST", "/api/v1/posts", body), endpoint.handler);

      const others: ReadonlyArray<Actor> = [
        member("ws-synthetic-other", ["post:create"], "user-synthetic-replay", apiKey),
        member("ws-synthetic-replay", ["post:create"], "user-synthetic-other", apiKey),
        member("ws-synthetic-replay", ["post:create"], "user-synthetic-replay", {
          _tag: "ApiKey",
          keyId: "key-synthetic-other",
        }),
        member("ws-synthetic-replay", ["post:read"], "user-synthetic-replay", apiKey),
      ];
      for (const other of others) {
        const answer = yield* guarded(
          other,
          requestOf("POST", "/api/v1/posts", body),
          endpoint.handler,
        );
        assert.isUndefined(answer.headers[replayHeader]);
      }
      // Each ran the endpoint, which judges whether it may.
      assert.strictEqual(endpoint.runs(), 1 + others.length);
    }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect(
    "a record that keeps no answer, as those from before answers were kept, runs the endpoint again",
    () =>
      Effect.gen(function* () {
        const endpoint = counting(200);
        const request = () => requestOf("POST", "/api/v1/posts", { text: "old" });
        yield* guarded(author, request(), endpoint.handler);
        const again = yield* guarded(author, request(), endpoint.handler);
        assert.strictEqual(again.status, 200);
        assert.isUndefined(again.headers[replayHeader]);
        assert.strictEqual(endpoint.runs(), 2);
        // Another payload is still refused.
        const other = yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { text: "new" }),
          endpoint.handler,
        );
        assert.strictEqual(other.status, 409);
      }).pipe(
        Effect.provide(
          wrapped((store) => ({
            complete: (scopeKey, token, until, _answer, answerUntil) =>
              store.complete(scopeKey, token, until, undefined, answerUntil),
          })),
        ),
      ),
  );

  it.effect("keeps no answer that is too large, sets a cookie or is not text", () =>
    Effect.gen(function* () {
      const { kept, layer } = spied();
      yield* Effect.gen(function* () {
        const large = counting(200, { padding: "x".repeat(maxStoredBodyBytes) });
        yield* guarded(author, requestOf("POST", "/api/v1/posts", { n: 1 }), large.handler);
        yield* guarded(author, requestOf("POST", "/api/v1/posts", { n: 1 }), large.handler);
        assert.strictEqual(large.runs(), 2);

        let cookieRuns = 0;
        const withCookie = Effect.sync(() => {
          cookieRuns += 1;
          return HttpServerResponse.jsonUnsafe({ ok: true }).pipe(
            HttpServerResponse.setCookieUnsafe("synthetic", "value"),
          );
        });
        yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { n: 2 }, { "idempotency-key": "key-cookie" }),
          withCookie,
        );
        yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { n: 2 }, { "idempotency-key": "key-cookie" }),
          withCookie,
        );
        assert.strictEqual(cookieRuns, 2);

        let binaryRuns = 0;
        const binary = Effect.sync(() => {
          binaryRuns += 1;
          return HttpServerResponse.uint8Array(new Uint8Array([0, 1, 2]), {
            contentType: "application/octet-stream",
          });
        });
        yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { n: 3 }, { "idempotency-key": "key-binary" }),
          binary,
        );
        yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { n: 3 }, { "idempotency-key": "key-binary" }),
          binary,
        );
        assert.strictEqual(binaryRuns, 2);
      }).pipe(Effect.provide(layer));
      assert.isTrue(kept.length >= 3);
      assert.isTrue(kept.every((answer) => answer === undefined));
    }),
  );

  describe("the endpoints that do not give their first answer back", () => {
    it("are the ones whose answers hold a secret, a one-time value or an expiring address, and those with keys of their own", () => {
      const ruleAt = (method: "POST" | "PATCH" | "GET", path: string) =>
        routeOf(requestOf(method, path, undefined)).rule;
      assert.strictEqual(ruleAt("POST", "/api/v1/webhooks"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/webhooks/wh1/rotate-secret"), "unguarded");
      assert.strictEqual(ruleAt("POST", "/api/v1/posts/bulk-import"), "unguarded");
      assert.strictEqual(ruleAt("POST", "/api/v1/connect-links"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/media"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/connect/mastodon"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/connect/mastodon/callback"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/connect/mastodon/accounts"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/connect/mastodon/secret"), "runsAgain");
      assert.strictEqual(ruleAt("POST", "/api/v1/ads/preview"), "runsAgain");
      assert.isUndefined(ruleAt("POST", "/api/v1/posts"));
      assert.isUndefined(ruleAt("PATCH", "/api/v1/webhooks/wh1"));
      assert.isUndefined(ruleAt("GET", "/api/v1/webhooks"));
    });

    const secretRoutes = [
      "/api/v1/webhooks",
      "/api/v1/connect-links",
      "/api/v1/media",
      "/api/v1/connect/mastodon",
      "/api/v1/connect/mastodon/callback",
      "/api/v1/connect/mastodon/accounts",
      "/api/v1/connect/mastodon/secret",
      "/api/v1/ads/preview",
    ];

    it.effect(
      "keep no answer, run again for the same payload, and still refuse another payload",
      () =>
        Effect.gen(function* () {
          const { kept, layer } = spied();
          yield* Effect.gen(function* () {
            for (const path of secretRoutes) {
              const endpoint = counting(200, { secret: "whsec_synthetic_never_kept" });
              const first = yield* guarded(
                author,
                requestOf("POST", path, { n: 1 }),
                endpoint.handler,
              );
              const again = yield* guarded(
                author,
                requestOf("POST", path, { n: 1 }),
                endpoint.handler,
              );
              const other = yield* guarded(
                author,
                requestOf("POST", path, { n: 2 }),
                endpoint.handler,
              );
              assert.strictEqual(first.status, 200, path);
              assert.strictEqual(again.status, 200, path);
              assert.isUndefined(again.headers[replayHeader], path);
              assert.strictEqual(JSON.parse(textOf(again)).run, 2, path);
              assert.strictEqual(other.status, 409, path);
              assert.strictEqual(JSON.parse(textOf(other))._tag, "IdempotencyKeyReused", path);
            }
          }).pipe(Effect.provide(layer));
          assert.isAbove(kept.length, 0);
          for (const answer of kept) assert.isUndefined(answer);
        }),
    );

    it.effect("bulk import and secret rotation keep nothing for the key", () =>
      Effect.gen(function* () {
        const { kept, layer } = spied();
        yield* Effect.gen(function* () {
          for (const path of ["/api/v1/posts/bulk-import", "/api/v1/webhooks/wh1/rotate-secret"]) {
            const endpoint = counting(200, { secret: "whsec_synthetic_rotated" });
            yield* guarded(author, requestOf("POST", path, { n: 1 }), endpoint.handler);
            const again = yield* guarded(
              author,
              requestOf("POST", path, { n: 1 }),
              endpoint.handler,
            );
            const other = yield* guarded(
              author,
              requestOf("POST", path, { n: 2 }),
              endpoint.handler,
            );
            assert.isUndefined(again.headers[replayHeader], path);
            assert.strictEqual(other.status, 200, path);
            assert.strictEqual(endpoint.runs(), 3, path);
          }
        }).pipe(Effect.provide(layer));
        assert.deepStrictEqual(kept, []);
      }),
    );

    it.effect(
      "validateOnly previews, multipart bodies, reads and callers who are not members are not guarded",
      () =>
        Effect.gen(function* () {
          const { kept, layer } = spied();
          yield* Effect.gen(function* () {
            const cases: ReadonlyArray<
              readonly [string, Actor, () => HttpServerRequest.HttpServerRequest]
            > = [
              [
                "validateOnly",
                author,
                () => requestOf("POST", "/api/v1/ads/boost", { validateOnly: true, n: 1 }),
              ],
              [
                "multipart",
                author,
                () =>
                  requestOf(
                    "POST",
                    "/api/v1/posts",
                    { n: 1 },
                    {
                      "content-type": "multipart/form-data; boundary=synthetic",
                    },
                  ),
              ],
              ["read", author, () => requestOf("GET", "/api/v1/posts", undefined)],
              [
                "staff",
                staff("staff-synthetic-1"),
                () => requestOf("POST", "/api/v1/posts", { n: 1 }),
              ],
            ];
            for (const [name, actor, request] of cases) {
              const endpoint = counting(200);
              yield* guarded(actor, request(), endpoint.handler);
              const again = yield* guarded(actor, request(), endpoint.handler);
              assert.isUndefined(again.headers[replayHeader], name);
              assert.strictEqual(endpoint.runs(), 2, name);
            }
            // A boost that is no preview is guarded, and given back.
            const boost = counting(200);
            yield* guarded(author, requestOf("POST", "/api/v1/ads/boost", { n: 1 }), boost.handler);
            const again = yield* guarded(
              author,
              requestOf("POST", "/api/v1/ads/boost", { n: 1 }),
              boost.handler,
            );
            assert.strictEqual(again.headers[replayHeader], "true");
            assert.strictEqual(boost.runs(), 1);
          }).pipe(Effect.provide(layer));
          assert.strictEqual(kept.length, 1);
        }),
    );
  });

  it.effect(
    "the answer goes after a day, the record after 30, and a deleted workspace loses its records",
    () =>
      Effect.gen(function* () {
        const store = yield* IdempotencyKeys;
        const endpoint = counting(200);
        const request = () => requestOf("POST", "/api/v1/posts", { text: "purge" });
        yield* guarded(author, request(), endpoint.handler);
        const initialMillis = yield* Clock.currentTimeMillis;
        const initialPurged = yield* store.purge(dateAt(initialMillis));
        assert.strictEqual(initialPurged, 0);
        yield* TestClock.adjust("25 hours");
        const afterOneDayMillis = yield* Clock.currentTimeMillis;
        const afterOneDayPurged = yield* store.purge(dateAt(afterOneDayMillis));
        assert.strictEqual(afterOneDayPurged, 0);
        const after = yield* guarded(author, request(), endpoint.handler);
        assert.isUndefined(after.headers[replayHeader]);
        assert.strictEqual(endpoint.runs(), 2);
        // Another payload under the key is still refused, a day on.
        const other = yield* guarded(
          author,
          requestOf("POST", "/api/v1/posts", { text: "another" }),
          endpoint.handler,
        );
        assert.strictEqual(JSON.parse(textOf(other))._tag, "IdempotencyKeyReused");

        yield* TestClock.adjust("30 days");
        const afterThirtyDaysMillis = yield* Clock.currentTimeMillis;
        const afterThirtyDaysPurged = yield* store.purge(dateAt(afterThirtyDaysMillis));
        assert.strictEqual(afterThirtyDaysPurged, 1);
        yield* guarded(author, request(), endpoint.handler);
        assert.strictEqual(endpoint.runs(), 3);

        yield* store.removeWorkspace("ws-synthetic-replay");
        const erased = yield* guarded(author, request(), endpoint.handler);
        assert.isUndefined(erased.headers[replayHeader]);
        assert.strictEqual(endpoint.runs(), 4);
      }).pipe(Effect.provide(MemoryIdempotencyKeys)),
  );

  it.effect("a renewal that fails once is tried again, and the key stays held", () => {
    let renewals = 0;
    const layer = wrapped((store) => ({
      renew: (...args) => {
        renewals += 1;
        return renewals === 2 ? Effect.die("synthetic database blip") : store.renew(...args);
      },
    }));
    return Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const request = () => requestOf("POST", "/api/v1/posts", { text: "blip" });
      const first = yield* Effect.forkChild(
        guarded(
          author,
          request(),
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(finish)),
            Effect.as(HttpServerResponse.jsonUnsafe({ first: true })),
          ),
        ),
      );
      yield* Deferred.await(started);
      for (let step = 0; step < 9; step += 1) yield* TestClock.adjust("10 seconds");

      const meanwhile = yield* guarded(author, request(), counting(200).handler);
      assert.strictEqual(JSON.parse(textOf(meanwhile))._tag, "IdempotencyKeyInUse");
      assert.isAtLeast(renewals, 4);

      yield* Deferred.succeed(finish, undefined);
      assert.strictEqual((yield* Fiber.join(first)).status, 200);
    }).pipe(Effect.provide(layer));
  });

  it.effect("a record the store fails to write leaves the endpoint's own answer", () =>
    Effect.gen(function* () {
      const endpoint = counting(201);
      const answer = yield* guarded(
        author,
        requestOf("POST", "/api/v1/posts", { text: "kept?" }),
        endpoint.handler,
      );
      assert.strictEqual(answer.status, 201);
      assert.strictEqual(JSON.parse(textOf(answer)).run, 1);
      const failed = yield* guarded(
        author,
        requestOf("POST", "/api/v1/posts", { text: "failed" }, { "idempotency-key": "key-2" }),
        counting(500).handler,
      );
      assert.strictEqual(failed.status, 500);
    }).pipe(
      Effect.provide(
        wrapped(() => ({
          complete: () => Effect.die("synthetic database failure"),
          release: () => Effect.die("synthetic database failure"),
        })),
      ),
    ),
  );
});
