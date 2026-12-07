import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import { type SQL, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

/**
 * Maximum Postgres connections held by the single shared Drizzle pool per
 * server process (`peal-api` or each `peal-runner`).
 *
 * Previously each of the 50 Drizzle stores called `Drizzle.Postgres(url)` in
 * its own Layer scope, opening up to 50 separate `@effect/sql-pg` pools of 10
 * connections per process (1,500 across 1 API + 2 runners; 3,000 during a
 * `start-first` rollout) against Postgres `max_connections = 100`.
 *
 * With 16 connections per process across 1 API + 2 runners (48 steady-state,
 * 64 during a `parallelism: 1` `start-first` rollout), total connections stay
 * within `max_connections = 100` alongside Effect Cluster, Better Auth,
 * `peal_metrics`, `peal_blog`, and Postgres background workers. The two lock
 * groups (token renewals and publishing claims, see `lockGroup`) hold at most
 * 4 connections each, so at least 8 always serve queries.
 */
export const sharedDrizzlePoolSize = 16;

/** Idle connections above minimum are reclaimed after 30 seconds. */
const sharedDrizzleIdleTimeout = "30 seconds" as const;

export type DrizzleDatabase = Effect.Success<ReturnType<typeof Drizzle.Postgres>>;

export interface SharedDrizzleHandle {
  readonly db: DrizzleDatabase;
  readonly scope: Scope.Scope;
  readonly run: <A, E, R>(
    query: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, never, Exclude<R, Scope.Scope>>;
  /**
   * A group of advisory locks with its own budget of `holders` connections,
   * so one store's slow locks never starve another's. Make one per store.
   */
  readonly lockGroup: (holders: number) => Exclusive;
}

/**
 * Runs `effect` while this process holds the transaction-level advisory lock
 * `lockId` (a bigint SQL expression, such as `hashtext(key)`): every process
 * on the database waits its turn. The lock is held by a transaction on its own
 * pool connection, and `effect` runs outside it on the shared pool, so its
 * writes commit on their own. The lock goes when `effect` ends, fails or is
 * interrupted, or when the connection drops.
 *
 * A call nested in another of the same group takes its lock on the outer
 * holder's transaction, with no permit or connection of its own, and keeps it
 * until the outer one ends (as a savepoint would): nesting never waits on its
 * own caller.
 */
export type Exclusive = <A, E>(lockId: SQL, effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;

interface Holder {
  readonly requests: Queue.Queue<{
    readonly lockId: SQL;
    readonly locked: Deferred.Deferred<void>;
  }>;
  readonly fiber: Fiber.Fiber<never>;
}

/** The lock holders the current fiber runs under, by lock group. */
const Holders = Context.Reference<ReadonlyMap<object, Holder>>("Peal/SharedDrizzle/Holders", {
  defaultValue: () => new Map(),
});

/**
 * One shared Drizzle/Postgres handle per process: both the `EffectPgDatabase`
 * and the `Scope` that owns its `@alchemy.run/sql` execution-memoized pool.
 *
 * Sharing both `db` and `scope` is essential because `@alchemy.run/sql`'s
 * `DeferredClient` memoizes its underlying `PgPool` per `Scope` instance.
 */
class SharedDrizzle extends Context.Service<SharedDrizzle, SharedDrizzleHandle>()(
  "Peal/SharedDrizzle",
) {}

const makeHandle = (db: DrizzleDatabase, scope: Scope.Scope): SharedDrizzleHandle => {
  const run: SharedDrizzleHandle["run"] = (query) => query.pipe(Scope.provide(scope), Effect.orDie);
  const lockOn = (lockId: SQL) => db.execute(sql`SELECT pg_advisory_xact_lock(${lockId})`);
  const lockGroup = (holders: number): Exclusive => {
    const group = {};
    const permits = Semaphore.makeUnsafe(holders);
    const outer: Exclusive = (lockId, effect) =>
      Effect.gen(function* () {
        const locked = yield* Deferred.make<void>();
        const requests = yield* Queue.unbounded<{
          readonly lockId: SQL;
          readonly locked: Deferred.Deferred<void>;
        }>();
        // Takes the first lock, then the nested calls' locks, in one
        // transaction. Interrupted when this scope closes: the rollback
        // releases every lock it took.
        const fiber = yield* run(
          db.transaction(() =>
            lockOn(lockId).pipe(
              Effect.andThen(Deferred.succeed(locked, undefined)),
              Effect.andThen(
                Effect.forever(
                  Queue.take(requests).pipe(
                    Effect.flatMap((request) =>
                      lockOn(request.lockId).pipe(
                        Effect.andThen(Deferred.succeed(request.locked, undefined)),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ).pipe(Effect.forkScoped);
        yield* Effect.raceFirst(Deferred.await(locked), Fiber.join(fiber));
        const current = yield* Holders;
        return yield* effect.pipe(
          Effect.provideService(Holders, new Map([...current, [group, { requests, fiber }]])),
        );
      }).pipe(Effect.scoped, permits.withPermits(1));
    const nested = <A, E>(holder: Holder, lockId: SQL, effect: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const locked = yield* Deferred.make<void>();
        yield* Queue.offer(holder.requests, { lockId, locked });
        yield* Effect.raceFirst(Deferred.await(locked), Fiber.join(holder.fiber));
        return yield* effect;
      });
    return (lockId, effect) =>
      Effect.flatMap(Holders, (current) => {
        const holder = current.get(group);
        return holder === undefined ? outer(lockId, effect) : nested(holder, lockId, effect);
      });
  };
  return { db, scope, run, lockGroup };
};

/**
 * Provides one bounded Drizzle/Postgres pool scoped to this Layer. Provide the
 * same Layer reference across sibling stores so Effect's Layer MemoMap opens a
 * single pool per process.
 */
export const SharedDrizzleLive = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
  options?: { readonly maxConnections?: number },
) =>
  Layer.effect(
    SharedDrizzle,
    Effect.gen(function* () {
      const db = yield* Drizzle.Postgres(url, {
        client: {
          maxConnections: options?.maxConnections ?? sharedDrizzlePoolSize,
          idleTimeout: sharedDrizzleIdleTimeout,
        },
      });
      const scope = yield* Effect.scope;
      return SharedDrizzle.of(makeHandle(db, scope));
    }),
  );

/**
 * Decodes up to `take` rows from a `take + 1` Drizzle query and computes the
 * next cursor when more rows exist.
 */
export const decodeCursorPage = <Row, Entry, Cursor, E, R>(
  rows: ReadonlyArray<Row>,
  take: number,
  decode: (row: Row) => Effect.Effect<Entry, E, R>,
  cursorOf: (last: Entry) => Cursor,
): Effect.Effect<
  { readonly entries: ReadonlyArray<Entry>; readonly cursor: Cursor | null },
  never,
  R
> =>
  Effect.gen(function* () {
    const entries = yield* Effect.forEach(rows.slice(0, take), (row) =>
      decode(row).pipe(Effect.orDie),
    );
    const last = entries.at(-1);
    return {
      entries,
      cursor: rows.length > take && last !== undefined ? cursorOf(last) : null,
    };
  });

/**
 * Resolves the process-shared Drizzle pool when `SharedDrizzle` is in scope,
 * falling back to an isolated per-Layer pool for standalone tests that build a
 * single store layer without `SharedDrizzleLive`.
 */
export const sharedDrizzle = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
): Effect.Effect<SharedDrizzleHandle, E, R | Scope.Scope> =>
  Effect.gen(function* () {
    const shared = yield* Effect.serviceOption(SharedDrizzle);
    if (Option.isSome(shared)) {
      return shared.value;
    }
    const db = yield* Drizzle.Postgres(url, {
      client: {
        maxConnections: sharedDrizzlePoolSize,
        idleTimeout: sharedDrizzleIdleTimeout,
      },
    });
    const scope = yield* Effect.scope;
    return makeHandle(db, scope);
  });
