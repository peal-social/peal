import type { PlanTier } from "@peal/shared/Pricing";
import * as Predicate from "effect/Predicate";
import * as Struct from "effect/Struct";
import type {
  CaptureResult,
  CapturedNetworkRequest,
  JsonRecord,
  JsonType,
  PostHog,
  Properties,
} from "posthog-js";
import { purgePostHogBrowserStorage, purgePostHogCookies } from "../persistence/AppPersistence.ts";
import { isReservedAddress } from "../state/WorkspaceAddress.ts";

type PostHogClientEvent =
  | "ad_change_approved"
  | "ad_change_proposed"
  | "ad_change_rolled_back"
  | "client_error"
  | "connection_connected"
  | "mcp_snippet_copied"
  | "post_published"
  | "post_scheduled"
  | "review_batch_approved"
  | "subscription_cancelled"
  | "workspace_switched";

interface PostHogClientConfig {
  readonly apiKey: string | undefined;
  readonly relayHost?: string;
}

type PostHogProps = Readonly<Record<string, string | number | boolean>>;

interface PendingPostHogCapture {
  readonly _tag: "capture";
  readonly event: string;
  readonly properties?: PostHogProps;
}

/** The part of posthog-js Peal uses, so tests can supply a stand-in. */
export type PostHogSdk = Pick<
  PostHog,
  | "capture"
  | "get_session_id"
  | "group"
  | "identify"
  | "opt_in_capturing"
  | "opt_out_capturing"
  | "reset"
  | "startSessionRecording"
  | "stopSessionRecording"
> & {
  readonly init: (token: string, config?: Parameters<PostHog["init"]>[1], name?: string) => unknown;
};

type PostHogPhase =
  | { readonly _tag: "Off" }
  | { readonly _tag: "Loading"; readonly queue: PendingPostHogCapture[] }
  | { readonly _tag: "On"; readonly client: PostHogSdk };

interface PostHogTarget {
  readonly apiKey: string;
  readonly relayHost: string;
}

interface PostHogContext {
  group: { readonly planTier: PlanTier; readonly workspaceId: string } | null;
  identity: { readonly distinctId: string } | null;
  path: string | null;
}

const MAX_PENDING_ACTIONS = 40;
const ERROR_DEDUP_WINDOW_MS = 60_000;
const MAX_ERROR_REPORTS_PER_WINDOW = 20;
const MAX_DEDUP_ENTRIES = 128;
const MAX_SCRUBBED_MESSAGE_LENGTH = 200;
const MAX_SCRUBBED_FILENAME_LENGTH = 160;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/giu;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu;
const DISCORD_WEBHOOK_URL_RE =
  /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>)]+/giu;
const SECRET_PREFIX_RE =
  /\b(?:(?:peal_sk_|peal_mcp_|peal_dev_|peal_scim_|sk_live_|sk_test_|rk_live_|rk_test_|whsec_|phx_|phc_|github_pat_)[A-Za-z0-9._-]{6,}|re_(?:live|test)_[A-Za-z0-9_-]+|re_[A-Za-z0-9]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:rev_|con_)[A-Za-z0-9._-]{8,}|cs_[0-9a-f]{24}|acs_[0-9a-f]{20}|(?:sk-ant-|sk-proj-|xaat-|xapt-|xox[baprs]-)[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|EAA[A-Za-z0-9]{20,})\b/gu;
const INLINE_URL_RE = /https?:\/\/[^\s"'<>()]+/giu;
const URL_WITH_QUERY_OR_HASH_RE = /(https?:\/\/[^\s?#]+)[?#][^\s]*/giu;
const LONG_TOKEN_BLOB_RE = /\b[A-Za-z0-9_-]{32,}\b/gu;
const SENSITIVE_ROUTE_RE = /^\/(api\/public\/)?(review|connect|invite)\/[^/]+/u;
const VISITOR_ROUTE_RE = /^\/(?:api\/public\/)?(?:review|connect|invite)(?:\/|$)/u;
const INLINE_SENSITIVE_ROUTE_RE =
  /\/(api\/public\/)?(review|connect|invite)\/[^/\s"'<>?#);]+(?:[?#][^\s"'<>);]*)?/gu;
const MAX_SCRUB_DEPTH = 16;
const GZIP_MAGIC = "\u001F\u008B";
const PROFILE_PROPERTY_KEYS = new Set(["$group_set", "$set", "$set_once"]);

const POSTHOG_URL_PROPERTY_KEYS = new Set([
  "$current_url",
  "$el_attr__href",
  "$external_click_url",
  "$initial_current_url",
  "$initial_pathname",
  "$initial_referrer",
  "$pathname",
  "$prev_pageview_last_url",
  "$prev_pageview_pathname",
  "$raw_referrer",
  "$referrer",
  "$session_entry_pathname",
  "$session_entry_referrer",
  "$session_entry_url",
  "attr__href",
  "href",
  "path",
  "route",
]);

interface ScrubbedClientError {
  readonly colno?: number;
  readonly error_kind: "error" | "unhandledrejection";
  readonly filename?: string;
  readonly lineno?: number;
  readonly message: string;
  readonly route: string;
}

interface GlobalErrorEventTarget {
  readonly addEventListener: {
    (type: "error", listener: (event: ErrorEvent) => void): void;
    (type: "unhandledrejection", listener: (event: PromiseRejectionEvent) => void): void;
  };
  readonly location?: { readonly pathname: string };
  readonly removeEventListener: {
    (type: "error", listener: (event: ErrorEvent) => void): void;
    (type: "unhandledrejection", listener: (event: PromiseRejectionEvent) => void): void;
  };
}

let phase: PostHogPhase = { _tag: "Off" };
let configuredTarget: PostHogTarget | null = null;
let initializedSdk: PostHogSdk | null = null;
let context: PostHogContext = { group: null, identity: null, path: null };
let detachErrorListeners: (() => void) | null = null;

/** Scrubs secrets, emails, query strings, and dynamic token blobs from client error messages. */
const scrubClientErrorText = (raw: string): string => {
  const scrubbed = raw
    .replaceAll(DISCORD_WEBHOOK_URL_RE, "[redacted-secret]")
    .replaceAll(URL_WITH_QUERY_OR_HASH_RE, "$1")
    .replaceAll(BEARER_RE, "Bearer [redacted]")
    .replaceAll(JWT_RE, "[redacted-jwt]")
    .replaceAll(SECRET_PREFIX_RE, "[redacted-secret]")
    .replaceAll(EMAIL_RE, "[redacted-email]")
    .replaceAll(LONG_TOKEN_BLOB_RE, "[redacted-token]")
    .replaceAll(/\s+/gu, " ")
    .trim();

  if (scrubbed.length === 0) {
    return "Unknown client error";
  }

  return scrubbed.length > MAX_SCRUBBED_MESSAGE_LENGTH
    ? `${scrubbed.slice(0, MAX_SCRUBBED_MESSAGE_LENGTH)}…`
    : scrubbed;
};

/** Scrubs script filenames to drop query strings and hashes. */
const scrubClientFilename = (raw: string | undefined): string | undefined => {
  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const withoutQuery = trimmed.split("?")[0]?.split("#")[0] ?? "";
  if (withoutQuery.length === 0) {
    return undefined;
  }

  return withoutQuery.length > MAX_SCRUBBED_FILENAME_LENGTH
    ? withoutQuery.slice(-MAX_SCRUBBED_FILENAME_LENGTH)
    : withoutQuery;
};

const scrubPathname = (rawPathname: string | undefined): string => {
  const clean = (rawPathname ?? "/").split("?")[0]?.split("#")[0]?.trim() ?? "/";
  if (clean.length === 0) {
    return "/";
  }

  return clean
    .replace(
      SENSITIVE_ROUTE_RE,
      (_match, apiPrefix: string | undefined, kind: string) => `/${apiPrefix ?? ""}${kind}/:token`,
    )
    .replaceAll(SECRET_PREFIX_RE, ":token");
};

/** First path segments the server answers itself. A file at the root has a dot, which a slug can't. */
const SERVER_PATHS = new Set(["api", "assets", "pulse", "rpc", "v1"]);

/** A workspace's address comes from its name, which defaults to its owner's name. */
const hideWorkspaceAddress = (path: string): string =>
  path.replace(/^\/([^/]+)/u, (match, address: string) =>
    address.startsWith(":") ||
    address.includes(".") ||
    SERVER_PATHS.has(address) ||
    isReservedAddress(address)
      ? match
      : "/:workspace",
  );

/**
 * Normalizes an app pathname for telemetry (no query string, no hash, no capability tokens, no
 * workspace address).
 */
export const scrubClientRoute = (rawPathname: string | undefined): string =>
  hideWorkspaceAddress(scrubPathname(rawPathname));

const isAppUrl = (url: string): boolean => {
  const origin = globalThis.location?.origin;

  return origin !== undefined && (url === origin || url.startsWith(`${origin}/`));
};

/** An error's file and message can quote the page's own address. */
const scrubPostHogString = (raw: string): string =>
  raw
    .replaceAll(INLINE_URL_RE, (url) => (isAppUrl(url) ? scrubClientUrl(url) : url))
    .replaceAll(
      INLINE_SENSITIVE_ROUTE_RE,
      (_match, apiPrefix: string | undefined, kind: string) => `/${apiPrefix ?? ""}${kind}/:token`,
    )
    .replaceAll(SECRET_PREFIX_RE, "[redacted-secret]")
    .replaceAll(EMAIL_RE, "[redacted-email]");

/** Scrubs full HTTP(S) URLs and relative paths to strip query strings, hashes, and capability tokens. */
export const scrubClientUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }

  if (/^https?:\/\//iu.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const scrub = isAppUrl(parsed.href) ? scrubClientRoute : scrubPathname;

      return `${parsed.origin}${scrub(parsed.pathname)}`;
    } catch {
      const withoutQuery = trimmed.split("?")[0]?.split("#")[0] ?? "";

      return withoutQuery
        .replace(
          /\/(api\/public\/)?(review|connect|invite)\/[^/]+/u,
          (_match, apiPrefix: string | undefined, kind: string) =>
            `/${apiPrefix ?? ""}${kind}/:token`,
        )
        .replaceAll(SECRET_PREFIX_RE, ":token");
    }
  }

  if (trimmed.startsWith("/")) {
    return scrubClientRoute(trimmed);
  }

  return scrubPostHogString(trimmed);
};

const isJsonRecord = (value: JsonType): value is JsonRecord =>
  Predicate.isObject(value) && !Array.isArray(value);

const omitPersonalDetails = (profile: JsonRecord): JsonRecord =>
  Struct.omit(profile, ["email", "name"]);

const scrubPostHogKey = (key: string): string =>
  /^https?:\/\//iu.test(key.trim())
    ? scrubPostHogString(scrubClientUrl(key))
    : scrubPostHogString(key);

const scrubPostHogStringValue = (value: string, propertyKey: string | undefined): string => {
  // Recordings carry gzip bytes as strings. A chance match in them would corrupt the recording.
  if (value.startsWith(GZIP_MAGIC)) {
    return value;
  }

  return propertyKey !== undefined && POSTHOG_URL_PROPERTY_KEYS.has(propertyKey)
    ? scrubPostHogString(scrubClientUrl(value))
    : scrubPostHogString(value);
};

const scrubPostHogArray = (
  items: readonly JsonType[],
  depth: number,
  ancestors: Set<object>,
): JsonType => {
  if (ancestors.has(items)) {
    return "[redacted-cycle]";
  }

  ancestors.add(items);
  const next = items.map((item) => scrubPostHogValue(item, undefined, depth + 1, ancestors));
  ancestors.delete(items);

  return next;
};

const isPrimitiveJson = (value: JsonType): boolean =>
  value === null || Predicate.isBoolean(value) || Predicate.isNumber(value);

const scrubPostHogValue = (
  value: JsonType,
  propertyKey: string | undefined,
  depth: number,
  ancestors: Set<object>,
): JsonType => {
  if (Predicate.isString(value)) {
    return scrubPostHogStringValue(value, propertyKey);
  }

  if (isPrimitiveJson(value)) {
    return value;
  }

  if (depth >= MAX_SCRUB_DEPTH) {
    return "[truncated]";
  }

  if (Array.isArray(value)) {
    return scrubPostHogArray(value, depth, ancestors);
  }

  if (isJsonRecord(value)) {
    if (ancestors.has(value)) {
      return "[redacted-cycle]";
    }

    const scrubbed = scrubPostHogRecord(value, depth + 1, ancestors);

    return propertyKey !== undefined && PROFILE_PROPERTY_KEYS.has(propertyKey)
      ? omitPersonalDetails(scrubbed)
      : scrubbed;
  }

  return value;
};

const scrubPostHogRecord = (
  record: JsonRecord,
  depth = 0,
  ancestors: Set<object> = new Set(),
): JsonRecord => {
  if (ancestors.has(record)) {
    return {};
  }

  ancestors.add(record);
  const next = new Map<string, JsonType>();

  for (const [key, value] of Object.entries(record)) {
    const scrubbedKey = scrubPostHogKey(key);
    next.set(scrubbedKey, scrubPostHogValue(value, key, depth, ancestors));
  }

  ancestors.delete(record);

  return Object.fromEntries(next);
};

const scrubPostHogProperties = (properties: Properties): Properties =>
  isJsonRecord(properties) ? scrubPostHogRecord(properties) : properties;

const scrubProfileProperties = (properties: Properties): Properties =>
  isJsonRecord(properties) ? omitPersonalDetails(scrubPostHogRecord(properties)) : properties;

const scrubTopLevelEventProperties = (properties: Properties): Properties => {
  const scrubbed = scrubPostHogProperties(properties);
  const originalToken = isJsonRecord(properties) ? properties["token"] : undefined;

  return Predicate.isString(originalToken) && isJsonRecord(scrubbed)
    ? { ...scrubbed, token: originalToken }
    : scrubbed;
};

/**
 * PostHog `session_recording.maskCapturedNetworkRequestFn` hook that strips query strings,
 * hashes, and capability tokens from captured network request URLs.
 */
export const scrubPostHogNetworkRequest = (
  request: CapturedNetworkRequest,
): CapturedNetworkRequest => ({
  ...request,
  name: scrubClientUrl(request.name),
});

/**
 * PostHog `before_send` hook that recursively scrubs review/connect/invite tokens, secret token
 * prefixes, email addresses, and query strings from every property key and string value on captured
 * events (including autocapture, `$pageview`, `$pageleave`, `$elements_chain`, `$heatmap_data`,
 * `$web_vitals_*_event`, `$set`, and `$set_once`) and drops `email` and `name` from person and
 * group profiles, without touching person/group linkage flags or PostHog's own top-level
 * `properties.token` project key.
 */
export const scrubPostHogEvent = (event: CaptureResult): CaptureResult => ({
  ...event,
  ...(event.$set !== undefined ? { $set: scrubProfileProperties(event.$set) } : {}),
  ...(event.$set_once !== undefined ? { $set_once: scrubProfileProperties(event.$set_once) } : {}),
  properties: scrubTopLevelEventProperties(event.properties),
});

const isStringRejectionReason = (value: PromiseRejectionEvent["reason"]): value is string =>
  typeof value === "string";

const extractRejectionMessage = (event: PromiseRejectionEvent): string => {
  if (event.reason instanceof Error) {
    return event.reason.message.length > 0 ? event.reason.message : event.reason.name;
  }

  if (isStringRejectionReason(event.reason)) {
    return event.reason;
  }

  return "Unhandled promise rejection";
};

const defaultNowMs = (): number => Math.trunc(performance.timeOrigin + performance.now());

/**
 * Installs idempotent, deduplicated, rate-limited global `error` and `unhandledrejection`
 * listeners that forward strictly scrubbed metadata (zero stack locals, form inputs, secrets, or PII).
 */
const attachGlobalErrorListeners = (
  target: GlobalErrorEventTarget,
  onError: (payload: ScrubbedClientError) => void,
  nowMs: () => number = defaultNowMs,
): (() => void) => {
  const recentFingerprints = new Map<string, number>();
  let windowStartedAt = nowMs();
  let windowCount = 0;

  const shouldEmit = (fingerprint: string): boolean => {
    const now = nowMs();
    if (now - windowStartedAt >= ERROR_DEDUP_WINDOW_MS) {
      windowStartedAt = now;
      windowCount = 0;
    }

    if (windowCount >= MAX_ERROR_REPORTS_PER_WINDOW) {
      return false;
    }

    const lastSeen = recentFingerprints.get(fingerprint);
    if (lastSeen !== undefined && now - lastSeen < ERROR_DEDUP_WINDOW_MS) {
      return false;
    }

    if (recentFingerprints.size >= MAX_DEDUP_ENTRIES) {
      const oldestKey = recentFingerprints.keys().next().value;
      if (oldestKey !== undefined) {
        recentFingerprints.delete(oldestKey);
      }
    }

    recentFingerprints.set(fingerprint, now);
    windowCount += 1;
    return true;
  };

  const handleError = (event: ErrorEvent): void => {
    const message = scrubClientErrorText(event.message);
    const filename = scrubClientFilename(event.filename);
    const route = scrubClientRoute(target.location?.pathname);
    const fingerprint = `error:${message}:${filename ?? ""}`;

    if (!shouldEmit(fingerprint)) {
      return;
    }

    onError({
      error_kind: "error",
      ...(filename !== undefined ? { filename } : {}),
      ...(Number.isFinite(event.lineno) && event.lineno > 0 ? { lineno: event.lineno } : {}),
      ...(Number.isFinite(event.colno) && event.colno > 0 ? { colno: event.colno } : {}),
      message,
      route,
    });
  };

  const handleRejection = (event: PromiseRejectionEvent): void => {
    const message = scrubClientErrorText(extractRejectionMessage(event));
    const route = scrubClientRoute(target.location?.pathname);
    const fingerprint = `unhandledrejection:${message}`;

    if (!shouldEmit(fingerprint)) {
      return;
    }

    onError({
      error_kind: "unhandledrejection",
      message,
      route,
    });
  };

  target.addEventListener("error", handleError);
  target.addEventListener("unhandledrejection", handleRejection);

  return () => {
    target.removeEventListener("error", handleError);
    target.removeEventListener("unhandledrejection", handleRejection);
  };
};

const installWindowErrorListeners = (client: PostHogSdk): void => {
  if (
    detachErrorListeners !== null ||
    !("window" in globalThis) ||
    globalThis.window === undefined ||
    !Predicate.isFunction(globalThis.window.addEventListener) ||
    !Predicate.isFunction(globalThis.window.removeEventListener)
  ) {
    return;
  }

  detachErrorListeners = attachGlobalErrorListeners(globalThis.window, (payload) => {
    client.capture("client_error", payload);
  });
};

const defaultLoadPostHog = async (): Promise<PostHogSdk> => {
  const { default: posthog } = await import("posthog-js");
  return posthog;
};

const REPLAY_TEXT_ATTRIBUTES: ReadonlySet<string> = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "label",
  "placeholder",
  "title",
  "value",
]);

/**
 * PostHog `session_recording.maskAttributeFn` hook. `maskTextSelector` covers text nodes only, so
 * attributes that carry readable text (and link targets, which can hold share tokens) are masked here.
 * Layout attributes such as `class` and `style` pass through so recordings stay usable.
 */
const maskReplayAttribute = (name: string, value: string, element?: Element): string =>
  REPLAY_TEXT_ATTRIBUTES.has(name) || (name === "href" && element?.tagName.toLowerCase() === "a")
    ? value.replaceAll(/\S/gu, "*")
    : value;

/** Stores the configured PostHog key and first-party relay host without loading or initializing the SDK. */
export const configurePostHog = (config: PostHogClientConfig): void => {
  const apiKey = config.apiKey?.trim() ?? "";

  if (apiKey.length === 0) {
    configuredTarget = null;
    if (phase._tag === "Off") {
      initializedSdk = null;
    }
    return;
  }

  const relayHost = config.relayHost ?? "/pulse/site/e/";
  if (
    phase._tag === "Off" &&
    (configuredTarget === null ||
      configuredTarget.apiKey !== apiKey ||
      configuredTarget.relayHost !== relayHost)
  ) {
    initializedSdk = null;
  }

  configuredTarget = { apiKey, relayHost };
};

/** Returns true when the server supplied a non-empty `POSTHOG_PUBLIC_KEY`. */
export const isPostHogConfigured = (): boolean => configuredTarget !== null;

const initializePostHogSdk = (sdk: PostHogSdk, target: PostHogTarget): void => {
  sdk.init(target.apiKey, {
    advanced_disable_feature_flags: true,
    api_host: target.relayHost,
    before_send: (event) =>
      event !== null && phase._tag === "On" ? scrubPostHogEvent(event) : null,
    capture_pageleave: true,
    capture_pageview: false,
    cross_subdomain_cookie: false,
    disable_surveys: true,
    enable_recording_console_log: false,
    mask_all_element_attributes: true,
    mask_all_text: true,
    opt_out_capturing_by_default: true,
    opt_out_persistence_by_default: true,
    persistence: "localStorage",
    person_profiles: "identified_only",
    session_recording: {
      blockSelector: "img, video, audio, canvas",
      captureCanvas: { recordCanvas: false },
      maskAllInputs: true,
      maskAttributeFn: maskReplayAttribute,
      maskCapturedNetworkRequestFn: scrubPostHogNetworkRequest,
      maskTextSelector: "*",
      recordBody: false,
      recordHeaders: false,
    },
    ui_host: "https://eu.posthog.com",
  });
  initializedSdk = sdk;
};

const flushContextAndQueue = (sdk: PostHogSdk, queued: readonly PendingPostHogCapture[]): void => {
  if (context.identity !== null) {
    sdk.identify(context.identity.distinctId);
  }
  if (context.group !== null) {
    sdk.group("workspace", context.group.workspaceId, { planTier: context.group.planTier });
  }
  if (context.path !== null) {
    sdk.capture("$pageview", { path: context.path });
  }

  for (const action of queued) {
    sdk.capture(action.event, action.properties);
  }
};

const loadOrReuseSdk = async (
  load: () => Promise<PostHogSdk>,
): Promise<{ readonly reused: boolean; readonly sdk: PostHogSdk } | null> => {
  if (initializedSdk !== null) {
    return { reused: true, sdk: initializedSdk };
  }

  try {
    return { reused: false, sdk: await load() };
  } catch {
    return null;
  }
};

const runSafely = (fn: () => void): void => {
  try {
    fn();
  } catch {
    // Ignore SDK/listener errors so teardown and storage purge always complete.
  }
};

const activateLoadedSdk = (
  loaded: { readonly reused: boolean; readonly sdk: PostHogSdk },
  target: PostHogTarget,
): boolean => {
  try {
    if (!loaded.reused) {
      initializePostHogSdk(loaded.sdk, target);
    }

    phase = { _tag: "On", client: loaded.sdk };
    loaded.sdk.opt_in_capturing({ captureEventName: false });
    purgePostHogCookies();
    if (loaded.reused) {
      loaded.sdk.startSessionRecording();
    }

    return true;
  } catch {
    phase = { _tag: "Off" };
    purgePostHogBrowserStorage();
    return false;
  }
};

/**
 * Lazily loads, initializes (once), and enables PostHog after explicit user consent.
 * Fails closed if not configured, already starting/on, or stopped while loading.
 */
export const startPostHog = async (
  load: () => Promise<PostHogSdk> = defaultLoadPostHog,
): Promise<boolean> => {
  const target = configuredTarget;
  if (target === null || phase._tag !== "Off") {
    return false;
  }

  const loadingPhase: Extract<PostHogPhase, { readonly _tag: "Loading" }> = {
    _tag: "Loading",
    queue: [],
  };
  phase = loadingPhase;

  const loaded = await loadOrReuseSdk(load);
  if (loaded === null) {
    if (phase === loadingPhase) {
      phase = { _tag: "Off" };
    }
    return false;
  }

  if (phase !== loadingPhase) {
    return false;
  }

  const queued = loadingPhase.queue;
  if (!activateLoadedSdk(loaded, target)) {
    return false;
  }

  flushContextAndQueue(loaded.sdk, queued);
  installWindowErrorListeners(loaded.sdk);
  return true;
};

/**
 * Immediately halts PostHog capturing and session recording, detaches error listeners,
 * resets SDK state, and purges all `ph_*` / `__ph_*` browser storage and cookies.
 */
export const stopPostHog = (): void => {
  const activeClient = phase._tag === "On" ? phase.client : null;
  phase = { _tag: "Off" };

  if (detachErrorListeners !== null) {
    runSafely(detachErrorListeners);
    detachErrorListeners = null;
  }

  if (activeClient !== null) {
    runSafely(() => activeClient.stopSessionRecording());
    runSafely(() => activeClient.opt_out_capturing());
    runSafely(() => activeClient.reset());
  }

  purgePostHogBrowserStorage();
};

/** Identifies a signed-in Peal user by ID alone: PostHog never receives their name or email. */
export const identifyAppUser = (distinctId: string): void => {
  const trimmed = distinctId.trim();

  if (trimmed.length === 0) {
    return;
  }

  context.identity = { distinctId: trimmed };

  if (phase._tag === "On") {
    phase.client.identify(trimmed);
  }
};

/**
 * Associates subsequent events with the active workspace group (`workspace`). The workspace's name
 * stays out of PostHog because it defaults to its owner's name.
 */
export const groupAppWorkspace = (workspaceId: string, planTier: PlanTier): void => {
  const trimmed = workspaceId.trim();

  if (trimmed.length === 0) {
    return;
  }

  context.group = { planTier, workspaceId: trimmed };

  if (phase._tag === "On") {
    phase.client.group("workspace", trimmed, { planTier });
  }
};

/** Captures a structured workspace funnel event when PostHog is active (or queues while loading; dropped when off). */
export const captureAppEvent = (event: PostHogClientEvent, properties?: PostHogProps): void => {
  if (phase._tag === "Off") {
    return;
  }

  if (phase._tag === "Loading") {
    if (phase.queue.length >= MAX_PENDING_ACTIONS) {
      phase.queue.shift();
    }
    phase.queue.push(
      properties !== undefined
        ? { _tag: "capture", event, properties }
        : { _tag: "capture", event },
    );
    return;
  }

  phase.client.capture(event, properties);
};

/** Records an explicit virtual pageview on Effect UI route navigation (ignores visitor review/connect/invite routes). */
export const captureAppPageview = (path: string): void => {
  const scrubbedPath = scrubClientRoute(path);

  if (VISITOR_ROUTE_RE.test(scrubbedPath)) {
    context.path = null;
    return;
  }

  context.path = scrubbedPath;

  if (phase._tag === "On") {
    phase.client.capture("$pageview", { path: scrubbedPath });
  }
};

/** Returns the active `x-posthog-session-id` header for backend Effect tracing correlation. */
export const currentPostHogSessionHeader = (): Readonly<Record<string, string>> => {
  if (phase._tag !== "On") {
    return {};
  }

  const sessionId = phase.client.get_session_id();

  return sessionId.length > 0 ? { "x-posthog-session-id": sessionId } : {};
};

/** Clears identity/group/page context and stops PostHog cleanly on sign-out or account erasure. */
export const resetPostHogOnSignOut = (): void => {
  context = { group: null, identity: null, path: null };
  stopPostHog();
};
