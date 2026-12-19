import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type { SqlClient } from "effect/sql/SqlClient";

const unlockAllRetrySchedule = Schedule.spaced("25 millis").pipe(Schedule.upTo({ times: 1 }));

/**
 * Releases a PostgreSQL session advisory lock on a reserved connection.
 *
 * When targeted `pg_advisory_unlock` fails (e.g., transient statement timeout or
 * cancellation while the TCP socket remains open), retries `pg_advisory_unlock_all()`.
 * If that still fails, terminates the backend session via `pg_terminate_backend(pg_backend_pid())`
 * so PostgreSQL drops all session locks and `PgPool` retires the connection instead of
 * returning a locked connection to the pool.
 */
export const releasePostgresAdvisoryLock = (
  sql: SqlClient,
  onConn: <A, E>(query: Effect.Effect<A, E>) => Effect.Effect<A, E>,
  lockKey: string,
): Effect.Effect<void> =>
  onConn(sql`SELECT pg_advisory_unlock(hashtextextended(${lockKey}, 0))`).pipe(
    Effect.asVoid,
    Effect.catchCause((unlockCause) =>
      Effect.gen(function* () {
        yield* Effect.logWarning(
          `pg_advisory_unlock failed for "${lockKey}"; attempting pg_advisory_unlock_all()`,
          unlockCause,
        );
        yield* Effect.suspend(() => onConn(sql`SELECT pg_advisory_unlock_all()`)).pipe(
          Effect.retry(unlockAllRetrySchedule),
          Effect.asVoid,
          Effect.catchCause((unlockAllCause) =>
            Effect.gen(function* () {
              yield* Effect.logError(
                `pg_advisory_unlock_all failed for "${lockKey}"; terminating backend session to avoid returning a locked connection to the pool`,
                unlockAllCause,
              );
              yield* onConn(sql`SELECT pg_terminate_backend(pg_backend_pid())`).pipe(Effect.ignore);
            }),
          ),
        );
      }),
    ),
  );
