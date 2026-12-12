import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import { QueryPersistence } from "effect/ui";

const DB_NAME = "peal-web-cache";
const STORE_NAME = "queries";
const DB_VERSION = 1;
export const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const IDB_READ_TIMEOUT = "750 millis" as const;
const IDB_PURGE_TIMEOUT = "3 seconds" as const;

const decodeSavedAtEntry = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ savedAt: Schema.Finite })),
);

export interface IdbBackend {
  readonly get: (
    key: string,
  ) => Effect.Effect<string | undefined, KeyValueStore.KeyValueStoreError>;
  readonly set: (
    key: string,
    value: string,
  ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly remove: (key: string) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly removeMany: (
    keys: ReadonlyArray<string>,
  ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly keys: Effect.Effect<ReadonlyArray<string>, KeyValueStore.KeyValueStoreError>;
  readonly clear: Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
}

const toIdbError = (
  method: string,
  cause: unknown,
  key?: string,
): KeyValueStore.KeyValueStoreError =>
  new KeyValueStore.KeyValueStoreError({
    method,
    ...(key === undefined ? {} : { key }),
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });

/**
 * Collision-proof user cache prefix (`encodeURIComponent` escapes `:` so
 * `"a:b"` and `"a"` can never collide).
 */
export const userCachePrefix = (userId: string): string => `peal:u:${encodeURIComponent(userId)}:`;

/**
 * Collision-proof workspace cache prefix nested under the user's prefix so
 * user-wide purges sweep every workspace belonging to that user while
 * single-workspace revocations remove only that workspace.
 */
export const workspaceCachePrefix = (userId: string, workspaceId: string): string =>
  `${userCachePrefix(userId)}w:${encodeURIComponent(workspaceId)}`;

/**
 * Extracts the `QueryPersistence.layerKvs` prefix from a JSON tuple key
 * (`JSON.stringify([prefix, def.name, argsKey])`), or `null` if malformed.
 */
export const extractKvsPrefix = (key: string): string | null => {
  if (!key.startsWith("[")) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(key);
    if (Array.isArray(parsed) && typeof parsed[0] === "string") {
      return parsed[0];
    }
    return null;
  } catch {
    return null;
  }
};

export interface CacheKeyScope {
  readonly userId: string;
  readonly workspaceId: string | null;
}

/**
 * Parses `userId` and optional `workspaceId` out of a scoped cache prefix
 * (`peal:u:<encUser>:w:<encWs>` or `peal:u:<encUser>:...`).
 */
export const parseCachePrefixScope = (prefix: string): CacheKeyScope | null => {
  if (!prefix.startsWith("peal:u:")) {
    return null;
  }
  const rest = prefix.slice("peal:u:".length);
  const colonIndex = rest.indexOf(":");
  if (colonIndex <= 0) {
    return null;
  }
  const rawUser = rest.slice(0, colonIndex);
  const tail = rest.slice(colonIndex + 1);
  let userId: string;
  try {
    userId = decodeURIComponent(rawUser);
  } catch {
    return null;
  }
  if (!tail.startsWith("w:")) {
    return { userId, workspaceId: null };
  }
  const rawWs = tail.slice(2);
  if (rawWs === "") {
    return { userId, workspaceId: null };
  }
  try {
    return { userId, workspaceId: decodeURIComponent(rawWs) };
  } catch {
    return null;
  }
};

// Monotonic purge barrier state preventing late 1-second batched flushes or
// scope-close finalizers from re-writing entries belonging to a purged user or
// revoked workspace, while allowing fresh post-purge mounts to persist cleanly.
let purgeEpoch = 0;
const userPurgedAt = new Map<string, number>();
const workspacePurgedAt = new Map<string, number>();

const wsBarrierKey = (userId: string, workspaceId: string): string =>
  `${encodeURIComponent(userId)}:${encodeURIComponent(workspaceId)}`;

export const currentPurgeEpoch = (): number => purgeEpoch;

/** Resets purge barrier tracking (test helper only). */
export const resetPurgeBarrierForTests = (): void => {
  purgeEpoch = 0;
  userPurgedAt.clear();
  workspacePurgedAt.clear();
};

const isWriteBlocked = (key: string, mountedAt: number): boolean => {
  const prefix = extractKvsPrefix(key);
  if (prefix === null) {
    return false;
  }
  const scope = parseCachePrefixScope(prefix);
  if (scope === null) {
    return false;
  }
  const userEpoch = userPurgedAt.get(scope.userId);
  if (userEpoch !== undefined && userEpoch > mountedAt) {
    return true;
  }
  if (scope.workspaceId !== null) {
    const wsEpoch = workspacePurgedAt.get(wsBarrierKey(scope.userId, scope.workspaceId));
    if (wsEpoch !== undefined && wsEpoch > mountedAt) {
      return true;
    }
  }
  return false;
};

/** Safe IndexedDB feature check (catches `SecurityError` in locked-down browsers). */
export const hasIndexedDb = (): boolean => {
  try {
    return typeof globalThis.indexedDB !== "undefined" && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
};

let sharedDb: IDBDatabase | null = null;

const openBrowserDbEffect = (): Effect.Effect<IDBDatabase, KeyValueStore.KeyValueStoreError> =>
  Effect.suspend(() => {
    if (sharedDb !== null) {
      return Effect.succeed(sharedDb);
    }
    return Effect.callback<IDBDatabase, KeyValueStore.KeyValueStoreError>((resume) => {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (sharedDb === db) {
            sharedDb = null;
          }
        };
        db.onclose = () => {
          if (sharedDb === db) {
            sharedDb = null;
          }
        };
        sharedDb = db;
        resume(Effect.succeed(db));
      };
      request.onerror = () => {
        resume(
          Effect.fail(toIdbError("open", request.error ?? new Error("IndexedDB open failed"))),
        );
      };
      request.onblocked = () => {
        resume(Effect.fail(toIdbError("open", new Error("IndexedDB open blocked"))));
      };
    });
  });

const runTx = <A>(
  mode: IDBTransactionMode,
  operation: string,
  fn: (store: IDBObjectStore) => IDBRequest<A>,
  key?: string,
): Effect.Effect<A, KeyValueStore.KeyValueStoreError> =>
  openBrowserDbEffect().pipe(
    Effect.flatMap((db) =>
      Effect.callback<A, KeyValueStore.KeyValueStoreError>((resume) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = fn(store);
        req.onsuccess = () => resume(Effect.succeed(req.result));
        req.onerror = () =>
          resume(
            Effect.fail(
              toIdbError(operation, req.error ?? new Error(`IndexedDB ${operation} failed`), key),
            ),
          );
        tx.onabort = () =>
          resume(
            Effect.fail(
              toIdbError(operation, tx.error ?? new Error(`IndexedDB ${operation} aborted`), key),
            ),
          );
      }),
    ),
  );

const noopBackend: IdbBackend = {
  get: () => Effect.undefined,
  set: () => Effect.void,
  remove: () => Effect.void,
  removeMany: () => Effect.void,
  keys: Effect.succeed([]),
  clear: Effect.void,
};

/** Single pooled browser IndexedDB backend (falls back safely when IDB is unavailable). */
export const browserIdbBackend: IdbBackend = {
  get: (key) =>
    hasIndexedDb()
      ? runTx<unknown>("readonly", "get", (store) => store.get(key), key).pipe(
          Effect.map((val) => (typeof val === "string" ? val : undefined)),
        )
      : noopBackend.get(key),
  set: (key, value) =>
    hasIndexedDb()
      ? runTx("readwrite", "set", (store) => store.put(value, key), key).pipe(Effect.asVoid)
      : noopBackend.set(key, value),
  remove: (key) =>
    hasIndexedDb()
      ? runTx("readwrite", "remove", (store) => store.delete(key), key).pipe(Effect.asVoid)
      : noopBackend.remove(key),
  removeMany: (keys) => {
    if (keys.length === 0 || !hasIndexedDb()) {
      return Effect.void;
    }
    return openBrowserDbEffect().pipe(
      Effect.flatMap((db) =>
        Effect.callback<void, KeyValueStore.KeyValueStoreError>((resume) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          for (const key of keys) {
            store.delete(key);
          }
          tx.oncomplete = () => resume(Effect.void);
          tx.onerror = () =>
            resume(
              Effect.fail(
                toIdbError("removeMany", tx.error ?? new Error("IndexedDB removeMany failed")),
              ),
            );
          tx.onabort = () =>
            resume(
              Effect.fail(
                toIdbError("removeMany", tx.error ?? new Error("IndexedDB removeMany aborted")),
              ),
            );
        }),
      ),
    );
  },
  keys: Effect.suspend(() =>
    hasIndexedDb()
      ? runTx<Array<IDBValidKey>>("readonly", "keys", (store) => store.getAllKeys()).pipe(
          Effect.map((all) => all.filter((k): k is string => typeof k === "string")),
        )
      : noopBackend.keys,
  ),
  clear: Effect.suspend(() =>
    hasIndexedDb()
      ? runTx("readwrite", "clear", (store) => store.clear()).pipe(Effect.asVoid)
      : noopBackend.clear,
  ),
};

/** In-memory `IdbBackend` for fast, deterministic unit & concurrency tests. */
export const makeMemoryIdbBackend = (
  initial?: ReadonlyMap<string, string>,
): IdbBackend & { readonly entries: Map<string, string> } => {
  const entries = new Map<string, string>(initial);
  return {
    entries,
    get: (key) => Effect.sync(() => entries.get(key)),
    set: (key, value) =>
      Effect.sync(() => {
        entries.set(key, value);
      }),
    remove: (key) =>
      Effect.sync(() => {
        entries.delete(key);
      }),
    removeMany: (keys) =>
      Effect.sync(() => {
        for (const key of keys) {
          entries.delete(key);
        }
      }),
    keys: Effect.sync(() => Array.from(entries.keys())),
    clear: Effect.sync(() => {
      entries.clear();
    }),
  };
};

/**
 * Builds an Effect `KeyValueStore` backed by `backend` that:
 * - Captures `mountedAt = purgeEpoch` at creation time and silently drops writes
 *   whose `(userId, workspaceId)` was purged at an epoch `> mountedAt`.
 * - Enforces a `750ms` read timeout on `get`/`keys` so wedged browser IDB never
 *   stalls first paint.
 */
export const makeIdbKeyValueStore = (
  backend: IdbBackend = browserIdbBackend,
): KeyValueStore.KeyValueStore => {
  const mountedAt = purgeEpoch;

  return KeyValueStore.makeStringOnly({
    get: (key) =>
      backend.get(key).pipe(
        Effect.timeoutOption(IDB_READ_TIMEOUT),
        Effect.map((opt) => (Option.isSome(opt) ? opt.value : undefined)),
        Effect.orElseSucceed(() => undefined),
      ),
    set: (key, value) =>
      Effect.suspend(() => {
        if (isWriteBlocked(key, mountedAt)) {
          return Effect.void;
        }
        return backend.set(key, value);
      }),
    remove: (key) => backend.remove(key),
    clear: backend.clear,
    size: backend.keys.pipe(Effect.map((all) => all.length)),
    keys: backend.keys.pipe(
      Effect.timeoutOption(IDB_READ_TIMEOUT),
      Effect.map((opt) => (Option.isSome(opt) ? opt.value : [])),
      Effect.orElseSucceed(() => []),
    ),
  });
};

export const makeIdbKeyValueStoreLayer = (
  backend: IdbBackend = browserIdbBackend,
): Layer.Layer<KeyValueStore.KeyValueStore> =>
  Layer.fresh(Layer.sync(KeyValueStore.KeyValueStore, () => makeIdbKeyValueStore(backend)));

/**
 * Synchronously arms the monotonic write barrier for `userId` and removes every
 * cached query/view entry belonging to that user across all workspaces.
 */
export const forgetUserQueryCacheEffect = (
  userId: string,
  backend: IdbBackend = browserIdbBackend,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    purgeEpoch += 1;
    userPurgedAt.set(userId, purgeEpoch);
    const prefix = userCachePrefix(userId);
    return backend.keys.pipe(
      Effect.flatMap((allKeys) => {
        const doomed = allKeys.filter((key) => {
          const decoded = extractKvsPrefix(key);
          return decoded !== null && decoded.startsWith(prefix);
        });
        return backend.removeMany(doomed);
      }),
      Effect.timeoutOption(IDB_PURGE_TIMEOUT),
      Effect.ignore,
    );
  });

/**
 * Synchronously arms the monotonic write barrier for `(userId, workspaceId)`
 * and removes only that workspace's cached entries (leaving other workspaces intact).
 */
export const forgetWorkspaceQueryCacheEffect = (
  userId: string,
  workspaceId: string,
  backend: IdbBackend = browserIdbBackend,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    purgeEpoch += 1;
    workspacePurgedAt.set(wsBarrierKey(userId, workspaceId), purgeEpoch);
    const targetPrefix = workspaceCachePrefix(userId, workspaceId);
    return backend.keys.pipe(
      Effect.flatMap((allKeys) => {
        const doomed = allKeys.filter((key) => extractKvsPrefix(key) === targetPrefix);
        return backend.removeMany(doomed);
      }),
      Effect.timeoutOption(IDB_PURGE_TIMEOUT),
      Effect.ignore,
    );
  });

/**
 * Boot sweep removing IndexedDB entries whose `QueryPersistence` `savedAt`
 * timestamp is older than `maxAgeMs` (default 7 days) or whose JSON payload is corrupt.
 */
export const sweepExpiredCacheEffect = (options?: {
  readonly backend?: IdbBackend | undefined;
  readonly maxAgeMs?: number | undefined;
  readonly nowMs?: number | undefined;
}): Effect.Effect<number> => {
  const backend = options?.backend ?? browserIdbBackend;
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;

  return Effect.gen(function* () {
    const now = options?.nowMs ?? (yield* Clock.currentTimeMillis);
    const allKeys = yield* backend.keys.pipe(
      Effect.timeoutOption(IDB_READ_TIMEOUT),
      Effect.map((opt) => (Option.isSome(opt) ? opt.value : [])),
      Effect.orElseSucceed(() => []),
    );
    const expired: Array<string> = [];

    for (const key of allKeys) {
      if (extractKvsPrefix(key) === null) {
        continue;
      }
      const raw = yield* backend.get(key).pipe(
        Effect.timeoutOption(IDB_READ_TIMEOUT),
        Effect.map((opt) => (Option.isSome(opt) ? opt.value : undefined)),
        Effect.orElseSucceed(() => undefined),
      );
      if (raw === undefined) {
        continue;
      }
      const decoded = decodeSavedAtEntry(raw);
      if (Option.isNone(decoded) || now - decoded.value.savedAt > maxAgeMs) {
        expired.push(key);
      }
    }

    if (expired.length > 0) {
      yield* backend.removeMany(expired).pipe(Effect.ignore);
    }
    return expired.length;
  });
};

/**
 * Builds the workspace-scoped `QueryPersistence.layerKvs` layer.
 * Returns `Layer.empty` whenever `impersonated === true` so staff impersonating
 * a user never persist any customer workspace data to IndexedDB.
 */
export const makeWorkspacePersistenceLayer = (options: {
  readonly userId: string;
  readonly workspaceId: string;
  readonly impersonated: boolean;
  readonly version?: string | undefined;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<never> => {
  if (options.impersonated) {
    return Layer.empty;
  }
  return QueryPersistence.layerKvs({
    prefix: workspaceCachePrefix(options.userId, options.workspaceId),
    maxAge: "7 days",
    ...(options.version === undefined ? {} : { version: options.version }),
  }).pipe(Layer.provide(makeIdbKeyValueStoreLayer(options.backend)));
};
