import posthog from "posthog-js";

export type PostHogClientEvent =
  | "account_deleted"
  | "ad_change_approved"
  | "ad_change_proposed"
  | "ad_change_rolled_back"
  | "connection_connected"
  | "mcp_snippet_copied"
  | "post_published"
  | "post_scheduled"
  | "review_batch_approved"
  | "subscription_cancelled"
  | "workspace_switched";

export interface PostHogClientConfig {
  readonly apiKey: string | undefined;
  readonly relayHost?: string;
}

let posthogInitialized = false;

/**
 * Initializes PostHog in the browser via the first-party `/pulse/site/e/` relay
 * with masked inputs, explicit `[data-ph-no-capture]` protection, and no auto-pageview spam.
 */
export const initPostHog = (config: PostHogClientConfig): boolean => {
  if (posthogInitialized || config.apiKey === undefined || config.apiKey.trim().length === 0) {
    return false;
  }

  posthog.init(config.apiKey, {
    api_host: config.relayHost ?? "/pulse/site/e/",
    capture_pageleave: true,
    capture_pageview: false,
    person_profiles: "identified_only",
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: "[data-ph-no-capture]",
    },
    ui_host: "https://us.posthog.com",
  });
  posthogInitialized = true;

  return true;
};

/** Captures a structured workspace funnel event when PostHog is active. */
export const captureAppEvent = (
  event: PostHogClientEvent,
  properties?: Readonly<Record<string, string | number | boolean>>,
): void => {
  if (!posthogInitialized) {
    return;
  }

  posthog.capture(event, properties);
};

/** Records an explicit virtual pageview on Effect UI route navigation. */
export const captureAppPageview = (path: string): void => {
  if (!posthogInitialized) {
    return;
  }

  posthog.capture("$pageview", { path });
};

/** Returns the active `x-posthog-session-id` header for backend Effect tracing correlation. */
export const currentPostHogSessionHeader = (): Readonly<Record<string, string>> => {
  if (!posthogInitialized) {
    return {};
  }

  const sessionId = posthog.get_session_id();

  return sessionId.length > 0 ? { "x-posthog-session-id": sessionId } : {};
};

/** Resets PostHog identity and session cookies cleanly on sign-out or account erasure. */
export const resetPostHogOnSignOut = (): void => {
  if (!posthogInitialized) {
    return;
  }

  posthog.reset();
};
