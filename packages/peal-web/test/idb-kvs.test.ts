import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Query } from "effect/ui";
import {
  DEFAULT_MAX_AGE_MS,
  forgetUserQueryCacheEffect,
  forgetWorkspaceQueryCacheEffect,
  makeIdbKeyValueStore,
  makeIdbKeyValueStoreLayer,
  makeMemoryIdbBackend,
  makeWorkspacePersistenceLayer,
  parseCachePrefixScope,
  resetPurgeBarrierForTests,
  sweepExpiredCacheEffect,
  userCachePrefix,
  workspaceCachePrefix,
  type IdbBackend,
} from "../src/sync/idb-kvs.ts";

const makeKvsKey = (prefix: string, name: string, args = "{}") =>
  JSON.stringify([prefix, name, args]);

describe("peal-web IndexedDB KeyValueStore & QueryPersistence hygiene", () => {
  it("encodes user and workspace prefixes without colon collisions", () => {
    const aColonB = workspaceCachePrefix("a:b", "c");
    const aThenBColonC = workspaceCachePrefix("a", "b:c");
    expect(aColonB).not.toBe(aThenBColonC);
    expect(aColonB.startsWith(userCachePrefix("a"))).toBe(false);
    expect(aThenBColonC.startsWith(userCachePrefix("a"))).toBe(true);

    expect(parseCachePrefixScope(aColonB)).toEqual({ userId: "a:b", workspaceId: "c" });
    expect(parseCachePrefixScope(aThenBColonC)).toEqual({ userId: "a", workspaceId: "b:c" });
  });

  it.effect("recovers via 750ms read timeout when IndexedDB hangs", () =>
    Effect.gen(function* () {
      const wedged: IdbBackend = {
        get: () => Effect.never,
        set: () => Effect.void,
        remove: () => Effect.void,
        removeMany: () => Effect.void,
        keys: Effect.never,
        clear: Effect.void,
      };
      const store = makeIdbKeyValueStore(wedged);

      const getFiber = yield* Effect.forkChild(store.get("any-key"));
      const keysFiber = yield* Effect.forkChild(store.keys);

      yield* TestClock.adjust("800 millis");

      expect(yield* Fiber.join(getFiber)).toBeUndefined();
      expect(yield* Fiber.join(keysFiber)).toEqual([]);
    }),
  );

  it.effect("sweeps expired (> 7d) and corrupt entries while keeping fresh and foreign keys", () =>
    Effect.gen(function* () {
      const now = 1_750_000_000_000;
      const prefix = workspaceCachePrefix("u1", "ws1");
      const freshKey = makeKvsKey(prefix, "posts/List", "fresh");
      const expiredKey = makeKvsKey(prefix, "posts/List", "expired");
      const corruptKey = makeKvsKey(prefix, "posts/List", "corrupt");
      const foreignKey = "other-app-key";

      const backend = makeMemoryIdbBackend(
        new Map([
          [freshKey, JSON.stringify({ value: ["ok"], timestamp: now, savedAt: now - 1000 })],
          [
            expiredKey,
            JSON.stringify({
              value: ["old"],
              timestamp: now - DEFAULT_MAX_AGE_MS - 10_000,
              savedAt: now - DEFAULT_MAX_AGE_MS - 10_000,
            }),
          ],
          [corruptKey, "{not-valid-json"],
          [foreignKey, "keep-me"],
        ]),
      );

      const removed = yield* sweepExpiredCacheEffect({ backend, nowMs: now });
      expect(removed).toBe(2);
      expect(backend.entries.has(freshKey)).toBe(true);
      expect(backend.entries.has(expiredKey)).toBe(false);
      expect(backend.entries.has(corruptKey)).toBe(false);
      expect(backend.entries.has(foreignKey)).toBe(true);
    }),
  );

  it.effect(
    "enforces monotonic purgeEpoch write barrier across user/workspace purges and allows post-purge re-auth mounts",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        const backend = makeMemoryIdbBackend();

        const u1Ws1 = makeKvsKey(workspaceCachePrefix("u1", "ws1"), "publishing/List");
        const u1Ws2 = makeKvsKey(workspaceCachePrefix("u1", "ws2"), "publishing/List");
        const u2Ws1 = makeKvsKey(workspaceCachePrefix("u2", "ws1"), "publishing/List");
        const u1ColonWs = makeKvsKey(workspaceCachePrefix("u1:extra", "ws1"), "publishing/List");

        // Pre-purge store mount #1
        const storeBeforePurge = yield* KeyValueStore.KeyValueStore.pipe(
          Effect.provide(makeIdbKeyValueStoreLayer(backend)),
        );
        yield* storeBeforePurge.set(u1Ws1, "v1");
        yield* storeBeforePurge.set(u1Ws2, "v1");
        yield* storeBeforePurge.set(u2Ws1, "v1");
        yield* storeBeforePurge.set(u1ColonWs, "v1");

        // Workspace-scoped revocation on (u1, ws1) purges ONLY u1/ws1 and blocks stale writes to it
        yield* forgetWorkspaceQueryCacheEffect("u1", "ws1", backend);
        expect(backend.entries.has(u1Ws1)).toBe(false);
        expect(backend.entries.has(u1Ws2)).toBe(true);
        expect(backend.entries.has(u2Ws1)).toBe(true);

        // Late 1s flush from store #1 to revoked ws1 is silently blocked, while ws2 still writes
        yield* storeBeforePurge.set(u1Ws1, "late-zombie-ws1");
        yield* storeBeforePurge.set(u1Ws2, "v2");
        expect(backend.entries.has(u1Ws1)).toBe(false);
        expect(backend.entries.get(u1Ws2)).toBe("v2");

        // Full user sign-out purge on u1 purges all u1 workspaces, leaves u2 & u1:extra untouched
        yield* forgetUserQueryCacheEffect("u1", backend);
        expect(backend.entries.has(u1Ws2)).toBe(false);
        expect(backend.entries.has(u2Ws1)).toBe(true);
        expect(backend.entries.has(u1ColonWs)).toBe(true);

        // Stale store #1 cannot re-write ANY u1 workspace entry
        yield* storeBeforePurge.set(u1Ws2, "late-zombie-u1");
        expect(backend.entries.has(u1Ws2)).toBe(false);

        // Fresh store mount #2 (same-tab re-authentication via Layer.fresh) persists cleanly
        const storeAfterReauth = yield* KeyValueStore.KeyValueStore.pipe(
          Effect.provide(makeIdbKeyValueStoreLayer(backend)),
        );
        yield* storeAfterReauth.set(u1Ws1, "fresh-reauth-data");
        expect(backend.entries.get(u1Ws1)).toBe("fresh-reauth-data");
      }),
  );

  it.effect(
    "writes zero bytes when impersonated and restores persisted queries across an offline reload",
    () =>
      Effect.gen(function* () {
        resetPurgeBarrierForTests();
        let online = true;

        class CachedNotes extends Query.Service<CachedNotes>()("test/CachedNotes", {
          success: Schema.Array(Schema.String),
          error: Schema.String,
          staleTime: "30 seconds",
          persist: true,
        }) {
          static readonly layer = this.toLayer(() =>
            online ? Effect.succeed(["draft-1", "scheduled-2"]) : Effect.fail("offline"),
          );
        }

        // 1. Impersonated session writes zero entries to IndexedDB
        const impersonatedBackend = makeMemoryIdbBackend();
        const impersonatedLayer = Layer.merge(CachedNotes.layer, Query.layer()).pipe(
          Layer.provide(
            makeWorkspacePersistenceLayer({
              userId: "staff-target",
              workspaceId: "ws-secret",
              impersonated: true,
              backend: impersonatedBackend,
            }),
          ),
        );
        yield* CachedNotes.get({}).pipe(Effect.provide(impersonatedLayer));
        expect(impersonatedBackend.entries.size).toBe(0);

        // 2. Normal session flushes on scope close; reload while offline reads cached value via peek
        const backend = makeMemoryIdbBackend();
        const makeSessionLayer = () =>
          Layer.merge(CachedNotes.layer, Query.layer()).pipe(
            Layer.provide(
              makeWorkspacePersistenceLayer({
                userId: "user-1",
                workspaceId: "ws-1",
                impersonated: false,
                backend,
              }),
            ),
          );

        yield* CachedNotes.get({}).pipe(Effect.provide(makeSessionLayer()));
        expect(backend.entries.size).toBe(1);

        online = false;
        const restored = yield* CachedNotes.peek({}).pipe(Effect.provide(makeSessionLayer()));
        expect(restored._tag).toBe("Success");
        if (restored._tag === "Success") {
          expect(restored.value).toEqual(["draft-1", "scheduled-2"]);
        }
      }),
  );
});
