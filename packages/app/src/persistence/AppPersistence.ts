import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { QueryPersistence } from "effect/ui";

export const APP_CACHE_VERSION = "2.0.0";
export const THEME_STORAGE_KEY = "peal:theme";

export type PersistedTheme = "system" | "light" | "dark";

/** Builds the user+workspace-scoped localStorage prefix so distinct users never share cached reads. */
export const persistencePrefixFor = (userId: string, workspaceId: string): string =>
  `peal:${userId}:${workspaceId}:`;

const hasBrowserStorage = (): boolean => "localStorage" in globalThis;

/** Reads the user's persisted theme preference (`system`, `light`, or `dark`), safe in SSR/tests. */
export const readThemePreference = (storage?: Storage): PersistedTheme => {
  const target = storage ?? (hasBrowserStorage() ? globalThis.localStorage : undefined);

  if (target === undefined) {
    return "system";
  }

  const stored = target.getItem(THEME_STORAGE_KEY);

  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }

  return "system";
};

/** Persists the user's theme preference cleanly in browser `localStorage`. */
export const saveThemePreference = (theme: PersistedTheme, storage?: Storage): void => {
  const target = storage ?? (hasBrowserStorage() ? globalThis.localStorage : undefined);

  if (target !== undefined) {
    target.setItem(THEME_STORAGE_KEY, theme);
  }
};

/**
 * Provides Effect UI `QueryPersistence` backed by browser `localStorage` when available,
 * falling back cleanly to in-memory `KeyValueStore` in SSR/test hosts.
 */
export const makeAppPersistenceLayer = (userId: string, workspaceId: string) => {
  const storageLayer = hasBrowserStorage()
    ? KeyValueStore.layerStorage(() => globalThis.localStorage)
    : KeyValueStore.layerMemory;

  return QueryPersistence.layerKvs({
    maxAge: "7 days",
    prefix: persistencePrefixFor(userId, workspaceId),
    version: APP_CACHE_VERSION,
  }).pipe(Layer.provide(storageLayer));
};

/**
 * Evicts all persisted Effect UI query entries belonging to `userId` from `localStorage`.
 * Called on sign-out and on workspace/account erasure so no private read cache lingers.
 */
export const clearUserPersistence = (userId: string, storage?: Storage): number => {
  const target = storage ?? (hasBrowserStorage() ? globalThis.localStorage : undefined);

  if (target === undefined) {
    return 0;
  }

  const userPrefix = `peal:${userId}:`;
  const keysToRemove: string[] = [];

  for (let index = 0; index < target.length; index += 1) {
    const key = target.key(index);

    if (key !== null && key.startsWith(userPrefix)) {
      keysToRemove.push(key);
    }
  }

  for (const key of keysToRemove) {
    target.removeItem(key);
  }

  return keysToRemove.length;
};
