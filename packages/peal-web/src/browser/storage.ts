import { Context, Effect, Layer, Option, Schema } from "effect";

/** Minimal Web Storage interface (`localStorage` / `sessionStorage`). */
export type StorageLike = Pick<Storage, "getItem" | "key" | "length" | "removeItem" | "setItem">;

/** Typed error raised when a browser storage backend refuses an operation. */
export class BrowserStorageError extends Schema.TaggedError<
  BrowserStorageError,
  { readonly brand: unique symbol }
>()("BrowserStorageError", {
  key: Schema.optionalKey(Schema.String),
  message: Schema.String,
  method: Schema.String,
}) {}

/** Effectful string key/value store interface modeled on Effect's `KeyValueStore`. */
export interface StorageStore {
  readonly clear: Effect.Effect<void, BrowserStorageError>;
  readonly clearPrefix: (prefix: string) => Effect.Effect<void, BrowserStorageError>;
  readonly get: (key: string) => Effect.Effect<string | undefined, BrowserStorageError>;
  readonly keys: Effect.Effect<readonly string[], BrowserStorageError>;
  readonly remove: (key: string) => Effect.Effect<void, BrowserStorageError>;
  readonly set: (key: string, value: string) => Effect.Effect<void, BrowserStorageError>;
  readonly size: Effect.Effect<number, BrowserStorageError>;
}

const safeReadStorage = (
  evaluate: () => Storage | null | undefined,
): Option.Option<StorageLike> => {
  try {
    return Option.fromNullishOr(evaluate());
  } catch {
    // SSR (no window) or browser private mode refusing storage access.
    return Option.none();
  }
};

/**
 * The browser's `localStorage`, or `Option.none()` on SSR (no `window`) or
 * when blocked by browser privacy settings. Centralized low-level boundary
 * for `peal-web`.
 */
export const browserLocalStorage = (): Option.Option<StorageLike> =>
  safeReadStorage(() =>
    typeof globalThis.window === "undefined" ? undefined : globalThis.window.localStorage,
  );

/**
 * The browser's `sessionStorage`, or `Option.none()` on SSR or when blocked by
 * browser privacy settings. Centralized low-level boundary for `peal-web`.
 */
export const browserSessionStorage = (): Option.Option<StorageLike> =>
  safeReadStorage(() => globalThis.sessionStorage);

const storageError = (method: string, message: string, key?: string) =>
  BrowserStorageError.make({
    ...(key === undefined ? {} : { key }),
    message,
    method,
  });

const listKeysOf = (storage: StorageLike): readonly string[] =>
  Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
    (key): key is string => key !== null,
  );

/**
 * Wraps a lazy Web Storage accessor in an Effect `StorageStore`. Missing
 * storage (SSR or blocked private browsing) reads as empty and ignores writes
 * without crashing.
 */
export const makeWebStorageStore = (
  readStorage: () => Option.Option<StorageLike>,
): StorageStore => {
  const keys = Effect.try({
    catch: () => storageError("keys", "Unable to list browser storage keys"),
    try: () =>
      Option.match(readStorage(), {
        onNone: () => [] as readonly string[],
        onSome: listKeysOf,
      }),
  });

  const remove = (key: string) =>
    Effect.try({
      catch: () => storageError("remove", `Unable to remove item with key ${key}`, key),
      try: () => {
        const storage = readStorage();

        if (Option.isSome(storage)) {
          storage.value.removeItem(key);
        }
      },
    });

  const clear = Effect.try({
    catch: () => storageError("clear", "Unable to clear browser storage"),
    try: () => {
      const storage = readStorage();

      if (Option.isNone(storage)) {
        return;
      }

      for (const key of listKeysOf(storage.value)) {
        storage.value.removeItem(key);
      }
    },
  });

  return {
    clear,
    clearPrefix: (prefix) =>
      prefix.length === 0
        ? clear
        : keys.pipe(
            Effect.flatMap((all) =>
              Effect.forEach(
                all.filter((key) => key.startsWith(prefix)),
                remove,
                { concurrency: 1, discard: true },
              ),
            ),
          ),
    get: (key) =>
      Effect.try({
        catch: () => storageError("get", `Unable to get item with key ${key}`, key),
        try: () =>
          Option.match(readStorage(), {
            onNone: () => undefined,
            onSome: (storage) => storage.getItem(key) ?? undefined,
          }),
      }),
    keys,
    remove,
    set: (key, value) =>
      Effect.try({
        catch: () => storageError("set", `Unable to set item with key ${key}`, key),
        try: () => {
          const storage = readStorage();

          if (Option.isSome(storage)) {
            storage.value.setItem(key, value);
          }
        },
      }),
    size: Effect.try({
      catch: () => storageError("size", "Unable to read browser storage size"),
      try: () =>
        Option.match(readStorage(), {
          onNone: () => 0,
          onSome: (storage) => storage.length,
        }),
    }),
  };
};

const makeInMemoryStorageStore = (store: Map<string, string>): StorageStore => {
  const clear = Effect.sync(() => {
    store.clear();
  });

  const remove = (key: string) =>
    Effect.sync(() => {
      store.delete(key);
    });

  return {
    clear,
    clearPrefix: (prefix) =>
      prefix.length === 0
        ? clear
        : Effect.sync(() => {
            for (const key of store.keys()) {
              if (key.startsWith(prefix)) {
                store.delete(key);
              }
            }
          }),
    get: (key) => Effect.sync(() => store.get(key)),
    keys: Effect.sync(() => [...store.keys()]),
    remove,
    set: (key, value) =>
      Effect.sync(() => {
        store.set(key, value);
      }),
    size: Effect.sync(() => store.size),
  };
};

const noopStorageStore: StorageStore = {
  clear: Effect.void,
  clearPrefix: () => Effect.void,
  get: () => Effect.undefined,
  keys: Effect.succeed([]),
  remove: () => Effect.void,
  set: () => Effect.void,
  size: Effect.succeed(0),
};

/**
 * Effect service encapsulating browser `localStorage` and `sessionStorage`.
 * Use `liveLayer` in the browser, `ssrLayer` during server rendering (zero
 * shared state across requests), and `memoryLayer` / `makeMemoryBrowserStorage()`
 * in unit tests.
 */
export class BrowserStorage extends Context.Service<
  BrowserStorage,
  {
    readonly local: StorageStore;
    readonly session: StorageStore;
  }
>()("@peal/web/BrowserStorage") {
  /** Browser-backed layer reading `localStorage` and `sessionStorage` safely. */
  static readonly liveLayer = Layer.succeed(BrowserStorage, {
    local: makeWebStorageStore(browserLocalStorage),
    session: makeWebStorageStore(browserSessionStorage),
  });

  /** SSR-safe no-op layer that never touches globals or shares state across requests. */
  static readonly ssrLayer = Layer.succeed(BrowserStorage, {
    local: noopStorageStore,
    session: noopStorageStore,
  });

  /** Isolated in-memory layer for tests (fresh maps per layer build). */
  static readonly memoryLayer = Layer.sync(BrowserStorage, () => ({
    local: makeInMemoryStorageStore(new Map()),
    session: makeInMemoryStorageStore(new Map()),
  }));
}

/**
 * Creates an inspectable in-memory `BrowserStorage` layer for unit tests.
 */
export const makeMemoryBrowserStorage = () => {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const local = makeInMemoryStorageStore(localMap);
  const session = makeInMemoryStorageStore(sessionMap);

  return {
    layer: Layer.succeed(BrowserStorage, { local, session }),
    local,
    localMap,
    session,
    sessionMap,
  };
};
