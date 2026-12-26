import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { AnalyticsConsentRecord } from "../persistence/AppPersistence.ts";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  ANALYTICS_CONSENT_VALID_DAYS,
  ANALYTICS_NOTICE_VERSION,
  isAnalyticsConsentRecordCurrent,
  purgePostHogBrowserStorage,
  readAnalyticsConsentRecord,
} from "../persistence/AppPersistence.ts";
import { isPostHogConfigured, startPostHog, stopPostHog } from "./PostHogClient.ts";

declare global {
  interface Navigator {
    readonly globalPrivacyControl?: boolean;
  }
}

export { ANALYTICS_CONSENT_VALID_DAYS, ANALYTICS_NOTICE_VERSION };

export const AnalyticsConsent = Schema.Literals([
  "unavailable",
  "undecided",
  "granted",
  "declined",
]);
export type AnalyticsConsent = typeof AnalyticsConsent.Type;

/** Returns true when the browser sends a Global Privacy Control or Do Not Track signal. */
export const browserRefusesTracking = (): boolean => {
  try {
    if (!("navigator" in globalThis)) {
      return false;
    }

    return (
      globalThis.navigator.globalPrivacyControl === true || globalThis.navigator.doNotTrack === "1"
    );
  } catch {
    return false;
  }
};

/**
 * Pure. A record from another user, another notice version, or 180 days ago counts as no choice.
 * When no valid choice exists for `userId`, a browser GPC or DNT signal resolves to `"declined"`.
 */
export const resolveAnalyticsConsent = (input: {
  readonly browserRefusesTracking?: boolean;
  readonly nowMs: number;
  readonly record: AnalyticsConsentRecord | null;
  readonly userId: string;
}): "undecided" | "granted" | "declined" => {
  const { browserRefusesTracking: refuses = false, nowMs, record, userId } = input;
  const trimmedUserId = userId.trim();

  if (
    trimmedUserId.length === 0 ||
    !isAnalyticsConsentRecordCurrent(record, nowMs) ||
    record.userId !== trimmedUserId
  ) {
    return refuses ? "declined" : "undecided";
  }

  return record.choice;
};

const readAndResolveConsent = (userId: string): Effect.Effect<AnalyticsConsent> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;

    const consent = resolveAnalyticsConsent({
      browserRefusesTracking: browserRefusesTracking(),
      nowMs,
      record: readAnalyticsConsentRecord(),
      userId,
    });
    if (consent !== "granted") {
      purgePostHogBrowserStorage();
    }
    return consent;
  });

/**
 * Watches the browser's persisted analytics consent for `userId`.
 * Emits `"unavailable"` and completes when PostHog is not configured; otherwise emits immediately
 * and on cross-tab `storage` updates, purging PostHog storage whenever consent is not `"granted"`.
 */
export const watchAnalyticsConsent = (userId: string): Stream.Stream<AnalyticsConsent> =>
  Stream.suspend(() => {
    if (!isPostHogConfigured()) {
      return Stream.make("unavailable" as const);
    }

    const storageTicks: Stream.Stream<unknown> =
      "window" in globalThis &&
      Predicate.isFunction(globalThis.window?.addEventListener) &&
      Predicate.isFunction(globalThis.window?.removeEventListener)
        ? Stream.fromEventListener<StorageEvent>(globalThis.window, "storage").pipe(
            Stream.filter(
              (event) => event.key === null || event.key === ANALYTICS_CONSENT_STORAGE_KEY,
            ),
          )
        : Stream.empty;

    return Stream.merge(Stream.make(undefined), storageTicks).pipe(
      Stream.mapEffect(() => readAndResolveConsent(userId)),
    );
  });

/**
 * Subscription stream that starts PostHog on acquisition and stops + purges it on scope release
 * (consent revoked, sign-out, user switch, `/demo`, or public visitor route).
 */
export const postHogWhileGranted: Stream.Stream<never> = Stream.unwrap(
  Effect.acquireRelease(
    Effect.sync(() => {
      void startPostHog();
    }),
    () =>
      Effect.sync(() => {
        stopPostHog();
      }),
  ).pipe(Effect.as(Stream.never)),
);
