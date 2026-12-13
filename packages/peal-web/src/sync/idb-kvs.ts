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
export const IDB_WRITE_TIMEOUT = "2 seconds" as const;
const IDB_PURGE_TIMEOUT = "3 seconds" as const;

const isString = Schema.is(Schema.String);
const decodeSavedAtEntry = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ savedAt: Schema.Finite })),
);
const decodeKvsKeyTuple = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Unknown])),
);

export interface IdbBackend {
  readonly get: (
    key: string,
  ) => Effect.Effect<string | undefined, KeyValueStore.KeyValueStoreError>;
  readonly set: (
    key: string,
    value: string,
    canWrite?: () => boolean,
  ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  readonly remove: (
    key: string,
    canWrite?: () => boolean,
  ) => Effect.Effect<void, KeyValueStore.KeyValueStoreError>;
  /**
   * Atomically deletes every key matching `predicate` within a single
   * `readwrite` transaction so concurrent flushes cannot interleave between
   * key enumeration and deletion.
   */
  readonly removeMatching: (
    predicate: (key: string) => boolean,
  ) => Effect.Effect<number, KeyValueStore.KeyValueStoreError>;
  /**
   * Atomically removes every entry where `shouldRemove(key, value)` holds in a
   * single `readwrite` transaction (returning the count removed).
   */
  readonly sweep: (
    shouldRemove: (key: string, value: string) => boolean,
  ) => Effect.Effect<number, KeyValueStore.KeyValueStoreError>;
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
  const decoded = decodeKvsKeyTuple(key);
  return Option.isSome(decoded) ? decoded.value[0] : null;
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
// scope-close finalizers from re-writing or deleting entries belonging to a
// purged user or revoked workspace, while allowing fresh post-purge mounts to
// persist cleanly.
let purgeEpoch = 0;
const userPurgedAt = new Map<string, number>();
const workspacePurgedAt = new Map<string, number>();

const wsBarrierKey = (userId: string, workspaceId: string): string =>
  `${encodeURIComponent(userId)}:${encodeURIComponent(workspaceId)}`;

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

// Deduplicated pooled IndexedDB connection state (prevents concurrent double-open
// races and closes handles cleanly on versionchange/eviction).
type DbWaiter = (outcome: Effect.Effect<IDBDatabase, KeyValueStore.KeyValueStoreError>) => void;

let sharedDb: IDBDatabase | null = null;
let openWaiters: Array<DbWaiter> | null = null;
let openGeneration = 0;

const resetSharedDb = (db: IDBDatabase): void => {
  if (sharedDb === db) {
    sharedDb = null;
  }
};

const openBrowserDbEffect = (): Effect.Effect<IDBDatabase, KeyValueStore.KeyValueStoreError> =>
  Effect.suspend(() => {
    if (sharedDb !== null) {
      return Effect.succeed(sharedDb);
    }
    return Effect.callback<IDBDatabase, KeyValueStore.KeyValueStoreError>((resume) => {
      if (sharedDb !== null) {
        resume(Effect.succeed(sharedDb));
        return;
      }
      if (openWaiters !== null) {
        openWaiters.push(resume);
        return Effect.sync(() => {
          if (openWaiters !== null) {
            const idx = openWaiters.indexOf(resume);
            if (idx >= 0) {
              openWaiters.splice(idx, 1);
            }
          }
        });
      }

      const waiters: Array<DbWaiter> = [resume];
      openWaiters = waiters;
      openGeneration += 1;
      const myGen = openGeneration;

      const settleAll = (outcome: Effect.Effect<IDBDatabase, KeyValueStore.KeyValueStoreError>) => {
        if (openWaiters === waiters) {
          openWaiters = null;
        }
        const pending = waiters.splice(0, waiters.length);
        for (const waiter of pending) {
          waiter(outcome);
        }
      };

      try {
        const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          if (myGen !== openGeneration) {
            db.close();
            return;
          }
          db.onversionchange = () => {
            db.close();
            resetSharedDb(db);
          };
          db.onclose = () => {
            resetSharedDb(db);
          };
          sharedDb = db;
          settleAll(Effect.succeed(db));
        };
        request.onerror = () => {
          settleAll(
            Effect.fail(toIdbError("open", request.error ?? new Error("IndexedDB open failed"))),
          );
        };
        request.onblocked = () => {
          openGeneration += 1;
          settleAll(Effect.fail(toIdbError("open", new Error("IndexedDB open blocked"))));
        };
      } catch (cause) {
        settleAll(Effect.fail(toIdbError("open", cause)));
      }

      return Effect.sync(() => {
        const idx = waiters.indexOf(resume);
        if (idx >= 0) {
          waiters.splice(idx, 1);
        }
      });
    });
  });

const runReadTx = <A>(
  operation: string,
  fn: (store: IDBObjectStore) => IDBRequest<A>,
  key?: string,
): Effect.Effect<A, KeyValueStore.KeyValueStoreError> =>
  openBrowserDbEffect().pipe(
    Effect.flatMap((db) =>
      Effect.callback<A, KeyValueStore.KeyValueStoreError>((resume) => {
        let settled = false;
        const finish = (outcome: Effect.Effect<A, KeyValueStore.KeyValueStoreError>) => {
          if (settled) {
            return;
          }
          settled = true;
          resume(outcome);
        };
        try {
          const tx = db.transaction(STORE_NAME, "readonly");
          const store = tx.objectStore(STORE_NAME);
          const req = fn(store);
          req.onsuccess = () => finish(Effect.succeed(req.result));
          req.onerror = () =>
            finish(
              Effect.fail(
                toIdbError(operation, req.error ?? new Error(`IndexedDB ${operation} failed`), key),
              ),
            );
          tx.onerror = () =>
            finish(
              Effect.fail(
                toIdbError(operation, tx.error ?? new Error(`IndexedDB ${operation} failed`), key),
              ),
            );
          tx.onabort = () =>
            finish(
              Effect.fail(
                toIdbError(operation, tx.error ?? new Error(`IndexedDB ${operation} aborted`), key),
              ),
            );
        } catch (cause) {
          resetSharedDb(db);
          finish(Effect.fail(toIdbError(operation, cause, key)));
        }
      }),
    ),
  );

const txErrorCause = (event: Event, tx: IDBTransaction, fallback: string): unknown => {
  const target = event.target as { readonly error?: unknown } | null;
  return target?.error ?? tx.error ?? new Error(fallback);
};

const runWriteTx = <A>(
  operation: string,
  fn: (store: IDBObjectStore) => A,
  options?: { readonly key?: string | undefined; readonly canWrite?: (() => boolean) | undefined },
): Effect.Effect<A | undefined, KeyValueStore.KeyValueStoreError> =>
  openBrowserDbEffect().pipe(
    Effect.flatMap((db) =>
      Effect.callback<A | undefined, KeyValueStore.KeyValueStoreError>((resume) => {
        let settled = false;
        const finish = (
          outcome: Effect.Effect<A | undefined, KeyValueStore.KeyValueStoreError>,
        ) => {
          if (settled) {
            return;
          }
          settled = true;
          resume(outcome);
        };
        // Re-check write barrier synchronously right before opening the
        // `readwrite` transaction so IndexedDB transaction serialization
        // strictly orders writes against atomic single-tx purges.
        if (options?.canWrite !== undefined && !options.canWrite()) {
          finish(Effect.undefined);
          return;
        }
        try {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const result = fn(store);
          tx.oncomplete = () => finish(Effect.succeed(result));
          tx.onerror = (event) =>
            finish(
              Effect.fail(
                toIdbError(
                  operation,
                  txErrorCause(event, tx, `IndexedDB ${operation} failed`),
                  options?.key,
                ),
              ),
            );
          tx.onabort = (event) =>
            finish(
              Effect.fail(
                toIdbError(
                  operation,
                  txErrorCause(event, tx, `IndexedDB ${operation} aborted`),
                  options?.key,
                ),
              ),
            );
        } catch (cause) {
          resetSharedDb(db);
          finish(Effect.fail(toIdbError(operation, cause, options?.key)));
        }
      }),
    ),
  );

const noopBackend: IdbBackend = {
  get: () => Effect.undefined,
  set: () => Effect.void,
  remove: () => Effect.void,
  removeMatching: () => Effect.succeed(0),
  sweep: () => Effect.succeed(0),
  keys: Effect.succeed([]),
  clear: Effect.void,
};

/** Single pooled browser IndexedDB backend (falls back safely when IDB is unavailable). */
export const browserIdbBackend: IdbBackend = {
  get: (key) =>
    hasIndexedDb()
      ? runReadTx<unknown>("get", (store) => store.get(key), key).pipe(
          Effect.map((val) => (isString(val) ? val : undefined)),
        )
      : noopBackend.get(key),
  set: (key, value, canWrite) =>
    hasIndexedDb()
      ? runWriteTx(
          "set",
          (store) => {
            store.put(value, key);
          },
          { key, canWrite },
        ).pipe(Effect.asVoid)
      : noopBackend.set(key, value, canWrite),
  remove: (key, canWrite) =>
    hasIndexedDb()
      ? runWriteTx(
          "remove",
          (store) => {
            store.delete(key);
          },
          { key, canWrite },
        ).pipe(Effect.asVoid)
      : noopBackend.remove(key, canWrite),
  removeMatching: (predicate) => {
    if (!hasIndexedDb()) {
      return Effect.succeed(0);
    }
    return openBrowserDbEffect().pipe(
      Effect.flatMap((db) =>
        Effect.callback<number, KeyValueStore.KeyValueStoreError>((resume) => {
          let settled = false;
          const finish = (outcome: Effect.Effect<number, KeyValueStore.KeyValueStoreError>) => {
            if (settled) {
              return;
            }
            settled = true;
            resume(outcome);
          };
          try {
            let removed = 0;
            const tx = db.transaction(STORE_NAME, "readwrite");
            const store = tx.objectStore(STORE_NAME);
            const req = store.getAllKeys();
            req.onsuccess = () => {
              try {
                for (const rawKey of req.result) {
                  if (isString(rawKey) && predicate(rawKey)) {
                    store.delete(rawKey);
                    removed += 1;
                  }
                }
              } catch (cause) {
                try {
                  tx.abort();
                } catch {
                  // Ignore abort error if tx already ended.
                }
                finish(Effect.fail(toIdbError("removeMatching", cause)));
              }
            };
            req.onerror = () =>
              finish(
                Effect.fail(
                  toIdbError(
                    "removeMatching",
                    req.error ?? new Error("IndexedDB removeMatching failed"),
                  ),
                ),
              );
            tx.oncomplete = () => finish(Effect.succeed(removed));
            tx.onerror = (event) =>
              finish(
                Effect.fail(
                  toIdbError(
                    "removeMatching",
                    txErrorCause(event, tx, "IndexedDB removeMatching failed"),
                  ),
                ),
              );
            tx.onabort = (event) =>
              finish(
                Effect.fail(
                  toIdbError(
                    "removeMatching",
                    txErrorCause(event, tx, "IndexedDB removeMatching aborted"),
                  ),
                ),
              );
          } catch (cause) {
            resetSharedDb(db);
            finish(Effect.fail(toIdbError("removeMatching", cause)));
          }
        }),
      ),
    );
  },
  sweep: (shouldRemove) => {
    if (!hasIndexedDb()) {
      return Effect.succeed(0);
    }
    return openBrowserDbEffect().pipe(
      Effect.flatMap((db) =>
        Effect.callback<number, KeyValueStore.KeyValueStoreError>((resume) => {
          let settled = false;
          const finish = (outcome: Effect.Effect<number, KeyValueStore.KeyValueStoreError>) => {
            if (settled) {
              return;
            }
            settled = true;
            resume(outcome);
          };
          try {
            let removed = 0;
            const tx = db.transaction(STORE_NAME, "readwrite");
            const store = tx.objectStore(STORE_NAME);
            const cursorReq = store.openCursor();
            cursorReq.onsuccess = () => {
              try {
                const cursor = cursorReq.result;
                if (cursor === null) {
                  return;
                }
                if (
                  isString(cursor.key) &&
                  isString(cursor.value) &&
                  shouldRemove(cursor.key, cursor.value)
                ) {
                  cursor.delete();
                  removed += 1;
                }
                cursor.continue();
              } catch (cause) {
                try {
                  tx.abort();
                } catch {
                  // Ignore abort error if tx already ended.
                }
                finish(Effect.fail(toIdbError("sweep", cause)));
              }
            };
            cursorReq.onerror = () =>
              finish(
                Effect.fail(
                  toIdbError("sweep", cursorReq.error ?? new Error("IndexedDB sweep failed")),
                ),
              );
            tx.oncomplete = () => finish(Effect.succeed(removed));
            tx.onerror = (event) =>
              finish(
                Effect.fail(toIdbError("sweep", txErrorCause(event, tx, "IndexedDB sweep failed"))),
              );
            tx.onabort = (event) =>
              finish(
                Effect.fail(
                  toIdbError("sweep", txErrorCause(event, tx, "IndexedDB sweep aborted")),
                ),
              );
          } catch (cause) {
            resetSharedDb(db);
            finish(Effect.fail(toIdbError("sweep", cause)));
          }
        }),
      ),
    );
  },
  keys: Effect.suspend(() =>
    hasIndexedDb()
      ? runReadTx<Array<IDBValidKey>>("keys", (store) => store.getAllKeys()).pipe(
          Effect.map((all) => all.filter(isString)),
        )
      : noopBackend.keys,
  ),
  clear: Effect.suspend(() =>
    hasIndexedDb()
      ? runWriteTx("clear", (store) => {
          store.clear();
        }).pipe(Effect.asVoid)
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
    set: (key, value, canWrite) =>
      Effect.sync(() => {
        if (canWrite !== undefined && !canWrite()) {
          return;
        }
        entries.set(key, value);
      }),
    remove: (key, canWrite) =>
      Effect.sync(() => {
        if (canWrite !== undefined && !canWrite()) {
          return;
        }
        entries.delete(key);
      }),
    removeMatching: (predicate) =>
      Effect.sync(() => {
        let removed = 0;
        for (const key of Array.from(entries.keys())) {
          if (predicate(key)) {
            entries.delete(key);
            removed += 1;
          }
        }
        return removed;
      }),
    sweep: (shouldRemove) =>
      Effect.sync(() => {
        let removed = 0;
        for (const [key, value] of Array.from(entries.entries())) {
          if (shouldRemove(key, value)) {
            entries.delete(key);
            removed += 1;
          }
        }
        return removed;
      }),
    keys: Effect.sync(() => Array.from(entries.keys())),
    clear: Effect.sync(() => {
      entries.clear();
    }),
  };
};

const withTimeoutError = <A>(
  effect: Effect.Effect<A, KeyValueStore.KeyValueStoreError>,
  duration: typeof IDB_READ_TIMEOUT | typeof IDB_WRITE_TIMEOUT,
  method: string,
  key?: string,
): Effect.Effect<A, KeyValueStore.KeyValueStoreError> =>
  effect.pipe(
    Effect.timeoutOption(duration),
    Effect.flatMap((opt) =>
      Effect.fromOption(opt).pipe(
        Effect.mapError(() => toIdbError(method, new Error(`IndexedDB ${method} timed out`), key)),
      ),
    ),
  );

/**
 * Builds an Effect `KeyValueStore` backed by `backend` that:
 * - Captures `mountedAt = purgeEpoch` at creation time and silently drops writes
 *   and deletes whose `(userId, workspaceId)` was purged at an epoch `> mountedAt`
 *   (both before entering and right before opening the `readwrite` transaction).
 * - Fails reads with `KeyValueStoreError` after `750ms` so `QueryPersistence.layerKvs`
 *   skips timed-out keys cleanly without pruning valid offline cache entries.
 * - Bounds writes/removes with a `2s` timeout so a wedged browser IDB never
 *   stalls boot or teardown.
 */
export const makeIdbKeyValueStore = (
  backend: IdbBackend = browserIdbBackend,
): KeyValueStore.KeyValueStore => {
  const mountedAt = purgeEpoch;

  return KeyValueStore.makeStringOnly({
    get: (key) => withTimeoutError(backend.get(key), IDB_READ_TIMEOUT, "get", key),
    set: (key, value) =>
      Effect.suspend(() => {
        const canWrite = () => !isWriteBlocked(key, mountedAt);
        if (!canWrite()) {
          return Effect.void;
        }
        return withTimeoutError(backend.set(key, value, canWrite), IDB_WRITE_TIMEOUT, "set", key);
      }),
    remove: (key) =>
      Effect.suspend(() => {
        const canWrite = () => !isWriteBlocked(key, mountedAt);
        if (!canWrite()) {
          return Effect.void;
        }
        return withTimeoutError(backend.remove(key, canWrite), IDB_WRITE_TIMEOUT, "remove", key);
      }),
    clear: withTimeoutError(backend.clear, IDB_WRITE_TIMEOUT, "clear"),
    size: withTimeoutError(backend.keys, IDB_READ_TIMEOUT, "size").pipe(
      Effect.map((all) => all.length),
    ),
    keys: withTimeoutError(backend.keys, IDB_READ_TIMEOUT, "keys"),
  });
};

export const makeIdbKeyValueStoreLayer = (
  backend: IdbBackend = browserIdbBackend,
): Layer.Layer<KeyValueStore.KeyValueStore> =>
  Layer.fresh(Layer.sync(KeyValueStore.KeyValueStore, () => makeIdbKeyValueStore(backend)));

/**
 * Synchronously arms the monotonic write barrier for `userId` and atomically
 * removes every cached query/view entry belonging to that user across all workspaces.
 */
export const forgetUserQueryCacheEffect = (
  userId: string,
  backend: IdbBackend = browserIdbBackend,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    purgeEpoch += 1;
    userPurgedAt.set(userId, purgeEpoch);
    const prefix = userCachePrefix(userId);
    return backend
      .removeMatching((key) => {
        const decoded = extractKvsPrefix(key);
        return decoded !== null && decoded.startsWith(prefix);
      })
      .pipe(Effect.timeoutOption(IDB_PURGE_TIMEOUT), Effect.ignore);
  });

/**
 * Synchronously arms the monotonic write barrier for `(userId, workspaceId)`
 * and atomically removes only that workspace's cached entries.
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
    return backend
      .removeMatching((key) => extractKvsPrefix(key) === targetPrefix)
      .pipe(Effect.timeoutOption(IDB_PURGE_TIMEOUT), Effect.ignore);
  });

/**
 * Boot sweep atomically removing IndexedDB entries whose `QueryPersistence`
 * `savedAt` timestamp is older than `maxAgeMs` (default 7 days) or whose JSON
 * payload is corrupt.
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
    const removed = yield* backend
      .sweep((key, raw) => {
        if (extractKvsPrefix(key) === null) {
          return false;
        }
        const decoded = decodeSavedAtEntry(raw);
        return Option.isNone(decoded) || now - decoded.value.savedAt > maxAgeMs;
      })
      .pipe(
        Effect.timeoutOption(IDB_PURGE_TIMEOUT),
        Effect.map((opt) => (Option.isSome(opt) ? opt.value : 0)),
        Effect.orElseSucceed(() => 0),
      );

    return removed;
  });
};

/**
 * Builds the person-scoped `QueryPersistence.layerKvs` layer for `AccessUI`
 * (`Workspaces`, `BySlug`) nested under `userCachePrefix(userId)` so user sign-out
 * sweeps it atomically while single-workspace revocations keep it intact.
 * Returns `Layer.empty` whenever `impersonated === true`.
 */
export const makePersonAccessPersistenceLayer = (options: {
  readonly userId: string;
  readonly impersonated: boolean;
  readonly version?: string | undefined;
  readonly backend?: IdbBackend | undefined;
}): Layer.Layer<never> => {
  if (options.impersonated) {
    return Layer.empty;
  }
  return Layer.fresh(
    QueryPersistence.layerKvs({
      prefix: `${userCachePrefix(options.userId)}access`,
      maxAge: "7 days",
      ...(options.version === undefined ? {} : { version: options.version }),
    }).pipe(Layer.provide(makeIdbKeyValueStoreLayer(options.backend))),
  );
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
  return Layer.fresh(
    QueryPersistence.layerKvs({
      prefix: workspaceCachePrefix(options.userId, options.workspaceId),
      maxAge: "7 days",
      ...(options.version === undefined ? {} : { version: options.version }),
    }).pipe(Layer.provide(makeIdbKeyValueStoreLayer(options.backend))),
  );
};
