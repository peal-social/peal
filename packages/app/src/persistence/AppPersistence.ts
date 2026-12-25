import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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

const safeSetItem = (storage: Storage | undefined, key: string, value: string): boolean => {
  if (storage === undefined) {
    return false;
  }

  try {
    storage.setItem(key, value);

    return true;
  } catch {
    // Ignore storage quota or private-browsing SecurityError.
    return false;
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

export type PostLocalMeta = typeof PostLocalMetaSchema.Type;

const WorkspaceLocalMetaSchema = Schema.Struct({
  logoColor: Schema.optional(Schema.String),
  mediaAssets: Schema.optional(Schema.Array(SampleMediaAsset)),
  postMetaById: Schema.optional(Schema.Record(Schema.String, PostLocalMetaSchema)),
});

export type WorkspaceLocalMeta = typeof WorkspaceLocalMetaSchema.Type;
const WorkspaceLocalMetaJson = Schema.fromJsonString(WorkspaceLocalMetaSchema);
const WorkspaceMediaMetaJson = Schema.fromJsonString(Schema.Array(SampleMediaAsset));
const WorkspacePostsMetaJson = Schema.fromJsonString(
  Schema.Record(Schema.String, PostLocalMetaSchema),
);

/** Secrets older versions kept in the metadata entry: webhook secrets, review and connect links. */
const holdsLegacySecret = (raw: string): boolean =>
  raw.includes('"signingSecret"') ||
  raw.includes('"clientConnectLink"') ||
  raw.includes('"reviewShareLink"');

const workspaceMetaKey = (userId: string, workspaceId: string): string =>
  `${persistencePrefixFor(userId, workspaceId)}meta`;

const workspaceMediaMetaKey = (userId: string, workspaceId: string): string =>
  `${persistencePrefixFor(userId, workspaceId)}media`;

const workspacePostsMetaKey = (userId: string, workspaceId: string): string =>
  `${persistencePrefixFor(userId, workspaceId)}posts`;

const readLegacyMetaEntry = (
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

const readSeparateMediaMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): readonly SampleMediaAsset[] | null => {
  const raw = safeGetItem(resolveLocalStorage(storage), workspaceMediaMetaKey(userId, workspaceId));
  if (raw === null || raw.trim().length === 0) {
    return null;
  }

  const decoded = Schema.decodeOption(WorkspaceMediaMetaJson)(raw);

  return Option.isSome(decoded) ? decoded.value : null;
};

const readSeparatePostsMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): Readonly<Record<string, PostLocalMeta>> | null => {
  const raw = safeGetItem(resolveLocalStorage(storage), workspacePostsMetaKey(userId, workspaceId));
  if (raw === null || raw.trim().length === 0) {
    return null;
  }

  const decoded = Schema.decodeOption(WorkspacePostsMetaJson)(raw);

  return Option.isSome(decoded) ? decoded.value : null;
};

/** Reads only the workspace's persisted media metadata without touching post metadata. */
export const readWorkspaceMediaLocalMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): readonly SampleMediaAsset[] | undefined => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return undefined;
  }

  const separate = readSeparateMediaMeta(userId, workspaceId, storage);
  if (separate !== null) {
    return separate;
  }

  return readLegacyMetaEntry(userId, workspaceId, storage)?.mediaAssets;
};

/** Reads only the workspace's persisted post display metadata without touching media metadata. */
export const readWorkspacePostsLocalMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): Readonly<Record<string, PostLocalMeta>> | undefined => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return undefined;
  }

  const separate = readSeparatePostsMeta(userId, workspaceId, storage);
  if (separate !== null) {
    return separate;
  }

  return readLegacyMetaEntry(userId, workspaceId, storage)?.postMetaById;
};

/** Reads only the workspace's persisted logo color. */
export const readWorkspaceLogoColorLocalMeta = (
  userId: string,
  workspaceId: string,
  storage?: Storage,
): string | undefined => readLegacyMetaEntry(userId, workspaceId, storage)?.logoColor;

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

  const legacy = readLegacyMetaEntry(userId, workspaceId, storage);
  const separateMedia = readSeparateMediaMeta(userId, workspaceId, storage);
  const separatePosts = readSeparatePostsMeta(userId, workspaceId, storage);

  if (legacy === null && separateMedia === null && separatePosts === null) {
    return null;
  }

  const mediaAssets = separateMedia ?? legacy?.mediaAssets;
  const postMetaById = separatePosts ?? legacy?.postMetaById;

  return {
    ...(legacy?.logoColor !== undefined ? { logoColor: legacy.logoColor } : {}),
    ...(mediaAssets !== undefined ? { mediaAssets } : {}),
    ...(postMetaById !== undefined ? { postMetaById } : {}),
  };
};

/** Entries that belong to one user and workspace, as opposed to preferences of the browser. */
const USER_ENTRY_RE = /^peal:[^:]+:[^:]+:/u;

const userEntryKeys = (target: Storage): readonly string[] => {
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key !== null && USER_ENTRY_RE.test(key)) {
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
  cancelPendingWorkspaceMediaLocalMeta();
  const target = resolveLocalStorage(storage);
  if (target === undefined) {
    return;
  }

  for (const key of userEntryKeys(target)) {
    safeRemoveItem(target, key);
  }
};

const MEDIA_PERSIST_DEBOUNCE = Duration.millis(300);

interface PendingMediaPersist {
  readonly cancelState: { cancelled: boolean };
  readonly fiber: Fiber.Fiber<void>;
  readonly mediaAssets: readonly SampleMediaAsset[];
  readonly userId: string;
  readonly workspaceId: string;
}

const pendingMediaPersists = new Map<string, PendingMediaPersist>();
let pageHideFlushBound = false;

const pendingMediaKey = (userId: string, workspaceId: string): string => `${userId}:${workspaceId}`;

const ensurePageHideMediaFlush = (): void => {
  if (pageHideFlushBound || !("addEventListener" in globalThis)) {
    return;
  }
  pageHideFlushBound = true;
  globalThis.addEventListener("pagehide", () => {
    flushPendingWorkspaceMediaLocalMeta();
  });
  if ("document" in globalThis && globalThis.document !== undefined) {
    globalThis.document.addEventListener("visibilitychange", () => {
      if (globalThis.document.visibilityState === "hidden") {
        flushPendingWorkspaceMediaLocalMeta();
      }
    });
  }
};

const drainPendingWorkspaceMedia = (
  userId: string | undefined,
  workspaceId: string | undefined,
  onEntry?: (entry: PendingMediaPersist) => void,
): void => {
  for (const [key, entry] of pendingMediaPersists) {
    const matchesUser = userId === undefined || entry.userId === userId;
    const matchesWs = workspaceId === undefined || entry.workspaceId === workspaceId;
    if (matchesUser && matchesWs) {
      entry.cancelState.cancelled = true;
      pendingMediaPersists.delete(key);
      Effect.runFork(Fiber.interrupt(entry.fiber));
      onEntry?.(entry);
    }
  }
};

/** Cancels any debounced media metadata writes (used on sign-out, erasure, or immediate save). */
export const cancelPendingWorkspaceMediaLocalMeta = (
  userId?: string,
  workspaceId?: string,
): void => {
  drainPendingWorkspaceMedia(userId, workspaceId);
};

const writeSeparateMediaMeta = (
  userId: string,
  workspaceId: string,
  mediaAssets: readonly SampleMediaAsset[],
  target: Storage | undefined,
): boolean => {
  const encoded = Schema.encodeOption(WorkspaceMediaMetaJson)([...mediaAssets]);

  return (
    Option.isSome(encoded) &&
    safeSetItem(target, workspaceMediaMetaKey(userId, workspaceId), encoded.value)
  );
};

const writeSeparatePostsMeta = (
  userId: string,
  workspaceId: string,
  postMetaById: Readonly<Record<string, PostLocalMeta>>,
  target: Storage | undefined,
): boolean => {
  const encoded = Schema.encodeOption(WorkspacePostsMetaJson)({ ...postMetaById });

  return (
    Option.isSome(encoded) &&
    safeSetItem(target, workspacePostsMetaKey(userId, workspaceId), encoded.value)
  );
};

const migrateLegacyMetaToSeparateKeys = (
  userId: string,
  workspaceId: string,
  target: Storage | undefined,
): boolean => {
  const legacy = readLegacyMetaEntry(userId, workspaceId, target);
  if (legacy === null) {
    return true;
  }

  if (
    legacy.mediaAssets !== undefined &&
    readSeparateMediaMeta(userId, workspaceId, target) === null &&
    !writeSeparateMediaMeta(userId, workspaceId, legacy.mediaAssets, target)
  ) {
    return false;
  }
  if (
    legacy.postMetaById !== undefined &&
    readSeparatePostsMeta(userId, workspaceId, target) === null &&
    !writeSeparatePostsMeta(userId, workspaceId, legacy.postMetaById, target)
  ) {
    return false;
  }

  return true;
};

const scrubLegacyPostMeta = (
  userId: string,
  workspaceId: string,
  target: Storage | undefined,
): void => {
  const legacy = readLegacyMetaEntry(userId, workspaceId, target);
  if (legacy === null || legacy.postMetaById === undefined) {
    return;
  }

  if (
    legacy.mediaAssets !== undefined &&
    readSeparateMediaMeta(userId, workspaceId, target) === null &&
    !writeSeparateMediaMeta(userId, workspaceId, legacy.mediaAssets, target)
  ) {
    return;
  }

  const metaKey = workspaceMetaKey(userId, workspaceId);
  if (legacy.logoColor === undefined) {
    safeRemoveItem(target, metaKey);

    return;
  }

  const encoded = Schema.encodeOption(WorkspaceLocalMetaJson)({ logoColor: legacy.logoColor });
  if (Option.isSome(encoded)) {
    safeSetItem(target, metaKey, encoded.value);
  }
};

/** Persists only the workspace's logo color without rewriting media or post metadata. */
export const saveWorkspaceLogoColorLocalMeta = (
  userId: string,
  workspaceId: string,
  logoColor: string,
  storage?: Storage,
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  const target = resolveLocalStorage(storage);
  if (!migrateLegacyMetaToSeparateKeys(userId, workspaceId, target)) {
    return;
  }

  const encoded = Schema.encodeOption(WorkspaceLocalMetaJson)({ logoColor });
  if (Option.isSome(encoded)) {
    safeSetItem(target, workspaceMetaKey(userId, workspaceId), encoded.value);
  }
};

/** Persists only the workspace's media metadata without rewriting post metadata. */
export const saveWorkspaceMediaLocalMeta = (
  userId: string,
  workspaceId: string,
  mediaAssets: readonly SampleMediaAsset[],
  storage?: Storage,
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  cancelPendingWorkspaceMediaLocalMeta(userId, workspaceId);
  writeSeparateMediaMeta(userId, workspaceId, mediaAssets, resolveLocalStorage(storage));
};

/** Flushes any debounced media metadata writes synchronously (e.g. on route change, save, or pagehide). */
export const flushPendingWorkspaceMediaLocalMeta = (
  userId?: string,
  workspaceId?: string,
): void => {
  drainPendingWorkspaceMedia(userId, workspaceId, (entry) => {
    saveWorkspaceMediaLocalMeta(entry.userId, entry.workspaceId, entry.mediaAssets);
  });
};

/** Debounces media alt-text persistence so typing never rewrites localStorage on every keystroke. */
export const scheduleWorkspaceMediaLocalMeta = (
  userId: string,
  workspaceId: string,
  mediaAssets: readonly SampleMediaAsset[],
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  ensurePageHideMediaFlush();
  const key = pendingMediaKey(userId, workspaceId);
  const existing = pendingMediaPersists.get(key);
  if (existing !== undefined) {
    existing.cancelState.cancelled = true;
    pendingMediaPersists.delete(key);
    Effect.runFork(Fiber.interrupt(existing.fiber));
  }

  const snapshot = [...mediaAssets];
  const cancelState = { cancelled: false };
  const fiber = Effect.runFork(
    Effect.sleep(MEDIA_PERSIST_DEBOUNCE).pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (cancelState.cancelled || pendingMediaPersists.get(key)?.cancelState !== cancelState) {
            return;
          }
          pendingMediaPersists.delete(key);
          saveWorkspaceMediaLocalMeta(userId, workspaceId, snapshot);
        }),
      ),
    ),
  );

  pendingMediaPersists.set(key, {
    cancelState,
    fiber,
    mediaAssets: snapshot,
    userId,
    workspaceId,
  });
};

/** Persists only the workspace's sparse post metadata without rewriting media or logo metadata. */
export const saveWorkspacePostsLocalMeta = (
  userId: string,
  workspaceId: string,
  postMetaById: Readonly<Record<string, PostLocalMeta>>,
  storage?: Storage,
): void => {
  if (userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return;
  }

  const target = resolveLocalStorage(storage);
  const key = workspacePostsMetaKey(userId, workspaceId);
  if (Object.keys(postMetaById).length === 0) {
    scrubLegacyPostMeta(userId, workspaceId, target);
    safeRemoveItem(target, key);

    return;
  }

  writeSeparatePostsMeta(userId, workspaceId, postMetaById, target);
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

  if (meta.logoColor !== undefined) {
    saveWorkspaceLogoColorLocalMeta(userId, workspaceId, meta.logoColor, storage);
  }
  if (meta.mediaAssets !== undefined) {
    saveWorkspaceMediaLocalMeta(userId, workspaceId, meta.mediaAssets, storage);
  }
  if (meta.postMetaById !== undefined) {
    saveWorkspacePostsLocalMeta(userId, workspaceId, meta.postMetaById, storage);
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
 * Provides Effect UI `QueryPersistence` backed by browser `localStorage` when available and writable,
 * falling back cleanly to in-memory `KeyValueStore` in SSR/tests/sandboxed iframes.
 */
export const makeAppPersistenceLayer = (userId: string, workspaceId: string, storage?: Storage) => {
  const browserStorage = resolveWritableLocalStorage(storage);
  const storageLayer =
    browserStorage !== undefined
      ? KeyValueStore.layerStorage(() => browserStorage)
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
  cancelPendingWorkspaceMediaLocalMeta(userId);
  const target = resolveLocalStorage(storage);

  if (target === undefined || userId.trim().length === 0) {
    return 0;
  }

  const userPrefix = `peal:${userId}:`;
  const keysToRemove: string[] = [];

  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);

      if (key !== null && key.startsWith(userPrefix)) {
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
  cancelPendingWorkspaceMediaLocalMeta(userId, workspaceId);
  const target = resolveLocalStorage(storage);

  if (target === undefined || userId.trim().length === 0 || workspaceId.trim().length === 0) {
    return 0;
  }

  const prefix = persistencePrefixFor(userId, workspaceId);
  const keysToRemove: string[] = [];

  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);

      if (key !== null && key.startsWith(prefix)) {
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
