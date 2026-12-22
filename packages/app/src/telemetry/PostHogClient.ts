import * as Predicate from "effect/Predicate";
import type {
  CaptureResult,
  CapturedNetworkRequest,
  JsonRecord,
  JsonType,
  PostHog,
  Properties,
} from "posthog-js";

type PostHogClientEvent =
  | "account_deleted"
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
  | "workspace_erased"
  | "workspace_switched";

interface PostHogClientConfig {
  readonly apiKey: string | undefined;
  readonly relayHost?: string;
}

type PostHogProps = Readonly<Record<string, string | number | boolean>>;

type PendingPostHogAction =
  | { readonly _tag: "capture"; readonly event: string; readonly properties?: PostHogProps }
  | {
      readonly _tag: "group";
      readonly groupKey: string;
      readonly groupType: string;
      readonly properties?: PostHogProps;
    }
  | { readonly _tag: "identify"; readonly distinctId: string; readonly properties?: PostHogProps };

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
const URL_WITH_QUERY_OR_HASH_RE = /(https?:\/\/[^\s?#]+)[?#][^\s]*/giu;
const LONG_TOKEN_BLOB_RE = /\b[A-Za-z0-9_-]{32,}\b/gu;
const SENSITIVE_ROUTE_RE = /^\/(api\/public\/)?(review|connect|invite)\/[^/]+/u;
const INLINE_SENSITIVE_ROUTE_RE =
  /\/(api\/public\/)?(review|connect|invite)\/[^/\s"'<>?#);]+(?:[?#][^\s"'<>);]*)?/gu;
const MAX_SCRUB_DEPTH = 16;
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

let posthogClient: PostHog | null = null;
let posthogLoading: Promise<boolean> | null = null;
let pendingActions: PendingPostHogAction[] = [];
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

/** Normalizes browser pathname for telemetry (no query string, no hash, no capability tokens). */
export const scrubClientRoute = (rawPathname: string | undefined): string => {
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

const scrubPostHogString = (raw: string): string =>
  raw
    .replaceAll(
      INLINE_SENSITIVE_ROUTE_RE,
      (_match, apiPrefix: string | undefined, kind: string) => `/${apiPrefix ?? ""}${kind}/:token`,
    )
    .replaceAll(SECRET_PREFIX_RE, "[redacted-secret]");

/** Scrubs full HTTP(S) URLs and relative paths to strip query strings, hashes, and capability tokens. */
export const scrubClientUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }

  if (/^https?:\/\//iu.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);

      return `${parsed.origin}${scrubClientRoute(parsed.pathname)}`;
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

const scrubPostHogKey = (key: string): string =>
  /^https?:\/\//iu.test(key.trim())
    ? scrubPostHogString(scrubClientUrl(key))
    : scrubPostHogString(key);

const scrubPostHogStringValue = (value: string, propertyKey: string | undefined): string =>
  propertyKey !== undefined && POSTHOG_URL_PROPERTY_KEYS.has(propertyKey)
    ? scrubPostHogString(scrubClientUrl(value))
    : scrubPostHogString(value);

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
    return ancestors.has(value)
      ? "[redacted-cycle]"
      : scrubPostHogRecord(value, depth + 1, ancestors);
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
 * prefixes, and query strings from every property key and string value on captured events
 * (including autocapture, `$pageview`, `$pageleave`, `$elements_chain`, `$heatmap_data`,
 * `$web_vitals_*_event`, `$set`, and `$set_once`) without touching person/group linkage flags
 * or PostHog's own top-level `properties.token` project key.
 */
export const scrubPostHogEvent = (event: CaptureResult): CaptureResult => ({
  ...event,
  ...(event.$set !== undefined ? { $set: scrubPostHogProperties(event.$set) } : {}),
  ...(event.$set_once !== undefined ? { $set_once: scrubPostHogProperties(event.$set_once) } : {}),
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

const installWindowErrorListeners = (client: PostHog): void => {
  if (detachErrorListeners !== null || !("window" in globalThis)) {
    return;
  }

  detachErrorListeners = attachGlobalErrorListeners(globalThis.window, (payload) => {
    client.capture("client_error", payload);
  });
};

const enqueueAction = (action: PendingPostHogAction): void => {
  if (pendingActions.length >= MAX_PENDING_ACTIONS) {
    pendingActions.shift();
  }

  pendingActions.push(action);
};

const flushPendingActions = (client: PostHog): void => {
  const queued = pendingActions;
  pendingActions = [];

  for (const action of queued) {
    if (action._tag === "identify") {
      client.identify(action.distinctId, action.properties);
    } else if (action._tag === "group") {
      client.group(action.groupType, action.groupKey, action.properties);
    } else {
      client.capture(action.event, action.properties);
    }
  }
};

/**
 * Lazily loads and initializes PostHog in the browser via the first-party `/pulse/site/e/` relay
 * only when `POSTHOG_PUBLIC_KEY` is configured — keeping `posthog-js` completely off the critical
 * initial bundle for self-hosters and initial LCP. Replays any queued initial pageviews,
 * `identify`, `group`, or funnel events captured while `posthog-js` was loading.
 */
export const initPostHog = (config: PostHogClientConfig): Promise<boolean> => {
  const apiKey = config.apiKey?.trim() ?? "";

  if (posthogClient !== null || apiKey.length === 0) {
    if (apiKey.length === 0) {
      pendingActions = [];
    }

    return Promise.resolve(posthogClient !== null);
  }

  if (posthogLoading !== null) {
    return posthogLoading;
  }

  posthogLoading = import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(apiKey, {
        api_host: config.relayHost ?? "/pulse/site/e/",
        before_send: scrubPostHogEvent,
        capture_pageleave: true,
        capture_pageview: false,
        person_profiles: "identified_only",
        session_recording: {
          maskAllInputs: true,
          maskCapturedNetworkRequestFn: scrubPostHogNetworkRequest,
          maskTextSelector: "[data-ph-no-capture]",
        },
        ui_host: "https://eu.posthog.com",
      });
      posthogClient = posthog;
      installWindowErrorListeners(posthog);
      flushPendingActions(posthog);

      return true;
    })
    .catch(() => {
      posthogLoading = null;

      return false;
    });

  return posthogLoading;
};

/** Identifies a signed-in Peal user for person profiles and group analytics. */
export const identifyAppUser = (distinctId: string, properties?: PostHogProps): void => {
  const trimmed = distinctId.trim();

  if (trimmed.length === 0) {
    return;
  }

  if (posthogClient === null) {
    enqueueAction(
      properties !== undefined
        ? { _tag: "identify", distinctId: trimmed, properties }
        : { _tag: "identify", distinctId: trimmed },
    );

    return;
  }

  posthogClient.identify(trimmed, properties);
};

/** Associates subsequent events with the active workspace group (`workspace`). */
export const groupAppWorkspace = (workspaceId: string, properties?: PostHogProps): void => {
  const trimmed = workspaceId.trim();

  if (trimmed.length === 0) {
    return;
  }

  if (posthogClient === null) {
    enqueueAction(
      properties !== undefined
        ? { _tag: "group", groupKey: trimmed, groupType: "workspace", properties }
        : { _tag: "group", groupKey: trimmed, groupType: "workspace" },
    );

    return;
  }

  posthogClient.group("workspace", trimmed, properties);
};

/** Captures a structured workspace funnel event when PostHog is active (or queues while loading). */
export const captureAppEvent = (event: PostHogClientEvent, properties?: PostHogProps): void => {
  if (posthogClient === null) {
    enqueueAction(
      properties !== undefined
        ? { _tag: "capture", event, properties }
        : { _tag: "capture", event },
    );

    return;
  }

  posthogClient.capture(event, properties);
};

/** Records an explicit virtual pageview on Effect UI route navigation (queued until PostHog finishes loading). */
export const captureAppPageview = (path: string): void => {
  const scrubbedPath = scrubClientRoute(path);

  if (posthogClient === null) {
    enqueueAction({ _tag: "capture", event: "$pageview", properties: { path: scrubbedPath } });

    return;
  }

  posthogClient.capture("$pageview", { path: scrubbedPath });
};

/** Returns the active `x-posthog-session-id` header for backend Effect tracing correlation. */
export const currentPostHogSessionHeader = (): Readonly<Record<string, string>> => {
  if (posthogClient === null) {
    return {};
  }

  const sessionId = posthogClient.get_session_id();

  return sessionId.length > 0 ? { "x-posthog-session-id": sessionId } : {};
};

/** Resets PostHog identity, pending queue, and session cookies cleanly on sign-out or account erasure. */
export const resetPostHogOnSignOut = (): void => {
  pendingActions = [];

  if (posthogClient === null) {
    return;
  }

  posthogClient.reset();
};

/** Test-only snapshot of queued pre-init actions (for unit verification of lazy-load replay). */
export const pendingPostHogQueueLength = (): number => pendingActions.length;

/** Test-only read-only copy of queued pre-init actions (for unit verification of scrubbing). */
export const pendingPostHogActionsSnapshot = (): readonly PendingPostHogAction[] => [
  ...pendingActions,
];
