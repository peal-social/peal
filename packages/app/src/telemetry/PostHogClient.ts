import type { PostHog } from "posthog-js";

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
  | "workspace_erased"
  | "workspace_switched";

export interface PostHogClientConfig {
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

let posthogClient: PostHog | null = null;
let posthogLoading: Promise<boolean> | null = null;
let pendingActions: PendingPostHogAction[] = [];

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
        capture_pageleave: true,
        capture_pageview: false,
        person_profiles: "identified_only",
        session_recording: {
          maskAllInputs: true,
          maskTextSelector: "[data-ph-no-capture]",
        },
        ui_host: "https://eu.posthog.com",
      });
      posthogClient = posthog;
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
  if (posthogClient === null) {
    enqueueAction({ _tag: "capture", event: "$pageview", properties: { path } });

    return;
  }

  posthogClient.capture("$pageview", { path });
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
