import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SqlClient } from "effect/sql/SqlClient";
import { releasePostgresAdvisoryLock } from "../shared/AdvisoryLock.ts";

export class AdvisoryLockError extends Schema.TaggedError<
  AdvisoryLockError,
  { readonly brand: unique symbol }
>()("AdvisoryLockError", {
  lockKey: Schema.String,
  reason: Schema.String,
}) {}

const memoryLocks = new Map<string, Semaphore.Semaphore>();

const getMemorySemaphore = (lockKey: string): Semaphore.Semaphore => {
  const existing = memoryLocks.get(lockKey);
  if (existing !== undefined) {
    return existing;
  }

  const created = Semaphore.makeUnsafe(1);
  memoryLocks.set(lockKey, created);

  return created;
};

/**
 * Distributed per-key advisory lock for rotating OAuth refresh tokens (TikTok, X, Bluesky)
 * and Meta Ads per-account serialized writes (`1` concurrent write per `adAccountId`):
 * - Uses an in-process keyed `Semaphore(1)` to guarantee intra-process mutual exclusion
 *   (preventing PostgreSQL session-lock re-entrancy within one node).
 * - When a pooled PostgreSQL `SqlClient` is present (`driver !== "pglite"`), reserves one
 *   dedicated connection via `sql.reserve` so `pg_advisory_lock` and `pg_advisory_unlock`
 *   ALWAYS execute on the exact same session connection (zero cross-connection unlock leaks).
 * - Fails closed with `AdvisoryLockError` if connection reservation or lock acquisition fails.
 */
export const withAdvisoryLock = <A, E, R>(
  lockKey: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | AdvisoryLockError, R> =>
  Effect.gen(function* () {
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const localSemaphore = getMemorySemaphore(lockKey);

    if (Option.isNone(maybeSql) || maybeSql.value.driver === "pglite") {
      return yield* localSemaphore.withPermits(1)(effect);
    }

    const sql = maybeSql.value;

    return yield* localSemaphore.withPermits(1)(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* sql.reserve.pipe(
            Effect.mapError(
              (error) =>
                new AdvisoryLockError({
                  lockKey,
                  reason: `Failed to reserve SQL connection for advisory lock: ${String(error)}`,
                }),
            ),
          );
          const onConn = <B, E2>(query: Effect.Effect<B, E2>) =>
            query.pipe(Effect.provideService(sql.transactionService, [connection, 0]));

          return yield* Effect.acquireUseRelease(
            onConn(sql`SELECT pg_advisory_lock(hashtextextended(${lockKey}, 0))`).pipe(
              Effect.mapError(
                (error) =>
                  new AdvisoryLockError({
                    lockKey,
                    reason: `Failed to acquire PostgreSQL advisory lock: ${String(error)}`,
                  }),
              ),
            ),
            () => effect,
            () => releasePostgresAdvisoryLock(sql, onConn, lockKey),
          );
        }),
      ),
    );
  });

/**
 * {@link withAdvisoryLock} on the database a route was built with. A request doesn't carry it, and
 * without it a lock only holds within this process.
 */
export const makeAdvisoryLock = Effect.map(Effect.serviceOption(SqlClient), (maybeSql) => {
  const database = Option.match(maybeSql, {
    onNone: () => Context.empty(),
    onSome: (sql) => Context.make(SqlClient, sql),
  });

  return <A, E, R>(lockKey: string, effect: Effect.Effect<A, E, R>) =>
    withAdvisoryLock(lockKey, effect).pipe(Effect.provideContext(database));
});
