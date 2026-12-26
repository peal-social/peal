import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { QueryPersistence } from "effect/ui";
import { SampleMediaAsset } from "../state/WorkspaceData.ts";

export const APP_CACHE_VERSION = "2.3.0";
export const THEME_STORAGE_KEY = "peal:theme";
export const ONBOARDING_STORAGE_KEY = "peal:onboarding";
export const DEFAULT_WORKSPACE_STORAGE_KEY = "peal:default-workspace";
export const LAST_LOGIN_METHOD_COOKIE_NAME = "better-auth.last_used_login_method";
export const LAST_LOGIN_METHOD_STORAGE_KEY = "peal:last-login-method";
export const ANALYTICS_CONSENT_STORAGE_KEY = "peal:analytics-consent";
const SESSION_USER_STORAGE_KEY = "peal:session:userId";
const SESSION_WORKSPACE_STORAGE_KEY = "peal:session:workspaceId";
const POSTHOG_STORAGE_PREFIX_RE = /^(?:ph_|__ph_)/u;

export type LastLoginMethod = "google" | "github" | "saml" | "email";
export type PersistedTheme = "system" | "light" | "dark";
export type PersistedOnboardingRole = "creator" | "agency";

/** Builds the user+workspace-scoped localStorage prefix so distinct users never share cached reads. */
export const persistencePrefixFor = (userId: string, workspaceId: string): string =>
  `peal:${userId}:${workspaceId}:`;

const resolveLocalStorage = (storage?: Storage): Storage | undefined => {
  if (storage !== undefined) {
    return storage;
  }

  try {
    return "localStorage" in globalThis ? globalThis.localStorage : undefined;
  } catch {
    return undefined;
  }
};

const resolveSessionStorage = (): Storage | undefined => {
  try {
    return "sessionStorage" in globalThis ? globalThis.sessionStorage : undefined;
  } catch {
    return undefined;
  }
};

const safeGetItem = (storage: Storage | undefined, key: string): string | null => {
  if (storage === undefined) {
    return null;
  }

  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

const safeSetItem = (storage: Storage | undefined, key: string, value: string): void => {
  if (storage === undefined) {
    return;
  }

  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-browsing SecurityError.
  }
};

const safeRemoveItem = (storage: Storage | undefined, key: string): void => {
  if (storage === undefined) {
    return;
  }

  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage quota or private-browsing SecurityError.
  }
};

/** Synchronizes the root `<html>` `.dark` class with the active theme so no pre-paint dark FOUC persists. */
export const syncDocumentThemeClass = (theme: PersistedTheme, systemDark: boolean): void => {
  const dark = theme === "dark" || (theme === "system" && systemDark);
  try {
    if ("document" in globalThis && globalThis.document?.documentElement !== undefined) {
      globalThis.document.documentElement.classList.toggle("dark", dark);
    }
  } catch {
    // Ignore non-DOM hosts.
  }
};

/** Reads the user's persisted theme preference (`system`, `light`, or `dark`), safe in SSR/tests/private mode. */
export const readThemePreference = (storage?: Storage): PersistedTheme => {
  const stored = safeGetItem(resolveLocalStorage(storage), THEME_STORAGE_KEY);

  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }

  return "system";
};

/** Persists the user's theme preference cleanly in browser `localStorage`. */
export const saveThemePreference = (theme: PersistedTheme, storage?: Storage): void => {
  safeSetItem(resolveLocalStorage(storage), THEME_STORAGE_KEY, theme);
};

/** Reads the user's onboarding selection (`creator` | `agency` | `null`), safe in SSR/tests/private mode. */
export const readOnboardingRole = (storage?: Storage): PersistedOnboardingRole | null => {
  const stored = safeGetItem(resolveLocalStorage(storage), ONBOARDING_STORAGE_KEY);

  if (stored === "creator" || stored === "agency") {
    return stored;
  }

  return null;
};

/** Persists the user's onboarding selection cleanly in browser `localStorage`. */
export const saveOnboardingRole = (
  role: PersistedOnboardingRole | null,
  storage?: Storage,
): void => {
  const target = resolveLocalStorage(storage);

  if (role === null) {
    safeRemoveItem(target, ONBOARDING_STORAGE_KEY);
  } else {
    safeSetItem(target, ONBOARDING_STORAGE_KEY, role);
  }
};

/** Reads the user's preferred default workspace slug used for `/` redirects. */
export const readDefaultWorkspaceSlug = (storage?: Storage, fallback = ""): string => {
  const stored = safeGetItem(resolveLocalStorage(storage), DEFAULT_WORKSPACE_STORAGE_KEY);

  return stored !== null && stored.trim().length > 0 ? stored.trim() : fallback;
};

/** Persists the user's preferred default workspace slug cleanly in browser `localStorage`. */
export const saveDefaultWorkspaceSlug = (slug: string, storage?: Storage): void => {
  const trimmed = slug.trim();
  const target = resolveLocalStorage(storage);

  if (trimmed.length === 0) {
    safeRemoveItem(target, DEFAULT_WORKSPACE_STORAGE_KEY);
  } else {
    safeSetItem(target, DEFAULT_WORKSPACE_STORAGE_KEY, trimmed);
  }
};

const parseLastLoginMethod = (raw: string | null | undefined): LastLoginMethod | null => {
  const normalized = raw?.trim().toLowerCase() ?? "";
  if (
    normalized === "google" ||
    normalized === "github" ||
    normalized === "saml" ||
    normalized === "email"
  ) {
    return normalized;
  }

  return null;
};

const readCookieValue = (name: string): string | null => {
  if (!("document" in globalThis)) {
    return null;
  }

  const rawCookies = globalThis.document.cookie;
  if (rawCookies.length === 0) {
    return null;
  }

  const prefix = `${name}=`;
  for (const part of rawCookies.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }

  return null;
};

/** Reads the user's last used sign-in method from Better Auth's `lastLoginMethod` cookie (or localStorage fallback). */
export const readLastLoginMethod = (storage?: Storage): LastLoginMethod | null => {
  const fromCookie = parseLastLoginMethod(readCookieValue(LAST_LOGIN_METHOD_COOKIE_NAME));
  if (fromCookie !== null) {
    return fromCookie;
  }

  return parseLastLoginMethod(
    safeGetItem(resolveLocalStorage(storage), LAST_LOGIN_METHOD_STORAGE_KEY),
  );
};

/** Mirrors the user's last used sign-in method in `localStorage` for split-origin deployments alongside Better Auth's cookie. */
export const saveLastLoginMethod = (method: LastLoginMethod, storage?: Storage): void => {
  safeSetItem(resolveLocalStorage(storage), LAST_LOGIN_METHOD_STORAGE_KEY, method);
};

export const AnalyticsConsentRecordSchema = Schema.Struct({
  choice: Schema.Literals(["granted", "declined"]),
  decidedAtMs: Schema.Finite,
  noticeVersion: Schema.Int,
  userId: Schema.String,
});
export type AnalyticsConsentRecord = typeof AnalyticsConsentRecordSchema.Type;
const AnalyticsConsentRecordJson = Schema.fromJsonString(AnalyticsConsentRecordSchema);

/** Reads the browser's persisted PostHog analytics consent choice, failing closed (`null`) on missing/corrupt/blocked storage. */
export const readAnalyticsConsentRecord = (storage?: Storage): AnalyticsConsentRecord | null => {
  const raw = safeGetItem(resolveLocalStorage(storage), ANALYTICS_CONSENT_STORAGE_KEY);
  if (raw === null || raw.trim().length === 0) {
    return null;
  }

  const decoded = Schema.decodeOption(AnalyticsConsentRecordJson)(raw);
  return Option.isSome(decoded) ? decoded.value : null;
};

/** Persists the signed-in user's analytics consent choice in browser `localStorage`. */
export const saveAnalyticsConsentRecord = (
  record: AnalyticsConsentRecord,
  storage?: Storage,
): void => {
  const encoded = Schema.encodeOption(AnalyticsConsentRecordJson)(record);
  if (Option.isSome(encoded)) {
    safeSetItem(resolveLocalStorage(storage), ANALYTICS_CONSENT_STORAGE_KEY, encoded.value);
  }
};

/** Removes the persisted analytics consent record (called on account deletion). */
export const clearAnalyticsConsentRecord = (storage?: Storage): void => {
  safeRemoveItem(resolveLocalStorage(storage), ANALYTICS_CONSENT_STORAGE_KEY);
};

const purgeStorageWithPostHogPrefix = (storage: Storage | undefined): void => {
  if (storage === undefined) {
    return;
  }

  const keysToRemove: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && POSTHOG_STORAGE_PREFIX_RE.test(key)) {
        keysToRemove.push(key);
      }
    }
  } catch {
    // Ignore blocked or throwing storage enumeration.
  }

  for (const key of keysToRemove) {
    safeRemoveItem(storage, key);
  }
};

const parentCookieDomainsFor = (hostname: string): readonly string[] => {
  const trimmed = hostname.trim();
  if (trimmed.length === 0 || !trimmed.includes(".")) {
    return [];
  }

  const labels = trimmed.split(".").filter((part) => part.length > 0);
  const domains: string[] = [];
  for (let index = 0; index <= labels.length - 2; index += 1) {
    domains.push(`.${labels.slice(index).join(".")}`);
  }
  return domains;
};

const readBrowserHostname = (): string => {
  try {
    const candidate =
      "location" in globalThis
        ? globalThis.location?.hostname
        : globalThis.window?.location?.hostname;
    return Predicate.isString(candidate) ? candidate : "";
  } catch {
    return "";
  }
};

const extractPostHogCookieNames = (rawCookies: string): readonly string[] => {
  const names: string[] = [];
  for (const part of rawCookies.split(";")) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf("=");
    const name = (eqIdx >= 0 ? trimmed.slice(0, eqIdx) : trimmed).trim();
    if (POSTHOG_STORAGE_PREFIX_RE.test(name)) {
      names.push(name);
    }
  }
  return names;
};

const expireCookieSafely = (name: string, domain?: string): void => {
  const suffix = domain === undefined ? "" : `; domain=${domain}`;
  try {
    globalThis.document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/${suffix}`;
  } catch {
    // Ignore blocked cookie writes.
  }
};

const purgePostHogCookies = (): void => {
  let rawCookies = "";
  try {
    if (!("document" in globalThis)) {
      return;
    }
    rawCookies = globalThis.document.cookie;
  } catch {
    return;
  }

  if (rawCookies.length === 0) {
    return;
  }

  const domains = parentCookieDomainsFor(readBrowserHostname());
  for (const name of extractPostHogCookieNames(rawCookies)) {
    expireCookieSafely(name);
    for (const domain of domains) {
      expireCookieSafely(name, domain);
    }
  }
};

/** Removes every `ph_*` and `__ph_*` key from localStorage, sessionStorage, and cookies. */
export const purgePostHogBrowserStorage = (): void => {
  purgeStorageWithPostHogPrefix(resolveLocalStorage());
  purgeStorageWithPostHogPrefix(resolveSessionStorage());
  purgePostHogCookies();
};

/** Purges any legacy or unconsented PostHog browser storage unless an explicit `granted` record exists. */
export const purgeUnconsentedPostHogStorage = (): void => {
  const record = readAnalyticsConsentRecord();
  if (record?.choice === "granted") {
    return;
  }

  purgePostHogBrowserStorage();
};

export interface PersistedSessionScope {
  readonly userId: string;
  readonly workspaceId: string;
}

/** Reads the current browser session's persistence scope (real signed-in user/workspace, never hardcoded sample IDs). */
export const readPersistedSessionScope = (): PersistedSessionScope => {
  const session = resolveSessionStorage();
  const userId = safeGetItem(session, SESSION_USER_STORAGE_KEY)?.trim() ?? "";
  const workspaceId = safeGetItem(session, SESSION_WORKSPACE_STORAGE_KEY)?.trim() ?? "";

  return {
    userId: userId.length > 0 ? userId : "anonymous",
    workspaceId: workspaceId.length > 0 ? workspaceId : "pending",
  };
};

/** Returns the last-used workspace ID in this tab when it belongs to `userId`. */
export const readPersistedSessionWorkspaceId = (userId: string): string | null => {
  if (userId.trim().length === 0) {
    return null;
  }

  const scope = readPersistedSessionScope();
  if (
    scope.userId !== userId ||
    scope.workspaceId === "pending" ||
    scope.workspaceId.length === 0
  ) {
    return null;
  }

  return scope.workspaceId;
};

/** Records the signed-in user and workspace ID in `sessionStorage` for scoped client cache keys. */
export const savePersistedSessionScope = (userId: string, workspaceId: string): void => {
  const session = resolveSessionStorage();

  if (userId.trim().length > 0) {
    safeSetItem(session, SESSION_USER_STORAGE_KEY, userId.trim());
  }

  if (workspaceId.trim().length > 0) {
    safeSetItem(session, SESSION_WORKSPACE_STORAGE_KEY, workspaceId.trim());
  } else {
    safeRemoveItem(session, SESSION_WORKSPACE_STORAGE_KEY);
  }
};

/** Clears session persistence scope markers on sign-out or account deletion. */
export const clearPersistedSessionScope = (): void => {
  const session = resolveSessionStorage();
  safeRemoveItem(session, SESSION_USER_STORAGE_KEY);
  safeRemoveItem(session, SESSION_WORKSPACE_STORAGE_KEY);
};

const PostLocalMetaSchema = Schema.Struct({
  firstComment: Schema.optional(Schema.String),
  linkedAdCampaignId: Schema.optional(Schema.NullOr(Schema.String)),
  liveVerified: Schema.optional(Schema.Boolean),
  liveVerifiedNote: Schema.optional(Schema.NullOr(Schema.String)),
  sortOrder: Schema.optional(Schema.Finite),
  title: Schema.optional(Schema.String),
  xThreadFollowUpOverride: Schema.optional(Schema.String),
});

const WorkspaceLocalMetaSchema = Schema.Struct({
  logoColor: Schema.optional(Schema.String),
  mediaAssets: Schema.optional(Schema.Array(SampleMediaAsset)),
  postMetaById: Schema.optional(Schema.Record(Schema.String, PostLocalMetaSchema)),
});

export type WorkspaceLocalMeta = typeof WorkspaceLocalMetaSchema.Type;
const WorkspaceLocalMetaJson = Schema.fromJsonString(WorkspaceLocalMetaSchema);

/** Secrets older versions kept in the metadata entry: webhook secrets, review and connect links. */
const holdsLegacySecret = (raw: string): boolean =>
  raw.includes('"signingSecret"') ||
  raw.includes('"clientConnectLink"') ||
  raw.includes('"reviewShareLink"');

const workspaceMetaKey = (userId: string, workspaceId: string): string =>
  `${persistencePrefixFor(userId, workspaceId)}meta`;

/**
 * Reads user+workspace-scoped client-retained metadata (uploaded media references and post
 * display metadata) so reloads preserve items without a backend list endpoint, while strictly
 * isolated per user+workspace. Review and connect links are secrets: they stay in memory only.
 */
export const readWorkspaceLocalMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): WorkspaceLocalMeta | null => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return null;
  }

  const target = resolveLocalStorage(storage);
  const key = workspaceMetaKey(userId, workspaceId);
  const raw = safeGetItem(target, key);
  if (raw === null || raw.trim().length === 0) {
    return null;
  }

  const decoded = Schema.decodeOption(WorkspaceLocalMetaJson)(raw);
  if (Option.isNone(decoded)) {
    return null;
  }

  if (holdsLegacySecret(raw)) {
    const resaved = Schema.encodeOption(WorkspaceLocalMetaJson)(decoded.value);
    if (Option.isSome(resaved)) {
      safeSetItem(target, key, resaved.value);
    }
  }

  return decoded.value;
};

/** Entries that belong to one user and workspace, as opposed to preferences of the browser. */
const USER_ENTRY_RE = /^peal:[^:]+:[^:]+:/u;

const QueryPersistenceKeyJson = Schema.fromJsonString(Schema.Array(Schema.Unknown));

/**
 * Extracts the logical `peal:<user>:<workspace>:` prefix for both raw metadata keys
 * (`peal:u:w:meta`) and Effect UI `QueryPersistence.layerKvs` keys
 * (`["peal:u:w:","queryName","argsJson"]`).
 */
const persistenceKeyPrefixOf = (key: string): string => {
  if (!key.startsWith("[")) {
    return key;
  }

  const decoded = Schema.decodeOption(QueryPersistenceKeyJson)(key);
  if (Option.isSome(decoded) && decoded.value.length > 0 && Predicate.isString(decoded.value[0])) {
    return decoded.value[0];
  }

  return key;
};

interface StorageEvictionState {
  all: number;
  readonly users: Map<string, number>;
  readonly workspaces: Map<string, number>;
}

const storageEvictionStates = new WeakMap<Storage, StorageEvictionState>();

const evictionStateFor = (storage: Storage): StorageEvictionState => {
  const existing = storageEvictionStates.get(storage);
  if (existing !== undefined) {
    return existing;
  }

  const created: StorageEvictionState = {
    all: 0,
    users: new Map(),
    workspaces: new Map(),
  };
  storageEvictionStates.set(storage, created);
  return created;
};

const markAllPersistenceEvicted = (storage: Storage): void => {
  evictionStateFor(storage).all += 1;
};

const markUserPersistenceEvicted = (storage: Storage, userId: string): void => {
  const state = evictionStateFor(storage);
  state.users.set(userId, (state.users.get(userId) ?? 0) + 1);
};

const markWorkspacePersistenceEvicted = (storage: Storage, prefix: string): void => {
  const state = evictionStateFor(storage);
  state.workspaces.set(prefix, (state.workspaces.get(prefix) ?? 0) + 1);
};

const isPersistableSessionScope = (userId: string, workspaceId: string): boolean => {
  const trimmedUser = userId.trim();
  const trimmedWorkspace = workspaceId.trim();
  return (
    trimmedUser.length > 0 &&
    trimmedWorkspace.length > 0 &&
    trimmedUser !== "anonymous" &&
    trimmedWorkspace !== "pending"
  );
};

const wrapEvictionGuardedStorage = (storage: Storage, userId: string, prefix: string): Storage => {
  const state = evictionStateFor(storage);
  const baselineAll = state.all;
  const baselineUser = state.users.get(userId) ?? 0;
  const baselineWorkspace = state.workspaces.get(prefix) ?? 0;
  const isEvicted = (): boolean =>
    state.all !== baselineAll ||
    (state.users.get(userId) ?? 0) !== baselineUser ||
    (state.workspaces.get(prefix) ?? 0) !== baselineWorkspace;

  return {
    clear: () => {
      storage.clear();
    },
    getItem: (key) => (isEvicted() ? null : storage.getItem(key)),
    key: (index) => storage.key(index),
    get length(): number {
      return storage.length;
    },
    removeItem: (key) => {
      storage.removeItem(key);
    },
    setItem: (key, value) => {
      if (isEvicted()) {
        return;
      }
      storage.setItem(key, value);
    },
  };
};

const userEntryKeys = (target: Storage): readonly string[] => {
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key !== null && USER_ENTRY_RE.test(persistenceKeyPrefixOf(key))) {
        keys.push(key);
      }
    }
  } catch {
    // Ignore blocked or throwing storage enumeration.
  }

  return keys;
};

/**
 * Removes the secrets older versions stored, for every user of this browser profile. Runs on each
 * start, because nobody may ever sign in again as the user an entry belongs to.
 */
export const purgeStoredSecrets = (storage?: Storage): void => {
  const target = resolveLocalStorage(storage);
  if (target === undefined) {
    return;
  }

  for (const key of userEntryKeys(target)) {
    const raw = safeGetItem(target, key);
    if (raw === null || !holdsLegacySecret(raw) || !key.endsWith(":meta")) {
      continue;
    }

    const cleaned = Option.flatMap(
      Schema.decodeOption(WorkspaceLocalMetaJson)(raw),
      Schema.encodeOption(WorkspaceLocalMetaJson),
    );
    if (Option.isSome(cleaned)) {
      safeSetItem(target, key, cleaned.value);
    } else {
      safeRemoveItem(target, key);
    }
  }
};

/** Evicts what every user of this browser profile left behind, once the session is known to be over. */
export const clearAllUserPersistence = (storage?: Storage): void => {
  const target = resolveLocalStorage(storage);
  if (target === undefined) {
    return;
  }

  markAllPersistenceEvicted(target);

  for (const key of userEntryKeys(target)) {
    safeRemoveItem(target, key);
  }
};

/** Persists user+workspace-scoped client-retained metadata (never storing webhook signing secrets or share links; evicted on sign-out/erasure). */
export const saveWorkspaceLocalMeta = (
  userId: string,
  workspaceId: string,
  meta: WorkspaceLocalMeta,
  storage?: Storage,
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  const encoded = Schema.encodeOption(WorkspaceLocalMetaJson)(meta);
  if (Option.isSome(encoded)) {
    safeSetItem(resolveLocalStorage(storage), workspaceMetaKey(userId, workspaceId), encoded.value);
  }
};

const resolveWritableLocalStorage = (storage?: Storage): Storage | undefined => {
  const candidate = resolveLocalStorage(storage);
  if (candidate === undefined) {
    return undefined;
  }

  const probeKey = "__peal_storage_probe__";
  try {
    candidate.setItem(probeKey, "1");
    candidate.removeItem(probeKey);

    return candidate;
  } catch {
    return undefined;
  }
};

/**
 * Provides Effect UI `QueryPersistence` backed by browser `localStorage` when available, writable,
 * and scoped to a real user+workspace, falling back cleanly to in-memory `KeyValueStore` in
 * unauthenticated boots, SSR/tests, and sandboxed iframes.
 */
export const makeAppPersistenceLayer = (userId: string, workspaceId: string, storage?: Storage) => {
  const prefix = persistencePrefixFor(userId, workspaceId);
  const browserStorage = isPersistableSessionScope(userId, workspaceId)
    ? resolveWritableLocalStorage(storage)
    : undefined;
  const storageLayer =
    browserStorage !== undefined
      ? KeyValueStore.layerStorage(() => wrapEvictionGuardedStorage(browserStorage, userId, prefix))
      : KeyValueStore.layerMemory;

  return QueryPersistence.layerKvs({
    maxAge: "7 days",
    prefix,
    version: APP_CACHE_VERSION,
  }).pipe(Layer.provide(storageLayer));
};

/**
 * Evicts all persisted Effect UI query entries belonging to `userId` from `localStorage`.
 * Called on sign-out and on workspace/account erasure so no private read cache lingers.
 */
export const clearUserPersistence = (userId: string, storage?: Storage): number => {
  const target = resolveLocalStorage(storage);

  if (target === undefined || userId.trim().length === 0) {
    return 0;
  }

  markUserPersistenceEvicted(target, userId);

  const userPrefix = `peal:${userId}:`;
  const keysToRemove: string[] = [];

  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);

      if (key !== null && persistenceKeyPrefixOf(key).startsWith(userPrefix)) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      target.removeItem(key);
    }
  } catch {
    return keysToRemove.length;
  }

  return keysToRemove.length;
};

/** Evicts persisted Effect UI query entries for a single workspace belonging to `userId`. */
export const clearWorkspacePersistence = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): number => {
  const target = resolveLocalStorage(storage);

  if (target === undefined || userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return 0;
  }

  const prefix = persistencePrefixFor(userId, workspaceId);
  markWorkspacePersistenceEvicted(target, prefix);
  const keysToRemove: string[] = [];

  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);

      if (key !== null && persistenceKeyPrefixOf(key).startsWith(prefix)) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      target.removeItem(key);
    }
  } catch {
    return keysToRemove.length;
  }

  return keysToRemove.length;
};
