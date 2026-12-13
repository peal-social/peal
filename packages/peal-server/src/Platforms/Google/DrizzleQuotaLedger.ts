import { and, like, lt, lte, sql } from "drizzle-orm";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { IndexDrizzle, indexDatabaseUrl } from "../../DrizzleStores.ts";
import { sharedDrizzle } from "../../SharedDrizzle.ts";
import { quotaDays } from "../schema.ts";
import { QuotaLedger, MemoryQuotaLedger } from "./Quota.ts";

/**
 * The quota ledger on Postgres (`platforms.quota_days`). A spend is one
 * insert that adds its units to the day's row only while the sum stays
 * within the allowance, so Postgres serializes the runners' spends on the
 * row. A ledger that does not answer spends nothing: nothing is sent.
 */
export const DrizzleQuotaLedger = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    QuotaLedger,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);

      const run = <A, E2, R2>(query: Effect.Effect<A, E2, R2>) =>
        query.pipe(Scope.provide(scope), Effect.option);
      return QuotaLedger.of({
        spend: ({ bucket, day, units, allowance }) =>
          units > allowance
            ? Effect.succeed(false)
            : run(
                db
                  .insert(quotaDays)
                  .values({ bucket, day, units })
                  .onConflictDoUpdate({
                    target: [quotaDays.bucket, quotaDays.day],
                    set: { units: sql`${quotaDays.units} + ${units}` },
                    setWhere: lte(quotaDays.units, allowance - units),
                  })
                  .returning({ units: quotaDays.units }),
              ).pipe(Effect.map((rows) => Option.exists(rows, (spent) => spent.length > 0))),
        exhaust: ({ bucket, day, allowance }) =>
          run(
            db
              .insert(quotaDays)
              .values({ bucket, day, units: allowance })
              .onConflictDoUpdate({
                target: [quotaDays.bucket, quotaDays.day],
                set: { units: sql`GREATEST(${quotaDays.units}, ${allowance})` },
              }),
          ).pipe(Effect.asVoid),
        prune: ({ bucketPrefix, before }) =>
          run(
            db
              .delete(quotaDays)
              .where(
                and(
                  like(
                    quotaDays.bucket,
                    `${bucketPrefix.replaceAll(/[\\%_]/gu, (c) => `\\${c}`)}%`,
                  ),
                  lt(quotaDays.day, before),
                ),
              ),
          ).pipe(Effect.asVoid),
      });
    }),
  );

/** The ledger on the index's Postgres where the server has one, in memory otherwise (the local entry). */
export const QuotaLedgerFromConfig = indexDatabaseUrl.pipe(
  Config.option,
  Effect.map((url) =>
    Option.isSome(url)
      ? url.value.pipe(Effect.succeed, DrizzleQuotaLedger, Layer.provide(IndexDrizzle))
      : MemoryQuotaLedger,
  ),
  Layer.unwrap,
);
