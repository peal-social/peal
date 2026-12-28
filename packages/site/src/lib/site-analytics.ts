import * as Predicate from "effect/Predicate";
import type { CaptureResult, JsonType, Properties } from "posthog-js";

import type { AnalyticsChoice } from "./analytics-choice.ts";
import {
  ANALYTICS_CHOICE_DAYS,
  decodeAnalyticsChoice,
  encodeAnalyticsChoice,
} from "./analytics-choice.ts";

/**
 * PostHog and Google Analytics on the website, for visitors who accept.
 *
 * Until then nothing is loaded, sent, or stored for either. The app has its own PostHog and its own
 * question. This one keeps its data on `peal.social` alone, so the two are never joined.
 */
interface AnalyticsKeys {
  readonly ga4Id: string;
  readonly posthogKey: string;
}

type EventProperties = Readonly<Record<string, string>>;

type SignUpPlan = "agency" | "free" | "pro" | "scale";

type OutboundTarget = "discord" | "github" | "status";

interface QueuedPostHogEvent {
  readonly event: string;
  readonly properties: EventProperties;
}

declare global {
  interface Navigator {
    readonly globalPrivacyControl?: boolean;
  }

  interface Window {
    /** Google's own switch: its tag sends and stores nothing while it's on. */
    [disabled: `ga-disable-${string}`]: boolean | undefined;
    dataLayer?: unknown[];
    gtag?: (...command: readonly unknown[]) => void;
  }
}

/**
 * The `peal.social` web stream in Peal's Google Analytics. It's public: every page has it. Enhanced
 * measurement and Google signals are off there, and data is kept for two months. The policies say so,
 * so change them together with those settings.
 */
export const GA4_MEASUREMENT_ID = "G-JW2G7HC3BZ";

const SITE_ANALYTICS_STORAGE_KEY = "peal:site-analytics";
const PRODUCTION_HOST = "peal.social";
const CHOICE_SECONDS = ANALYTICS_CHOICE_DAYS * 24 * 60 * 60;
const MAX_PENDING_POSTHOG_EVENTS = 20;

const ALLOWED_SIGN_UP_PLANS: ReadonlySet<SignUpPlan> = new Set([
  "agency",
  "free",
  "pro",
  "scale",
]);

let capturePostHog:
  | ((event: string, properties: EventProperties) => void)
  | null = null;

let activeGa4Id = GA4_MEASUREMENT_ID;
let hasStarted = false;
let hasStopped = false;
let isLoadingPostHog = false;
let listenerController: AbortController | null = null;
const pendingPostHogEvents: QueuedPostHogEvent[] = [];

/** Previews, staging, and copies of the site measure nothing. */
export const canMeasure = (host: string): boolean => host === PRODUCTION_HOST;

/** A browser that asks not to be tracked has already answered. */
export const refusesTracking = (): boolean =>
  navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";

export const readAnalyticsChoice = (): AnalyticsChoice | null => {
  try {
    return decodeAnalyticsChoice(
      window.localStorage.getItem(SITE_ANALYTICS_STORAGE_KEY),
      Date.now()
    );
  } catch {
    // Storage is blocked, so an answer couldn't be kept.
    return "declined";
  }
};

export const saveAnalyticsChoice = (choice: AnalyticsChoice): void => {
  try {
    window.localStorage.setItem(
      SITE_ANALYTICS_STORAGE_KEY,
      encodeAnalyticsChoice(choice, Date.now())
    );
  } catch {
    // Storage is blocked, so we ask again on the next visit.
  }
};

const removePostHogEntries = (storage: Storage): void => {
  const keysToRemove: string[] = [];

  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);

    if (key !== null && (key.startsWith("ph_") || key.startsWith("__ph"))) {
      keysToRemove.push(key);
    }
  }

  for (const key of keysToRemove) {
    storage.removeItem(key);
  }
};

const isGoogleAnalyticsCookie = (name: string): boolean =>
  name === "_ga" || name.startsWith("_ga_");

const buildCookieDomainAttributes = (hostname: string): readonly string[] => {
  const parts = hostname
    .trim()
    .split(".")
    .filter((segment) => segment.length > 0);

  if (parts.length < 2) {
    return [""];
  }

  return [
    "",
    ...parts
      .slice(0, -1)
      .map((_segment, offset) => `; domain=.${parts.slice(offset).join(".")}`),
  ];
};

const extractGoogleCookieNames = (rawCookies: string): readonly string[] => {
  const names: string[] = [];

  for (const part of rawCookies.split(";")) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf("=");
    const name = (eqIndex === -1 ? trimmed : trimmed.slice(0, eqIndex)).trim();

    if (isGoogleAnalyticsCookie(name)) {
      names.push(name);
    }
  }

  return names;
};

const expireCookieOnDocument = (
  doc: Document,
  name: string,
  domainAttribute: string
): void => {
  try {
    doc.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/${domainAttribute}`;
  } catch {
    // Ignore blocked cookie writes.
  }
};

const expireGoogleCookiesViaDocument = (): void => {
  const doc = globalThis.document;
  let rawCookies = "";

  try {
    rawCookies = doc.cookie ?? "";
  } catch {
    return;
  }

  if (rawCookies.length === 0) {
    return;
  }

  const domainAttributes = buildCookieDomainAttributes(
    window.location?.hostname ?? ""
  );

  for (const name of extractGoogleCookieNames(rawCookies)) {
    for (const domainAttribute of domainAttributes) {
      expireCookieOnDocument(doc, name, domainAttribute);
    }
  }
};

const deleteCookies = async (): Promise<void> => {
  if ("cookieStore" in window && window.cookieStore !== undefined) {
    try {
      const cookies = await window.cookieStore.getAll();

      const names = cookies
        .map((cookie) => cookie.name ?? "")
        .filter(isGoogleAnalyticsCookie);

      await Promise.all(
        names.map(async (name) => {
          await window.cookieStore.delete(name);
        })
      );

      return;
    } catch {
      // Fall back to `document.cookie` expiration when Cookie Store API is unavailable or blocked.
    }
  }

  expireGoogleCookiesViaDocument();
};

/** Removes everything the two tools left in this browser. */
export const forgetAnalytics = async (): Promise<void> => {
  try {
    removePostHogEntries(window.localStorage);
    removePostHogEntries(window.sessionStorage);
  } catch {
    // Storage is blocked, so there is nothing to remove.
  }

  await deleteCookies();
};

/** Events can hold an address at any depth: page-speed events repeat it one level down. */
const withoutUrlQuery = (value: JsonType): JsonType => {
  if (Predicate.isString(value)) {
    return /^https?:\/\//iu.test(value)
      ? value.replace(/[?#].*$/su, "")
      : value;
  }

  if (Array.isArray(value)) {
    return value.map(withoutUrlQuery);
  }

  return Predicate.isObject(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, nested]) => [
          name,
          withoutUrlQuery(nested),
        ])
      )
    : value;
};

/** A link can carry an email address or an ad click ID after its `?`. The page is all we count. */
const withoutUrlQueries = (
  properties: Readonly<Record<string, JsonType>>
): Properties =>
  Object.fromEntries(
    Object.entries(properties).map(([name, value]) => [
      name,
      withoutUrlQuery(value),
    ])
  );

const scrubEvent = (event: CaptureResult): CaptureResult => ({
  ...event,
  ...(event.$set && { $set: withoutUrlQueries(event.$set) }),
  ...(event.$set_once && { $set_once: withoutUrlQueries(event.$set_once) }),
  properties: withoutUrlQueries(event.properties),
});

const startPostHog = async (key: string): Promise<void> => {
  isLoadingPostHog = true;

  try {
    const [{ default: posthog }] = await Promise.all([
      import("posthog-js"),
      import("posthog-js/dist/web-vitals"),
    ]);

    if (hasStopped) {
      pendingPostHogEvents.length = 0;

      return;
    }

    posthog.init(key, {
      advanced_disable_flags: true,
      api_host: "https://eu.i.posthog.com",
      autocapture: false,
      // Its opt-out is kept in storage, which "Decline" empties, so the refusal is checked here.
      before_send: (event) =>
        hasStopped || event === null ? null : scrubEvent(event),
      capture_pageleave: true,
      capture_pageview: true,
      capture_performance: {
        network_timing: false,
        web_vitals: true,
        web_vitals_attribution: false,
      },
      disable_external_dependency_loading: true,
      disable_session_recording: true,
      disable_surveys: true,
      loaded: (client) => {
        client.register({ environment: "production", source: "site" });
      },
      // PostHog also copies ad click IDs, such as `gclid`, into properties of their own.
      mask_personal_data_properties: true,
      persistence: "localStorage",
      person_profiles: "identified_only",
      // Otherwise events wait in the page, and go out after a refusal.
      request_batching: false,
      ui_host: "https://eu.posthog.com",
    });

    capturePostHog = (event, properties) => {
      // A beacon still goes out when the click opens another page.
      posthog.capture(event, properties, { transport: "sendBeacon" });
    };

    for (const queued of pendingPostHogEvents.splice(0)) {
      if (hasStopped) {
        break;
      }

      capturePostHog(queued.event, queued.properties);
    }
  } finally {
    isLoadingPostHog = false;
  }
};

const startGoogleAnalytics = (id: string): void => {
  // `gtag` and the denied Consent Mode v2 baseline are defined inline next to the notice.
  window.gtag?.("consent", "update", {
    ad_personalization: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    analytics_storage: "granted",
  });
  // Google's tag ignores the cookie options when they're passed to `config`: it then sets the cookies on
  // `.peal.social` for over a year. It follows them when they come first, in `set`.
  window.gtag?.("set", {
    allow_ad_personalization_signals: false,
    allow_google_signals: false,
    cookie_domain: "none",
    cookie_expires: CHOICE_SECONDS,
    cookie_flags: "SameSite=Lax;Secure",
    cookie_update: false,
  });
  window.gtag?.("js", new Date());
  window.gtag?.("config", id);

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.append(script);
};

const track = (event: string, properties: EventProperties): void => {
  if (hasStopped) {
    return;
  }

  if (capturePostHog !== null) {
    capturePostHog(event, properties);
  } else if (
    isLoadingPostHog &&
    pendingPostHogEvents.length < MAX_PENDING_POSTHOG_EVENTS
  ) {
    pendingPostHogEvents.push({ event, properties });
  }

  window.gtag?.("event", event, properties);
};

const normalizePathname = (pathname: string): string =>
  pathname.replace(/\/+$/u, "") || "/";

const resolveSiteOrigin = (): string => {
  const origin = window.location?.origin ?? "";

  return origin.startsWith("http") ? origin : `https://${PRODUCTION_HOST}`;
};

const parseAnchorUrl = (anchor: Element | null): URL | null => {
  const href = anchor?.getAttribute("href") ?? "";

  if (href.length === 0) {
    return null;
  }

  try {
    return new URL(href, resolveSiteOrigin());
  } catch {
    return null;
  }
};

const extractSignUpPlan = (url: URL): SignUpPlan => {
  const raw = url.searchParams.get("plan")?.trim().toLowerCase() ?? "";

  for (const plan of ALLOWED_SIGN_UP_PLANS) {
    if (plan === raw) {
      return plan;
    }
  }

  return "free";
};

const resolvePlacement = (element: Element): string => {
  const explicitNode = element.closest<HTMLElement>(
    "[data-analytics-placement]"
  );

  const explicit = explicitNode?.dataset["analyticsPlacement"]?.trim();

  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }

  if (element.closest("header") !== null) {
    return "header";
  }

  if (element.closest("footer") !== null) {
    return "footer";
  }

  return "main";
};

const resolvePageActionsControl = (
  target: Element,
  anchorUrl: URL | null
): string | null => {
  if (
    target.closest("[data-copy-trigger]") !== null &&
    target.closest("peal-copy-button[data-copy-url]") !== null
  ) {
    return "copy-markdown";
  }

  const inlineCopyButton = target.closest<HTMLElement>("[data-copy-inline]");

  if (inlineCopyButton !== null) {
    return inlineCopyButton.dataset["copiedText"] === "MCP URL copied"
      ? "copy-mcp-url"
      : "copy-link";
  }

  if (anchorUrl === null) {
    return null;
  }

  if (anchorUrl.hostname === "claude.ai") {
    return "open-claude";
  }

  if (anchorUrl.hostname === "chatgpt.com") {
    return "open-chatgpt";
  }

  return anchorUrl.pathname.endsWith(".md") ? "view-markdown" : null;
};

const LLMS_TXT_PATHS: ReadonlySet<string> = new Set([
  "/llms.txt",
  "/llms-full.txt",
]);

const SIGN_UP_PATH_PREFIXES: readonly string[] = ["/onboarding", "/signup"];

const resolveExplicitPageAction = (target: Element): string | null => {
  const explicitNode = target.closest<HTMLElement>("[data-page-action]");

  if (explicitNode === null) {
    return null;
  }

  const raw = explicitNode.dataset["pageAction"];

  if (raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();

  return trimmed.length > 0 ? trimmed : null;
};

const resolveScopedPageAction = (
  target: Element,
  anchorUrl: URL | null
): string | null =>
  target.closest("peal-page-actions") === null
    ? null
    : resolvePageActionsControl(target, anchorUrl);

const resolveSiteMarkdownLinkAction = (
  anchorUrl: URL | null,
  siteOrigin: string
): string | null => {
  if (anchorUrl === null || anchorUrl.origin !== siteOrigin) {
    return null;
  }

  const normalizedPath = normalizePathname(anchorUrl.pathname);

  if (LLMS_TXT_PATHS.has(normalizedPath)) {
    return "view-llms-txt";
  }

  return normalizedPath.endsWith(".md") ? "view-markdown" : null;
};

const resolveMarkdownAction = (
  target: Element,
  anchorUrl: URL | null,
  siteOrigin: string
): string | null =>
  resolveExplicitPageAction(target) ??
  resolveScopedPageAction(target, anchorUrl) ??
  resolveSiteMarkdownLinkAction(anchorUrl, siteOrigin);

const classifyOutboundTarget = (url: URL): OutboundTarget | null => {
  const host = url.hostname.toLowerCase();

  if (
    (host === "github.com" || host === "www.github.com") &&
    (url.pathname === "/peal-social" ||
      url.pathname.startsWith("/peal-social/"))
  ) {
    return "github";
  }

  if (host === "discord.gg" || host === "www.discord.gg") {
    return "discord";
  }

  if (host === "status.peal.social") {
    return "status";
  }

  return null;
};

const isNotFoundPage = (): boolean => {
  if (document.documentElement?.dataset?.["pageStatus"] === "404") {
    return true;
  }

  const hasNoIndex =
    document.querySelector?.('meta[name="robots"][content*="noindex"]') !==
      null &&
    document.querySelector?.('meta[name="robots"][content*="noindex"]') !==
      undefined;

  const title = document.title ?? "";

  return hasNoIndex && title.toLowerCase().includes("page not found");
};

interface ClickEventContext {
  readonly anchor: Element;
  readonly anchorUrl: URL;
  readonly normalizedAnchorPath: string;
  readonly page: string;
  readonly siteOrigin: string;
}

const matchesPathPrefix = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

const resolveAppAuthClickEvent = (
  ctx: ClickEventContext
): QueuedPostHogEvent | null => {
  if (ctx.anchorUrl.origin !== "https://app.peal.social") {
    return null;
  }

  if (
    SIGN_UP_PATH_PREFIXES.some((prefix) =>
      matchesPathPrefix(ctx.normalizedAnchorPath, prefix)
    )
  ) {
    return {
      event: "sign_up_clicked",
      properties: {
        page: ctx.page,
        placement: resolvePlacement(ctx.anchor),
        plan: extractSignUpPlan(ctx.anchorUrl),
      },
    };
  }

  if (matchesPathPrefix(ctx.normalizedAnchorPath, "/login")) {
    return {
      event: "log_in_clicked",
      properties: {
        page: ctx.page,
        placement: resolvePlacement(ctx.anchor),
      },
    };
  }

  return null;
};

const resolveSelfHostClickEvent = (
  ctx: ClickEventContext
): QueuedPostHogEvent | null => {
  const isSelfHostLink =
    ctx.anchorUrl.origin === ctx.siteOrigin &&
    ctx.normalizedAnchorPath === "/docs/self-hosting" &&
    normalizePathname(ctx.page) !== "/docs/self-hosting";

  return isSelfHostLink
    ? {
        event: "self_host_clicked",
        properties: {
          page: ctx.page,
          placement: resolvePlacement(ctx.anchor),
        },
      }
    : null;
};

const resolveOutboundClickEvent = (
  ctx: ClickEventContext
): QueuedPostHogEvent | null => {
  const target = classifyOutboundTarget(ctx.anchorUrl);

  return target === null
    ? null
    : {
        event: "outbound_link_clicked",
        properties: {
          page: ctx.page,
          target,
        },
      };
};

const ANCHOR_CLICK_RESOLVERS: readonly ((
  ctx: ClickEventContext
) => QueuedPostHogEvent | null)[] = [
  resolveAppAuthClickEvent,
  resolveSelfHostClickEvent,
  resolveOutboundClickEvent,
];

const resolveAnchorClickEvent = (
  ctx: ClickEventContext
): QueuedPostHogEvent | null => {
  for (const resolve of ANCHOR_CLICK_RESOLVERS) {
    const resolved = resolve(ctx);

    if (resolved !== null) {
      return resolved;
    }
  }

  return null;
};

const resolveDocumentClickEvent = (
  target: Element
): QueuedPostHogEvent | null => {
  const page = window.location.pathname;
  const siteOrigin = resolveSiteOrigin();
  const anchor = target.closest("a[href]");
  const anchorUrl = parseAnchorUrl(anchor);
  const markdownAction = resolveMarkdownAction(target, anchorUrl, siteOrigin);

  if (markdownAction !== null) {
    return {
      event: "markdown_action_clicked",
      properties: { action: markdownAction, page },
    };
  }

  if (anchor === null || anchorUrl === null) {
    return null;
  }

  return resolveAnchorClickEvent({
    anchor,
    anchorUrl,
    normalizedAnchorPath: normalizePathname(anchorUrl.pathname),
    page,
    siteOrigin,
  });
};

const handleDocumentClick = (event: Event): void => {
  if (!(event.target instanceof Element)) {
    return;
  }

  const resolved = resolveDocumentClickEvent(event.target);

  if (resolved !== null) {
    track(resolved.event, resolved.properties);
  }
};

/** Stops both tools at once. Returns whether they were running, as only a new page unloads them. */
export const stopAnalytics = (): boolean => {
  if (hasStarted) {
    hasStopped = true;
    pendingPostHogEvents.length = 0;
    listenerController?.abort();
    listenerController = null;
    window[`ga-disable-${activeGa4Id}`] = true;
    window.gtag?.("consent", "update", {
      ad_personalization: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      analytics_storage: "denied",
    });
  }

  return hasStarted;
};

/** Resets module-level analytics state between isolated unit tests. */
export const resetAnalyticsStateForTests = (): void => {
  listenerController?.abort();
  listenerController = null;
  capturePostHog = null;
  activeGa4Id = GA4_MEASUREMENT_ID;
  hasStarted = false;
  hasStopped = false;
  isLoadingPostHog = false;
  pendingPostHogEvents.length = 0;
};

/** The answer can change in another tab, or on a later page before the visitor comes back here. */
const stopUnlessAccepted = (): void => {
  if (readAnalyticsChoice() !== "accepted") {
    stopAnalytics();
    void forgetAnalytics();
  }
};

/** Starts the tools that have a key. Call it only for a visitor who accepted. */
export const startAnalytics = (keys: AnalyticsKeys): void => {
  if (hasStarted) {
    return;
  }

  hasStarted = true;
  hasStopped = false;

  if (keys.posthogKey.length > 0) {
    // A blocker can refuse the file. The page doesn't need it.
    void startPostHog(keys.posthogKey).catch(() => {
      capturePostHog = null;
      pendingPostHogEvents.length = 0;
    });
  }

  if (keys.ga4Id.length > 0) {
    activeGa4Id = keys.ga4Id;
    startGoogleAnalytics(keys.ga4Id);
  }

  listenerController = new AbortController();
  const { signal } = listenerController;

  document.addEventListener("click", handleDocumentClick, { signal });
  window.addEventListener(
    "peal:support-chat-open",
    () => {
      track("support_chat_opened", { page: window.location.pathname });
    },
    { signal }
  );
  window.addEventListener(
    "peal:open-search",
    () => {
      track("docs_search_used", { page: window.location.pathname });
    },
    { signal }
  );
  window.addEventListener("storage", stopUnlessAccepted, { signal });
  window.addEventListener(
    "pageshow",
    (event) => {
      if (event.persisted) {
        stopUnlessAccepted();
      }
    },
    { signal }
  );

  if (isNotFoundPage()) {
    track("page_not_found", { page: window.location.pathname });
  }
};
