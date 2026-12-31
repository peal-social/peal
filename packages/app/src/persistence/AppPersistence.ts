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
export const ANALYTICS_CONSENT_STORAGE_KEY = "peal:analytics-consent";
export const ANALYTICS_NOTICE_VERSION = 1;
export const ANALYTICS_CONSENT_VALID_DAYS = 180;
const ANALYTICS_CONSENT_VALID_MS = ANALYTICS_CONSENT_VALID_DAYS * 24 * 60 * 60 * 1000;
const PLAN_INTENT_STORAGE_KEY = "peal:plan-intent";
const SESSION_USER_STORAGE_KEY = "peal:session:userId";
const SESSION_WORKSPACE_STORAGE_KEY = "peal:session:workspaceId";
const POSTHOG_STORAGE_PREFIX_RE = /^(?:ph_|__ph_)/u;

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

/** The plan someone was signing up for in this tab, as stored. */
export const readPlanIntent = (): string | null =>
  safeGetItem(resolveSessionStorage(), PLAN_INTENT_STORAGE_KEY);

/** Keeps the plan someone is signing up for until they are back in this tab. */
export const savePlanIntent = (plan: string | null): void => {
  const session = resolveSessionStorage();

  if (plan === null) {
    safeRemoveItem(session, PLAN_INTENT_STORAGE_KEY);
  } else {
    safeSetItem(session, PLAN_INTENT_STORAGE_KEY, plan);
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

/** Removes any legacy unconsented `peal:last-login-method` entry written by older builds. */
export const purgeLegacyLastLoginMethodStorage = (storage?: Storage): void => {
  safeRemoveItem(resolveLocalStorage(storage), "peal:last-login-method");
};

export const AnalyticsConsentRecordSchema = Schema.Struct({
  choice: Schema.Literals(["granted", "declined"]),
  decidedAtMs: Schema.Finite,
  noticeVersion: Schema.Int,
  userId: Schema.String,
});
export type AnalyticsConsentRecord = typeof AnalyticsConsentRecordSchema.Type;
const AnalyticsConsentRecordJson = Schema.fromJsonString(AnalyticsConsentRecordSchema);

/** Returns true when `record` matches the current notice version and is within the 180-day window. */
export const isAnalyticsConsentRecordCurrent = (
  record: AnalyticsConsentRecord | null,
  nowMs: number,
): record is AnalyticsConsentRecord => {
  if (
    record === null ||
    record.userId.trim().length === 0 ||
    record.noticeVersion !== ANALYTICS_NOTICE_VERSION ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(record.decidedAtMs)
  ) {
    return false;
  }

  const ageMs = nowMs - record.decidedAtMs;
  return ageMs >= 0 && ageMs < ANALYTICS_CONSENT_VALID_MS;
};

/** Reads the browser's persisted PostHog analytics consent choice, failing closed (`null`) on missing/corrupt/blocked storage. */
export const readAnalyticsConsentRecord = (storage?: Storage): AnalyticsConsentRecord | null => {
  const raw = safeGetItem(resolveLocalStorage(storage), ANALYTICS_CONSENT_STORAGE_KEY);
  if (raw === null || raw.trim().length === 0) {
    return null;
  }

  const maybeRecord = Schema.decodeOption(AnalyticsConsentRecordJson)(raw);
  return Option.isSome(maybeRecord) ? maybeRecord.value : null;
};

/** Persists the signed-in user's analytics consent choice in browser `localStorage`. */
export const saveAnalyticsConsentRecord = (
  record: AnalyticsConsentRecord,
  storage?: Storage,
): void => {
  const maybeRecordJson = Schema.encodeOption(AnalyticsConsentRecordJson)(record);
  if (Option.isSome(maybeRecordJson)) {
    safeSetItem(resolveLocalStorage(storage), ANALYTICS_CONSENT_STORAGE_KEY, maybeRecordJson.value);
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

/** Expires every `ph_*` and `__ph_*` cookie on the current host and parent domains (such as `.peal.social`). */
export const purgePostHogCookies = (): void => {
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

const currentNowMs = (): number => Math.trunc(performance.timeOrigin + performance.now());

/**
 * Purges any legacy or unconsented PostHog browser storage unless an unexpired `granted` record
 * matching the current notice version exists. Always expires legacy `ph_*` / `__ph_*` cookies
 * because app analytics uses host-scoped `localStorage` instead of cross-subdomain cookies.
 */
export const purgeUnconsentedPostHogStorage = (nowMs: number = currentNowMs()): void => {
  const record = readAnalyticsConsentRecord();
  if (isAnalyticsConsentRecordCurrent(record, nowMs) && record.choice === "granted") {
    purgePostHogCookies();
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
  { userId, workspaceId }: PersistedSessionScope,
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

  const maybeLocalMeta = Schema.decodeOption(WorkspaceLocalMetaJson)(raw);
  if (Option.isNone(maybeLocalMeta)) {
    return null;
  }

  if (holdsLegacySecret(raw)) {
    const maybeLocalMetaJson = Schema.encodeOption(WorkspaceLocalMetaJson)(maybeLocalMeta.value);
    if (Option.isSome(maybeLocalMetaJson)) {
      safeSetItem(target, key, maybeLocalMetaJson.value);
    }
  }

  return maybeLocalMeta.value;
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

  const maybeQueryKeyParts = Schema.decodeOption(QueryPersistenceKeyJson)(key);
  if (
    Option.isSome(maybeQueryKeyParts) &&
    maybeQueryKeyParts.value.length > 0 &&
    Predicate.isString(maybeQueryKeyParts.value[0])
  ) {
    return maybeQueryKeyParts.value[0];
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

const wrapEvictionGuardedStorage = (
  storage: Storage,
  { prefix, userId }: { readonly prefix: string; readonly userId: string },
): Storage => {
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

    const maybeCleanedJson = Option.flatMap(
      Schema.decodeOption(WorkspaceLocalMetaJson)(raw),
      Schema.encodeOption(WorkspaceLocalMetaJson),
    );
    if (Option.isSome(maybeCleanedJson)) {
      safeSetItem(target, key, maybeCleanedJson.value);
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
  { userId, workspaceId }: PersistedSessionScope,
  meta: WorkspaceLocalMeta,
  storage?: Storage,
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  const maybeLocalMetaJson = Schema.encodeOption(WorkspaceLocalMetaJson)(meta);
  if (Option.isSome(maybeLocalMetaJson)) {
    safeSetItem(
      resolveLocalStorage(storage),
      workspaceMetaKey(userId, workspaceId),
      maybeLocalMetaJson.value,
    );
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
export const makeAppPersistenceLayer = (
  { userId, workspaceId }: PersistedSessionScope,
  storage?: Storage,
) => {
  const prefix = persistencePrefixFor(userId, workspaceId);
  const browserStorage = isPersistableSessionScope(userId, workspaceId)
    ? resolveWritableLocalStorage(storage)
    : undefined;
  const storageLayer =
    browserStorage !== undefined
      ? KeyValueStore.layerStorage(() =>
          wrapEvictionGuardedStorage(browserStorage, { prefix, userId }),
        )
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
  { userId, workspaceId }: PersistedSessionScope,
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
