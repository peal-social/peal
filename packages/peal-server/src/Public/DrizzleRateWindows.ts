import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { asc, desc, gte, lt, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { dateAt } from "../Dates.ts";
import { RateWindows } from "./RateLimit.ts";
import { rateWindows } from "./schema.ts";

/**
 * The {@link RateWindows} on Postgres (`api.rate_windows`): one row per
 * caller and minute, counted up in one statement, so every process of the
 * server counts alike and two requests at once are both counted. The first
 * request of a minute deletes the minutes before the last ten. A failed
 * query is a defect.
 */
export const DrizzleRateWindows = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    RateWindows,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url);
      const scope = yield* Effect.scope;
      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.orDie);
      // Run the expired-window sweep at most once per minute per process so N callers
      // crossing a minute boundary together do not trigger N concurrent DELETE scans.
      let lastSweptWindowMs = -1;
      return RateWindows.of({
        take: (subject, window) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .insert(rateWindows)
                .values({ subject, window, count: 1 })
                .onConflictDoUpdate({
                  target: [rateWindows.subject, rateWindows.window],
                  set: { count: sql`${rateWindows.count} + 1` },
                })
                .returning({ count: rateWindows.count }),
            );
            const count = rows[0]?.count ?? 1;
            const windowMs = window.getTime();
            if (count === 1 && windowMs > lastSweptWindowMs) {
              lastSweptWindowMs = windowMs;
              yield* run(
                db
                  .delete(rateWindows)
                  .where(lt(rateWindows.window, dateAt(windowMs - 10 * 60_000))),
              );
            }
            return count;
          }),
        busiest: (since, take) =>
          run(
            db
              .select()
              .from(rateWindows)
              .where(gte(rateWindows.window, since))
              .orderBy(desc(rateWindows.count), asc(rateWindows.subject))
              .limit(take),
          ),
      });
    }),
  );
