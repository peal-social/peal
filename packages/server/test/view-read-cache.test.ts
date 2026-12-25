import * as DomainDurableObjects from "@alchemy.run/domain/DurableObjects";
import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import {
  ApiKeyId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { makeInputGate } from "alchemy/Workers/InputGate";
import type { ObjectImpl, ObjectStorage, Stub } from "alchemy/Workers/ObjectHost";
import { callOnce, ObjectState } from "alchemy/Workers/ObjectHost";
import { storageCallbacks } from "alchemy/Workers/StorageCallbacks";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import {
  etagOfSnapshot,
  makeViewByteLru,
  matchesIfNoneMatch,
  MaxViewReadCacheBytes,
} from "../src/http/ViewReadCache.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
  PealDomainLayer,
} from "../src/runtime/PealRuntime.ts";
import {
  invalidatePostgresObjectCacheForWorkspace,
  makeSnapshotMemo,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const wsA = WorkspaceId.make("ws_view_cache_a");
const wsB = WorkspaceId.make("ws_view_cache_b");
const ownerA = UserId.make("usr_view_cache_owner_a");
const ownerB = UserId.make("usr_view_cache_owner_b");
const revocableKeyId = ApiKeyId.make("key_view_cache_revocable");

const CommandReceiptSchema = Schema.Struct({
  stream: Schema.String,
  version: Schema.Finite,
});

const ErrorTagSchema = Schema.Struct({
  _tag: Schema.String,
});

const PostsViewSchema = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      previewText: Schema.String,
      status: Schema.String,
    }),
  ),
});

const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const encodeJsonUnknown = Schema.encodeEffect(JsonUnknownSchema);
const decodeJsonUnknown = Schema.decodeEffect(JsonUnknownSchema);
const isString = Schema.is(Schema.String);

const compareAsc = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const compareDesc = (left: string, right: string): number => {
  if (left < right) return 1;
  if (left > right) return -1;
  return 0;
};

const isCallableMethod = (
  value: unknown,
): value is (...args: readonly unknown[]) => Effect.Effect<unknown> => typeof value === "function";

const makeServerFixture = (options?: { readonly maxViewReadCacheBytes?: number }) => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const infra = Layer.mergeAll(
    AuthServiceMemory,
    MailerMemory,
    PostHogServiceMemory,
    ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
    ...(options?.maxViewReadCacheBytes === undefined
      ? []
      : [Layer.succeed(MaxViewReadCacheBytes, options.maxViewReadCacheBytes)]),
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
        role: "owner",
        secondFactor: true,
        token: "owner_a_token",
        userId: ownerA,
        workspaceId: wsA,
      });
      yield* auth.registerSession({
        role: "owner",
        secondFactor: true,
        token: "owner_b_token",
        userId: ownerB,
        workspaceId: wsB,
      });
      yield* auth.registerApiKey({
        apiKeyId: revocableKeyId,
        revoked: false,
        role: "editor",
        scopes: ["workspace:read", "workspace:write"],
        secret: "revocable_key_token",
        userId: ownerA,
        workspaceId: wsA,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_ads_only"),
        revoked: false,
        role: "editor",
        scopes: ["ads:read"],
        secret: "ads_only_token",
        userId: ownerA,
        workspaceId: wsA,
      });
      yield* auth.registerApiKey({
        apiKeyId: ApiKeyId.make("key_read_only"),
        revoked: false,
        role: "owner",
        scopes: ["workspace:read"],
        secret: "read_only_token",
        userId: ownerA,
        workspaceId: wsA,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  const routesLayer = Layer.mergeAll(PealServerRoutes, seedTokens).pipe(
    Layer.provide(runtimeWithAuth),
  );

  return { routesLayer, runtimeWithAuth, seedTokens };
};

const createWorkspaceAndPost = (
  handler: (request: Request) => Promise<Response>,
  workspaceId: WorkspaceId,
  postId: string,
  text: string,
  token: string,
  createWorkspace = false,
) =>
  Effect.gen(function* () {
    if (createWorkspace) {
      const wsRes = yield* Effect.promise(() =>
        handler(
          new Request("https://api.peal.example/v1/CreateWorkspace", {
            body: JSON.stringify({
              consistency: "strong",
              input: {
                name: "Cache Test Studio",
                ownerId: ownerA,
                slug: "cache-test-studio",
                timeZone: "Europe/Paris",
                workspaceId,
              },
            }),
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            method: "POST",
          }),
        ),
      );
      expect(wsRes.status).toBe(200);
    }

    const postRes = yield* Effect.promise(() =>
      handler(
        new Request("https://api.peal.example/v1/CreatePost", {
          body: JSON.stringify({
            consistency: "strong",
            input: {
              idempotencyKey: `idem_${postId}`,
              parts: [{ mediaIds: [], text }],
              postId,
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "soc_cache_li_1",
                  targetId: "tgt_cache_1",
                },
              ],
              workspaceId,
            },
          }),
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          method: "POST",
        }),
      ),
    );
    expect(postRes.status).toBe(200);
    const receiptRaw = yield* Effect.promise(() => postRes.json());

    return Schema.decodeUnknownSync(CommandReceiptSchema)(receiptRaw);
  });

/**
 * In-memory DurableObjects host whose `storage.get("snapshot")` uses `makeSnapshotMemo(true)`,
 * deeply freezing every memoized snapshot object. Any in-place mutation anywhere in
 * `@alchemy.run/domain` or Peal during reads, writes, folds, or watches throws `TypeError`.
 */
const makeFrozenSnapshotPlatform = () => {
  let snapshotDecodeCount = 0;

  const layer = Layer.unwrap(
    Effect.gen(function* () {
      const runtimeScope = yield* Scope.Scope;
      const classes = new Map<string, ObjectImpl>();
      const instances = new Map<
        string,
        Record<string, (...args: readonly unknown[]) => Effect.Effect<unknown>>
      >();

      const makeFrozenStorage = (): ObjectStorage => {
        const kv = new Map<string, string>();
        const memo = makeSnapshotMemo(true);

        const get = <T>(key: string): Effect.Effect<T | undefined> =>
          Effect.gen(function* () {
            const raw = kv.get(key);
            if (raw === undefined) {
              return undefined;
            }
            if (key === "snapshot") {
              return yield* memo.read<T>(raw, (text) => {
                snapshotDecodeCount += 1;

                return callOnce<T>(decodeJsonUnknown(text));
              });
            }

            return yield* callOnce<T>(decodeJsonUnknown(raw));
          });

        function put<T>(key: string, value: T): Effect.Effect<void>;
        function put<T>(entries: Record<string, T>): Effect.Effect<void>;
        function put<T>(keyOrEntries: string | Record<string, T>, value?: T): Effect.Effect<void> {
          return Effect.gen(function* () {
            const pairs: ReadonlyArray<readonly [string, T | undefined]> = isString(keyOrEntries)
              ? [[keyOrEntries, value]]
              : Object.entries(keyOrEntries);
            for (const [k, v] of pairs) {
              if (k === "snapshot") {
                memo.clear();
              }
              const encoded = yield* encodeJsonUnknown(v ?? null).pipe(Effect.orDie);
              kv.set(k, encoded);
            }
          });
        }

        function del(key: string): Effect.Effect<boolean>;
        function del(keys: ReadonlyArray<string>): Effect.Effect<number>;
        function del(keyOrKeys: string | ReadonlyArray<string>): Effect.Effect<boolean | number> {
          return Effect.sync(() => {
            if (isString(keyOrKeys)) {
              if (keyOrKeys === "snapshot") {
                memo.clear();
              }
              return kv.delete(keyOrKeys);
            }
            let removed = 0;
            for (const key of keyOrKeys) {
              if (key === "snapshot") {
                memo.clear();
              }
              if (kv.delete(key)) {
                removed += 1;
              }
            }
            return removed;
          });
        }

        const list = <T>(
          options: {
            readonly end?: string;
            readonly limit?: number;
            readonly prefix?: string;
            readonly reverse?: boolean;
            readonly start?: string;
            readonly startAfter?: string;
          } = {},
        ): Effect.Effect<Map<string, T>> =>
          Effect.gen(function* () {
            const matched: string[] = [];
            for (const key of kv.keys()) {
              if (options.prefix !== undefined && !key.startsWith(options.prefix)) continue;
              if (options.start !== undefined && key < options.start) continue;
              if (options.startAfter !== undefined && key <= options.startAfter) continue;
              if (options.end !== undefined && key >= options.end) continue;
              matched.push(key);
            }
            matched.sort(options.reverse === true ? compareDesc : compareAsc);
            const keys = options.limit === undefined ? matched : matched.slice(0, options.limit);
            const result = new Map<string, T>();
            for (const key of keys) {
              const raw = kv.get(key);
              if (raw !== undefined) {
                const decoded = yield* callOnce<T>(decodeJsonUnknown(raw));
                result.set(key, decoded);
              }
            }

            return result;
          });

        return {
          delete: del,
          get,
          list,
          put,
          transaction: (effect) => effect,
        };
      };

      const getOrStart = (classKey: string, key: string) =>
        Effect.gen(function* () {
          const fullId = `${classKey}/${key}`;
          const existing = instances.get(fullId);
          if (existing !== undefined) {
            return existing;
          }
          const impl = classes.get(classKey);
          if (impl === undefined) {
            return yield* Effect.die(new Error(`Unknown class ${classKey}`));
          }
          const gate = yield* makeInputGate;
          const storage = makeFrozenStorage();
          let alarmFiber: Fiber.Fiber<void, never> | undefined;
          let fireCallbacks: Effect.Effect<void> = Effect.void;
          const callbacks = storageCallbacks(storage, {
            get: storage.get<number>("~alarm").pipe(Effect.map((at) => at ?? null)),
            set: (at) =>
              Effect.gen(function* () {
                yield* storage.put("~alarm", at);
                if (alarmFiber !== undefined) {
                  yield* Fiber.interrupt(alarmFiber);
                }
                const delayMs = Math.max(0, at - Date.now());
                alarmFiber = yield* Effect.forkIn(
                  Effect.sleep(Duration.millis(delayMs)).pipe(
                    Effect.andThen(
                      gate.call(
                        storage
                          .delete("~alarm")
                          .pipe(Effect.andThen(Effect.suspend(() => fireCallbacks))),
                      ),
                    ),
                    Effect.ignore,
                  ),
                  runtimeScope,
                );
              }),
          });
          fireCallbacks = callbacks.fire;
          const record = yield* impl.pipe(
            Effect.provideService(ObjectState, {
              exclusive: (eff) => gate.exclusive(eff),
              storage,
              waitUntil: (eff) => Effect.forkIn(eff, runtimeScope).pipe(Effect.asVoid),
            }),
            Effect.provideService(RuntimeContext, {
              Type: "Peal.FrozenSnapshotTestObject",
              env: {},
              get: <T>() => Effect.succeed<T | undefined>(undefined),
              id: fullId,
              set: (key: string) => Effect.succeed(key),
            }),
            Effect.provide(callbacks.callbacks),
            Effect.provideService(Scope.Scope, runtimeScope),
          );
          const methods: Record<string, (...args: readonly unknown[]) => Effect.Effect<unknown>> =
            {};
          for (const [name, fn] of Object.entries(record)) {
            if (isCallableMethod(fn)) {
              methods[name] = (...args) => gate.call(fn(...args));
            }
          }
          instances.set(fullId, methods);

          return methods;
        });

      const makeNamespace = (classKey: string) => ({
        getByName: (key: string): Stub =>
          new Proxy<Stub>(
            {},
            {
              get: (_target, prop) => {
                if (!isString(prop)) {
                  return undefined;
                }

                return (...args: readonly unknown[]) =>
                  Effect.flatMap(getOrStart(classKey, key), (methods) => {
                    const fn = methods[prop];

                    return fn === undefined
                      ? Effect.die(new Error(`Missing method ${prop}`))
                      : fn(...args);
                  });
              },
            },
          ),
      });

      const host: DomainDurableObjects.Host = {
        claimKey: DomainDurableObjects.runtimeClaim("Peal.FrozenSnapshotTest"),
        declare: ({ modelName }, cls, impl) =>
          Effect.sync(() => {
            const classKey = DomainDurableObjects.className(modelName, cls);
            classes.set(classKey, impl);

            return makeNamespace(classKey);
          }),
        lookup: ({ modelName }, cls) =>
          makeNamespace(DomainDurableObjects.className(modelName, cls)),
      };

      return DomainDurableObjects.makePlatform(host, { retention: false }).pipe(
        Layer.provideMerge(SecureRandom.layerWebCrypto),
      );
    }),
  );

  return {
    getSnapshotDecodeCount: () => snapshotDecodeCount,
    layer,
  };
};

describe("HTTP view byte cache, ETag 304, security isolation, and WeakRef snapshot memo", () => {
  it.live(
    "returns byte-identical GET /v1/WorkspacePosts/{ws} on miss and hit, supports ETag / If-None-Match 304, and invalidates immediately on write",
    () =>
      Effect.gen(function* () {
        const { routesLayer } = makeServerFixture();
        const { dispose, handler } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const receipt1 = yield* createWorkspaceAndPost(
          handler,
          wsA,
          "post_cache_1",
          "First synthetic post for view byte cache",
          "owner_a_token",
          true,
        );

        // Reference uncached response via `?stream=&version=` (bypasses the byte cache).
        const uncachedRes = yield* Effect.promise(() =>
          handler(
            new Request(
              `https://api.peal.example/v1/WorkspacePosts/${wsA}?stream=${encodeURIComponent(receipt1.stream)}&version=${String(receipt1.version)}`,
              { headers: { authorization: "Bearer owner_a_token" } },
            ),
          ),
        );
        expect(uncachedRes.status).toBe(200);
        expect(uncachedRes.headers.get("cache-control")).toBe("private, no-store");
        const uncachedBody = yield* Effect.promise(() => uncachedRes.text());

        // Cold cache miss -> 200 with ETag and byte-identical body.
        const missRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(missRes.status).toBe(200);
        expect(missRes.headers.get("cache-control")).toBe("private, no-store");
        expect(missRes.headers.get("content-type")).toContain("application/json");
        const etag1 = missRes.headers.get("etag");
        expect(etag1).not.toBeNull();
        const missBody = yield* Effect.promise(() => missRes.text());
        expect(missBody).toBe(uncachedBody);

        // Warm cache hit -> 200 with exact same ETag and byte-identical body.
        const hitRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(hitRes.status).toBe(200);
        expect(hitRes.headers.get("cache-control")).toBe("private, no-store");
        expect(hitRes.headers.get("etag")).toBe(etag1);
        const hitBody = yield* Effect.promise(() => hitRes.text());
        expect(hitBody).toBe(uncachedBody);

        // Conditional GET with exact ETag, weak ETag, comma list, and wildcard -> 304 empty body.
        for (const ifNoneMatch of [
          etag1 ?? "",
          `W/${etag1 ?? ""}`,
          `"v0-0-0-0", ${etag1 ?? ""}`,
          "*",
        ]) {
          const notModRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
                headers: {
                  authorization: "Bearer owner_a_token",
                  "if-none-match": ifNoneMatch,
                },
              }),
            ),
          );
          expect(notModRes.status).toBe(304);
          expect(notModRes.headers.get("etag")).toBe(etag1);
          expect(notModRes.headers.get("cache-control")).toBe("private, no-store");
          const notModBody = yield* Effect.promise(() => notModRes.text());
          expect(notModBody).toBe("");
        }

        // Write a second post -> old ETag MUST return 200 with updated body and a new ETag!
        yield* createWorkspaceAndPost(
          handler,
          wsA,
          "post_cache_2",
          "Second synthetic post invalidates cache",
          "owner_a_token",
        );

        const afterWriteRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: {
                authorization: "Bearer owner_a_token",
                "if-none-match": etag1 ?? "",
              },
            }),
          ),
        );
        expect(afterWriteRes.status).toBe(200);
        const etag2 = afterWriteRes.headers.get("etag");
        expect(etag2).not.toBeNull();
        expect(etag2).not.toBe(etag1);
        const afterWriteJson = yield* Effect.promise(() => afterWriteRes.json());
        const parsedAfterWrite = Schema.decodeUnknownSync(PostsViewSchema)(afterWriteJson);
        expect(parsedAfterWrite.posts["post_cache_1"]?.status).toBe("draft");
        expect(parsedAfterWrite.posts["post_cache_2"]?.status).toBe("draft");

        // Workspace erasure invalidator clears cache entries cleanly without breaking subsequent reads.
        yield* invalidatePostgresObjectCacheForWorkspace(wsA);
        const afterInvalidationRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(afterInvalidationRes.status).toBe(200);
        expect(afterInvalidationRes.headers.get("etag")).toBe(etag2);
      }).pipe(Effect.scoped),
  );

  it.live(
    "enforces auth, API key revocation, workspace isolation, and scope checks BEFORE touching a hot cache",
    () =>
      Effect.gen(function* () {
        const { runtimeWithAuth, seedTokens } = makeServerFixture();
        const context = yield* Layer.build(Layer.mergeAll(runtimeWithAuth, seedTokens));
        const auth = yield* AuthService.pipe(Effect.provide(context));
        const { dispose, handler } = HttpRouter.toWebHandler(
          PealServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createWorkspaceAndPost(
          handler,
          wsA,
          "post_sec_1",
          "Sensitive workspace A content",
          "owner_a_token",
          true,
        );

        // Warm both WorkspacePosts and WorkspaceWebhooks caches for wsA using valid credentials.
        const warmPosts = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer revocable_key_token" },
            }),
          ),
        );
        expect(warmPosts.status).toBe(200);
        const hotEtag = warmPosts.headers.get("etag") ?? "";

        const warmWebhooks = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspaceWebhooks/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(warmWebhooks.status).toBe(200);

        // 1. Missing auth on hot cache (even with matching If-None-Match) -> 401 NotSignedIn.
        const unauthRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { "if-none-match": hotEtag },
            }),
          ),
        );
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.headers.get("cache-control")).toBe("private, no-store");
        const unauthJson = yield* Effect.promise(() => unauthRes.json());
        expect(Schema.decodeUnknownSync(ErrorTagSchema)(unauthJson)._tag).toBe("NotSignedIn");

        // 2. Revoke API key while cache is hot -> immediately returns 401 NotSignedIn (never 200 or 304!).
        yield* auth.revokeApiKey(wsA, revocableKeyId);
        const revokedRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: {
                authorization: "Bearer revocable_key_token",
                "if-none-match": hotEtag,
              },
            }),
          ),
        );
        expect(revokedRes.status).toBe(401);
        const revokedJson = yield* Effect.promise(() => revokedRes.json());
        expect(Schema.decodeUnknownSync(ErrorTagSchema)(revokedJson)._tag).toBe("NotSignedIn");

        // 3. Cross-workspace caller (owner of wsB) on hot cache -> 403 Forbidden.
        const crossWsRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: {
                authorization: "Bearer owner_b_token",
                "if-none-match": hotEtag,
              },
            }),
          ),
        );
        expect(crossWsRes.status).toBe(403);
        const crossWsJson = yield* Effect.promise(() => crossWsRes.json());
        expect(Schema.decodeUnknownSync(ErrorTagSchema)(crossWsJson)._tag).toBe("Forbidden");

        // 4. Token lacking workspace:read scope (ads:read only) -> 403 Forbidden on hot WorkspacePosts.
        const missingScopeRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer ads_only_token" },
            }),
          ),
        );
        expect(missingScopeRes.status).toBe(403);
        const missingScopeJson = yield* Effect.promise(() => missingScopeRes.json());
        expect(Schema.decodeUnknownSync(ErrorTagSchema)(missingScopeJson)._tag).toBe("Forbidden");

        // 5. Token with workspace:read (lacking workspace:write) -> 403 Forbidden on hot WorkspaceWebhooks.
        const webhooksScopeRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspaceWebhooks/${wsA}`, {
              headers: { authorization: "Bearer read_only_token" },
            }),
          ),
        );
        expect(webhooksScopeRes.status).toBe(403);
        const webhooksScopeJson = yield* Effect.promise(() => webhooksScopeRes.json());
        expect(Schema.decodeUnknownSync(ErrorTagSchema)(webhooksScopeJson)._tag).toBe("Forbidden");
      }).pipe(Effect.scoped),
  );

  it.live(
    "bypasses byte cache for ?stream=&version= consistency queries and malformed query/key parameters",
    () =>
      Effect.gen(function* () {
        const { routesLayer } = makeServerFixture();
        const { dispose, handler } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createWorkspaceAndPost(
          handler,
          wsA,
          "post_q_1",
          "Initial post",
          "owner_a_token",
          true,
        );

        // Warm the cache at version 1.
        const warmRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(warmRes.status).toBe(200);
        const oldEtag = warmRes.headers.get("etag") ?? "";

        // Create a second post without strong consistency and read with ?stream=&version= receipt.
        const asyncPostRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/v1/CreatePost", {
              body: JSON.stringify({
                input: {
                  idempotencyKey: "idem_post_q_2",
                  parts: [{ mediaIds: [], text: "Consistent follow-up post" }],
                  postId: "post_q_2",
                  targets: [
                    {
                      platform: "linkedin",
                      socialAccountId: "soc_cache_li_1",
                      targetId: "tgt_cache_2",
                    },
                  ],
                  workspaceId: wsA,
                },
              }),
              headers: {
                authorization: "Bearer owner_a_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(asyncPostRes.status).toBe(200);
        const asyncPostJson = yield* Effect.promise(() => asyncPostRes.json());
        const receipt = Schema.decodeUnknownSync(CommandReceiptSchema)(asyncPostJson);

        // Even if the client sends the old ETag alongside ?stream=&version=, it bypasses the cache
        // and waits for consistency, returning 200 with the fresh post.
        const consistentRes = yield* Effect.promise(() =>
          handler(
            new Request(
              `https://api.peal.example/v1/WorkspacePosts/${wsA}?stream=${encodeURIComponent(receipt.stream)}&version=${String(receipt.version)}`,
              {
                headers: {
                  authorization: "Bearer owner_a_token",
                  "if-none-match": oldEtag,
                },
              },
            ),
          ),
        );
        expect(consistentRes.status).toBe(200);
        expect(consistentRes.headers.get("cache-control")).toBe("private, no-store");
        const consistentJson = yield* Effect.promise(() => consistentRes.json());
        const consistentView = Schema.decodeUnknownSync(PostsViewSchema)(consistentJson);
        expect(consistentView.posts["post_q_2"]?.previewText).toContain("Consistent follow-up");

        // Partial ?stream= without version -> standard 400 Bad Request from AtLeastQuery filter.
        const partialQueryRes = yield* Effect.promise(() =>
          handler(
            new Request(
              `https://api.peal.example/v1/WorkspacePosts/${wsA}?stream=${encodeURIComponent(receipt.stream)}`,
              { headers: { authorization: "Bearer owner_a_token" } },
            ),
          ),
        );
        expect(partialQueryRes.status).toBe(400);

        // Invalid workspace key -> standard 400 Bad Request from WorkspaceId schema.
        const badKeyRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/v1/WorkspacePosts/invalid..ws", {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(badKeyRes.status).toBe(400);
      }).pipe(Effect.scoped),
  );

  it("enforces strict byte and entry bounds with LRU eviction in makeViewByteLru", () => {
    const lru = makeViewByteLru(100, 3);
    const makeEntry = (ws: string, version: number, size: number) => ({
      body: new Uint8Array(size),
      byteLength: size,
      etag: etagOfSnapshot({ seq: 0, state: {}, version }),
      generation: 0,
      hasState: true,
      seq: 0,
      version,
      workspaceKey: ws,
    });

    const snap = (version: number) => ({ generation: 0, seq: 0, state: {}, version });

    // Oversized single entry (> maxBytes) is never cached.
    expect(lru.set("WorkspacePosts\0ws_huge", makeEntry("ws_huge", 1, 101))).toBe(false);
    expect(lru.stats().bytes).toBe(0);
    expect(lru.stats().entries).toBe(0);

    // Insert A (40B) and B (40B) -> 80B total.
    expect(lru.set("WorkspacePosts\0ws_a", makeEntry("ws_a", 1, 40))).toBe(true);
    expect(lru.set("WorkspacePosts\0ws_b", makeEntry("ws_b", 1, 40))).toBe(true);
    expect(lru.stats().bytes).toBe(80);

    // Touch A so B becomes LRU.
    expect(lru.get("WorkspacePosts\0ws_a", snap(1))?.byteLength).toBe(40);

    // Insert C (40B) -> total would be 120B > 100B -> evicts B, keeps A + C (80B).
    expect(lru.set("WorkspacePosts\0ws_c", makeEntry("ws_c", 1, 40))).toBe(true);
    expect(lru.stats().bytes).toBe(80);
    expect(lru.get("WorkspacePosts\0ws_b", snap(1))).toBeUndefined();
    expect(lru.get("WorkspacePosts\0ws_a", snap(1))?.byteLength).toBe(40);
    expect(lru.get("WorkspacePosts\0ws_c", snap(1))?.byteLength).toBe(40);

    // Stale version lookup misses.
    expect(lru.get("WorkspacePosts\0ws_a", snap(2))).toBeUndefined();

    // Updating A to version 2 replaces bytes without leaking old entry's size.
    expect(lru.set("WorkspacePosts\0ws_a", makeEntry("ws_a", 2, 50))).toBe(true);
    expect(lru.stats().bytes).toBe(90);
    expect(lru.stats().entries).toBe(2);

    // Invalidate workspace A drops only A.
    lru.invalidateWorkspace("ws_a");
    expect(lru.stats().bytes).toBe(40);
    expect(lru.stats().entries).toBe(1);
    expect(lru.get("WorkspacePosts\0ws_c", snap(1))?.byteLength).toBe(40);

    // RFC 9110 If-None-Match matching cases.
    expect(matchesIfNoneMatch(undefined, '"v0-1-0-1"')).toBe(false);
    expect(matchesIfNoneMatch('"v0-1-0-1"', '"v0-1-0-1"')).toBe(true);
    expect(matchesIfNoneMatch('W/"v0-1-0-1"', '"v0-1-0-1"')).toBe(true);
    expect(matchesIfNoneMatch('"v0-0-0-0", W/"v0-1-0-1"', '"v0-1-0-1"')).toBe(true);
    expect(matchesIfNoneMatch("*", '"v0-1-0-1"')).toBe(true);
    expect(matchesIfNoneMatch('"v0-2-0-1"', '"v0-1-0-1"')).toBe(false);
  });

  it.live(
    "still serves full responses and 304s cleanly when response exceeds MaxViewReadCacheBytes",
    () =>
      Effect.gen(function* () {
        const { routesLayer } = makeServerFixture({ maxViewReadCacheBytes: 16 });
        const { dispose, handler } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createWorkspaceAndPost(
          handler,
          wsA,
          "post_tiny_cap",
          "Response body larger than 16 bytes",
          "owner_a_token",
          true,
        );

        const res1 = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token" },
            }),
          ),
        );
        expect(res1.status).toBe(200);
        const etag = res1.headers.get("etag") ?? "";
        expect(etag.length).toBeGreaterThan(0);
        const res1Json = yield* Effect.promise(() => res1.json());
        const body = Schema.decodeUnknownSync(PostsViewSchema)(res1Json);
        expect(body.posts["post_tiny_cap"]?.status).toBe("draft");

        const res304 = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspacePosts/${wsA}`, {
              headers: { authorization: "Bearer owner_a_token", "if-none-match": etag },
            }),
          ),
        );
        expect(res304.status).toBe(304);
      }).pipe(Effect.scoped),
  );

  it.live("memoizes parsed snapshots with WeakRef and re-parses when raw text changes", () =>
    Effect.gen(function* () {
      const memo = makeSnapshotMemo(true);
      let parses = 0;
      const parse = (raw: string) =>
        Effect.sync(() => {
          parses += 1;
        }).pipe(Effect.andThen(callOnce<{ readonly version: number }>(decodeJsonUnknown(raw))));

      const raw1 = JSON.stringify({ state: { posts: { p1: { status: "draft" } } }, version: 1 });
      const first = yield* memo.read(raw1, parse);
      const second = yield* memo.read(raw1, parse);

      expect(parses).toBe(1);
      expect(second).toBe(first);
      expect(Object.isFrozen(first)).toBe(true);

      const raw2 = JSON.stringify({
        state: { posts: { p1: { status: "scheduled" } } },
        version: 2,
      });
      const third = yield* memo.read(raw2, parse);
      expect(parses).toBe(2);
      expect(third.version).toBe(2);

      memo.clear();
      const fourth = yield* memo.read(raw2, parse);
      expect(parses).toBe(3);
      expect(fourth.version).toBe(2);
    }),
  );

  it.live(
    "passes full read, write, fold, update, schedule, cancel, and watch lifecycle against deeply frozen memoized snapshots",
    () =>
      Effect.gen(function* () {
        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory();
        const infra = Layer.mergeAll(
          AuthServiceMemory,
          MailerMemory,
          PostHogServiceMemory,
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
          }),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(infra));

        const frozenPlatform = makeFrozenSnapshotPlatform();
        const runtimeLayer = PealDomainLayer.pipe(
          Layer.provide(frozenPlatform.layer),
          Layer.provide(externals),
        );
        const shared = Layer.mergeAll(infra, externals, runtimeLayer);
        const context = yield* Layer.build(shared);

        const auth = yield* AuthService.pipe(Effect.provide(context));
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "frozen_owner_token",
          userId: ownerA,
          workspaceId: wsA,
        });

        const client = yield* PealApi.Client.pipe(Effect.provide(context));
        const headers = { authorization: "Bearer frozen_owner_token" };
        const postId = PostId.make("post_frozen_1");
        const socialAccountId = SocialAccountId.make("soc_frozen_1");

        const targetId = PostTargetId.make("tgt_frozen_1");
        const atLeastOf = (receipt: { readonly stream: string; readonly version: number }) => ({
          stream: receipt.stream,
          version: receipt.version,
        });

        // 1. Create workspace and post (initial write -> snapshot v1).
        yield* client.CreateWorkspace(
          {
            name: "Frozen Snapshot Lab",
            ownerId: ownerA,
            slug: "frozen-snapshot-lab",
            timeZone: TimeZone.make("Europe/Paris"),
            workspaceId: wsA,
          },
          { consistency: "strong", headers },
        );
        const createReceipt = yield* client.CreatePost(
          {
            idempotencyKey: "idem_post_frozen_1",
            parts: [{ mediaIds: [], text: "Initial immutable snapshot post" }],
            postId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId,
                targetId,
              },
            ],
            workspaceId: wsA,
          },
          { consistency: "strong", headers },
        );

        // 2. Repeated reads hit the deeply-frozen WeakRef snapshot without re-parsing JSON.
        const view1 = yield* client.WorkspacePosts.get(wsA, {
          atLeast: atLeastOf(createReceipt),
          headers,
        });
        const parsesAfterFirstRead = frozenPlatform.getSnapshotDecodeCount();
        expect(parsesAfterFirstRead).toBeGreaterThan(0);
        const view2 = yield* client.WorkspacePosts.get(wsA, { headers });
        const view3 = yield* client.WorkspacePosts.get(wsA, { headers });
        expect(frozenPlatform.getSnapshotDecodeCount()).toBe(parsesAfterFirstRead);
        expect(view1?.posts[postId]?.status).toBe("draft");
        expect(view2?.posts[postId]?.status).toBe("draft");
        expect(view3?.posts[postId]?.status).toBe("draft");

        // 3. Subsequent writes fold onto the deeply-frozen snapshot (Update -> Schedule -> Cancel).
        const updateReceipt = yield* client.UpdatePost(
          {
            parts: [{ mediaIds: [], text: "Updated immutable snapshot post" }],
            postId,
            targets: [
              {
                platform: "linkedin",
                socialAccountId,
                targetId,
              },
            ],
            workspaceId: wsA,
          },
          { consistency: "strong", headers },
        );
        const afterUpdate = yield* client.WorkspacePosts.get(wsA, {
          atLeast: atLeastOf(updateReceipt),
          headers,
        });
        expect(afterUpdate?.posts[postId]?.previewText).toContain("Updated immutable");

        const scheduleReceipt = yield* client.SchedulePost(
          {
            postId,
            scheduledAt: DateTime.makeUnsafe("2027-06-01T10:00:00.000Z"),
            timeZone: TimeZone.make("Europe/Paris"),
            workspaceId: wsA,
          },
          { consistency: "strong", headers },
        );
        const afterSchedule = yield* client.WorkspacePosts.get(wsA, {
          atLeast: atLeastOf(scheduleReceipt),
          headers,
        });
        expect(afterSchedule?.posts[postId]?.status).toBe("scheduled");

        const cancelReceipt = yield* client.CancelPost(
          {
            postId,
            workspaceId: wsA,
          },
          { consistency: "strong", headers },
        );
        const afterCancel = yield* client.WorkspacePosts.get(wsA, {
          atLeast: atLeastOf(cancelReceipt),
          headers,
        });
        expect(afterCancel?.posts[postId]?.status).toBe("cancelled");

        // 4. Watch stream reads the deeply-frozen snapshot without throwing.
        const parsesBeforeWatch = frozenPlatform.getSnapshotDecodeCount();
        const watched = yield* client.WorkspacePosts.watch(wsA, { headers }).pipe(
          Stream.take(1),
          Stream.runCollect,
        );
        expect(watched.length).toBe(1);
        expect(watched[0]?.state?.posts[postId]?.status).toBe("cancelled");
        expect(frozenPlatform.getSnapshotDecodeCount()).toBe(parsesBeforeWatch);
      }).pipe(Effect.scoped),
  );
});
