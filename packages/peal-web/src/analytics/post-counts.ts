import { DateTime, Duration } from "effect";
import { countedPlatforms } from "peal-domain-analytics/Platform";
import type { PostHistory } from "peal-domain-analytics/Snapshots";

import { metricsOf } from "./dashboard.ts";
import type { MetricsSnapshot, Platform, PostMetrics } from "./shapes.ts";

// What a post's page says of its counts on each channel it went out on,
// from what the page holds (each channel the post went live on) and what
// the analytics model answered for each (`PostSnapshots`, or not found
// while it does not follow the post there).

/** How many days after it went live Peal reads a post's counts. */
export const postCountsReadForDays = 30;

/**
 * How long after it went live analytics starts following a post: it
 * follows what publishing announces as live, so two hours leaves room for
 * a late announcement. A post it does not follow by then, it never will.
 */
export const followedWithin = Duration.hours(2);

/** Why a channel present in the workspace is not read for now. */
export type Pause = "disabled" | "refreshNeeded";

/**
 * Why analytics no longer reads a post on a channel: `window` once it is
 * older than `postCountsReadForDays`, `removed` when Peal deleted it from
 * the platform, `disconnected` when its channel left the workspace.
 */
export type EndReason = "window" | "removed" | "disconnected" | "other";

/** A post's counts on one channel, as the page shows them. */
export interface TargetMetrics {
  /** When its counts were read last, if they were. */
  readonly lastCollectedAt: DateTime.Utc | null;
  readonly latest: PostMetrics | null;
  /** Every reading, oldest first. */
  readonly snapshots: readonly MetricsSnapshot[];
}

/** What a channel's row says. */
export type CountsState =
  // Counts were read; `ended` says why they are read no more, if not, and
  // `paused` why the channel is not read for now.
  | {
      readonly _tag: "read";
      readonly ended: EndReason | undefined;
      readonly paused: Pause | undefined;
      readonly tracked: TargetMetrics;
    }
  // Analytics follows the post, or may still: its counts show once read.
  | { readonly _tag: "toCome" }
  // The channel is turned off or needs reconnecting: nothing is read.
  | { readonly _tag: "paused"; readonly status: Pause }
  // Analytics stopped before reading anything.
  | { readonly _tag: "ended"; readonly reason: EndReason }
  // The platform gives Peal no counts for this account or post.
  | { readonly _tag: "uncounted"; readonly platform: Platform }
  // A story: it leaves after a day, and Peal reads nothing of it.
  | { readonly _tag: "story" }
  // Analytics never followed it, and will not now.
  | { readonly _tag: "none" };

/** One channel a post went live on, as its page knows it. */
export interface PostMetricsTarget {
  readonly targetId: string;
  /** The channel's name, as the post's page writes it. */
  readonly name: string;
  readonly platform: Platform;
  /** When it went live there. */
  readonly publishedAt: DateTime.Utc | null;
  /** Whether Peal removed it from the platform since. */
  readonly removed: boolean;
  /** Whether it went out as a story, which no platform counts. */
  readonly story: boolean;
  /** Why its channel is not read for now, if it is not. */
  readonly paused?: Pause | undefined;
}

/** What the analytics model answered for one channel of the post. */
export type Answer =
  | { readonly _tag: "found"; readonly history: PostHistory }
  | { readonly _tag: "notFound" };

export interface CountsRow {
  readonly name: string;
  readonly state: CountsState;
  readonly targetId: string;
}

/**
 * The platforms Peal counts on, before the server says which it reads:
 * every platform Peal has a reader for. The server's answer
 * (`CountedPlatforms`, X only where its reads are on) replaces it.
 */
const counted: readonly Platform[] = countedPlatforms;

const isRecent = (publishedAt: DateTime.Utc | null, now: DateTime.Utc) =>
  publishedAt !== null &&
  Duration.isLessThan(DateTime.distance(publishedAt, now), followedWithin);

/** A post's history as the page draws it. */
export const trackedOf = (history: PostHistory): TargetMetrics => ({
  lastCollectedAt: history.refreshedAt,
  latest: history.latest === null ? null : metricsOf(history.latest),
  snapshots: history.snapshots.map(({ at, metrics }) => ({
    collectedAt: at,
    metrics: metricsOf(metrics),
  })),
});

const foundState = (
  history: PostHistory,
  target: PostMetricsTarget
): CountsState => {
  if (history.untracked === "unsupported") {
    return history.latest === null
      ? { _tag: "uncounted", platform: target.platform }
      : {
          _tag: "read",
          ended: "other",
          paused: undefined,
          tracked: trackedOf(history),
        };
  }

  const ended: EndReason | undefined = history.untracked ?? undefined;

  const paused = ended === undefined ? target.paused : undefined;

  if (history.latest !== null) {
    return { _tag: "read", ended, paused, tracked: trackedOf(history) };
  }

  if (ended !== undefined) {
    return { _tag: "ended", reason: ended };
  }

  return paused === undefined
    ? { _tag: "toCome" }
    : { _tag: "paused", status: paused };
};

const notFoundState = (
  target: PostMetricsTarget,
  now: DateTime.Utc,
  countedOn: readonly Platform[]
): CountsState => {
  // Analytics never follows a post removed from its platform.
  if (target.removed) {
    return { _tag: "ended", reason: "removed" };
  }

  if (target.story) {
    return { _tag: "story" };
  }

  if (!countedOn.includes(target.platform)) {
    return { _tag: "uncounted", platform: target.platform };
  }

  if (!isRecent(target.publishedAt, now)) {
    return { _tag: "none" };
  }

  return target.paused === undefined
    ? { _tag: "toCome" }
    : { _tag: "paused", status: target.paused };
};

/** What one channel's row says, from the model's answer and the platforms this server counts on. */
export const countsStateOf = (
  target: PostMetricsTarget,
  answer: Answer,
  now: DateTime.Utc,
  countedOn: readonly Platform[] = counted
): CountsState =>
  answer._tag === "found"
    ? foundState(answer.history, target)
    : notFoundState(target, now, countedOn);

/**
 * Whether a channel is likely to show a chart once its counts load: for
 * the skeleton that stands in for its row.
 */
export const likelyCharted = (
  target: PostMetricsTarget,
  now: DateTime.Utc,
  countedOn: readonly Platform[] = counted
): boolean =>
  countedOn.includes(target.platform) &&
  target.publishedAt !== null &&
  !isRecent(target.publishedAt, now);
