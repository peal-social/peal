import * as Predicate from "effect/Predicate";
import type { CaptureResult, Properties } from "posthog-js";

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
const SIGN_UP_LINK = "a[href^='https://app.peal.social/onboarding']";
const CHOICE_SECONDS = ANALYTICS_CHOICE_DAYS * 24 * 60 * 60;

let capturePostHog:
  | ((event: string, properties: EventProperties) => void)
  | null = null;

let hasStarted = false;
let hasStopped = false;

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
  for (const key of Object.keys(storage)) {
    if (key.startsWith("ph_") || key.startsWith("__ph")) {
      storage.removeItem(key);
    }
  }
};

/** Without it, "Decline" couldn't remove Google's cookies, so Google Analytics doesn't start. */
const canRemoveCookies = (): boolean => "cookieStore" in window;

const removeGoogleCookies = async (): Promise<void> => {
  const cookies = await window.cookieStore.getAll();

  const names = cookies
    .map((cookie) => cookie.name ?? "")
    .filter((name) => name === "_ga" || name.startsWith("_ga_"));

  await Promise.all(
    names.map(async (name) => {
      await window.cookieStore.delete(name);
    })
  );
};

/** Removes everything the two tools left in this browser. */
export const forgetAnalytics = async (): Promise<void> => {
  try {
    removePostHogEntries(window.localStorage);
    removePostHogEntries(window.sessionStorage);
  } catch {
    // Storage is blocked, so there is nothing to remove.
  }

  if (canRemoveCookies()) {
    await removeGoogleCookies();
  }
};

/** A link can carry an email address or an ad click ID after its `?`. The page is all we count. */
const withoutUrlQueries = (properties: Properties): Properties =>
  Object.fromEntries(
    Object.entries(properties).map(([name, value]) => [
      name,
      Predicate.isString(value) && /^https?:\/\//iu.test(value)
        ? value.replace(/[?#].*$/su, "")
        : value,
    ])
  );

const scrubEvent = (event: CaptureResult): CaptureResult => ({
  ...event,
  ...(event.$set && { $set: withoutUrlQueries(event.$set) }),
  ...(event.$set_once && { $set_once: withoutUrlQueries(event.$set_once) }),
  properties: withoutUrlQueries(event.properties),
});

const startPostHog = async (key: string): Promise<void> => {
  const { default: posthog } = await import("posthog-js");

  posthog.init(key, {
    advanced_disable_flags: true,
    api_host: "https://eu.i.posthog.com",
    autocapture: false,
    // Its opt-out is kept in storage, which "Decline" empties, so the refusal is checked here.
    before_send: (event) =>
      hasStopped || event === null ? null : scrubEvent(event),
    capture_pageleave: true,
    capture_pageview: true,
    disable_external_dependency_loading: true,
    disable_session_recording: true,
    disable_surveys: true,
    // PostHog also copies ad click IDs, such as `gclid`, into properties of their own.
    mask_personal_data_properties: true,
    loaded: (client) => {
      client.register({ environment: "production", source: "site" });
    },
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
};

const startGoogleAnalytics = (id: string): void => {
  // `gtag` is defined next to the notice, with the lines Google's own snippet starts with.
  window.gtag?.("consent", "default", {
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
  capturePostHog?.(event, properties);
  window.gtag?.("event", event, properties);
};

/** Stops both tools at once. Returns whether they were running, as only a new page unloads them. */
export const stopAnalytics = (): boolean => {
  if (hasStarted) {
    hasStopped = true;
    window[`ga-disable-${GA4_MEASUREMENT_ID}`] = true;
  }

  return hasStarted;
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

  if (keys.posthogKey.length > 0) {
    // A blocker can refuse the file. The page doesn't need it.
    void startPostHog(keys.posthogKey).catch(() => {
      capturePostHog = null;
    });
  }

  if (keys.ga4Id.length > 0 && canRemoveCookies()) {
    startGoogleAnalytics(keys.ga4Id);
  }

  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(SIGN_UP_LINK)) {
      track("sign_up_clicked", { page: window.location.pathname });
    }
  });
  window.addEventListener("peal:support-chat-open", () => {
    track("support_chat_opened", { page: window.location.pathname });
  });
  window.addEventListener("storage", stopUnlessAccepted);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      stopUnlessAccepted();
    }
  });
};
