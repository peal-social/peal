import * as Cluster from "@alchemy.run/effect-cluster";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { ReadClaims } from "./ReadClaims.ts";

/** How long the billed reads' claims are kept: past the month they were billed in, as the old server kept them. */
export const readsKeptForDays = 35;

const dayMillis = 24 * 60 * 60_000;

/**
 * Deletes what passed its retention at `now`: posts with their snapshots
 * and social account days, each by its platform's period (the store's
 * `purge`), and the billed reads' claims older than `readsKeptForDays`.
 * Running it again deletes nothing more.
 */
export const purgeAt = Effect.fn("Analytics.purge")(function* (now: DateTime.Utc) {
  const snapshots = yield* Snapshots;
  const claims = yield* ReadClaims;
  const purged = yield* snapshots.purge(now);
  const reads = yield* claims.purgeBefore(
    calendarDayOf(DateTime.makeUnsafe(DateTime.toEpochMillis(now) - readsKeptForDays * dayMillis)),
  );
  yield* Effect.logInfo("analytics purged").pipe(
    Effect.annotateLogs({ posts: purged.posts, days: purged.days, reads }),
  );

  return { ...purged, reads };
});

/**
 * Analytics' retention, once a day across the cluster: the store purges
 * itself, so nothing waits per post (see the report's count). Declared by
 * name; its schedule and job are given where the stack hosts it:
 *
 * ```ts
 * AnalyticsPurge.make(
 *   { main: import.meta.url, cron: purgeSchedule, skipIfOlderThan: "1 day" },
 *   Effect.succeed(Effect.flatMap(DateTime.now, purgeAt)).pipe(Effect.provide(stores)),
 * )
 * ```
 */
export class AnalyticsPurge extends Cluster.Cron<AnalyticsPurge>()("AnalyticsPurge") {}

/** Daily at 03:17 UTC, off the hour other jobs take. */
export const purgeSchedule = "17 3 * * *";
