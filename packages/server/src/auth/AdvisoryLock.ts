import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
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

interface ProcessLock {
  readonly semaphore: Semaphore.Semaphore;
  users: number;
}

const processLocks = new Map<string, ProcessLock>();

/** Runs one effect at a time for each key in this process, and forgets keys nobody uses. */
const withProcessLock = <A, E, R>(
  lockKey: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const lock = processLocks.get(lockKey) ?? { semaphore: Semaphore.makeUnsafe(1), users: 0 };
      processLocks.set(lockKey, lock);
      lock.users += 1;

      return lock;
    }),
    ({ semaphore }) => semaphore.withPermits(1)(effect),
    (lock) =>
      Effect.sync(() => {
        lock.users -= 1;
        if (lock.users === 0) {
          processLocks.delete(lockKey);
        }
      }),
  );

export interface AdvisoryLockOptions {
  /**
   * Shared by locks whose effects need more connections of the same pool. Each held lock keeps one
   * for itself, so without a limit well below the pool size they could all wait for each other.
   */
  readonly connections?: Semaphore.Semaphore;
}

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
  { connections }: AdvisoryLockOptions = {},
): Effect.Effect<A, E | AdvisoryLockError, R> =>
  Effect.gen(function* () {
    const maybeSql = yield* Effect.serviceOption(SqlClient);

    if (Option.isNone(maybeSql) || maybeSql.value.driver === "pglite") {
      return yield* withProcessLock(lockKey, effect);
    }

    const sql = maybeSql.value;
    const withConnection = connections?.withPermits(1) ?? identity;

    return yield* withProcessLock(
      lockKey,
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
      ).pipe(withConnection),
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
