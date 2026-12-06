import * as Drizzle from "@alchemy.run/drizzle/Postgres";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";

/**
 * Maximum Postgres connections held by the single shared Drizzle pool per
 * server process (`peal-api` or each `peal-runner`).
 *
 * Previously each of the 50 Drizzle stores called `Drizzle.Postgres(url)` in
 * its own Layer scope, opening up to 50 separate `@effect/sql-pg` pools of 10
 * connections per process (1,500 across 1 API + 2 runners; 3,000 during a
 * `start-first` rollout) against Postgres `max_connections = 100`.
 *
 * With 8 connections per process across 1 API + 2 runners (24 steady-state,
 * 32 during a `parallelism: 1` `start-first` rollout), total connections stay
 * well within `max_connections = 100` alongside Effect Cluster, Better Auth,
 * `peal_metrics`, `peal_blog`, and Postgres background workers.
 */
export const sharedDrizzlePoolSize = 8;

/** Idle connections above minimum are reclaimed after 30 seconds. */
export const sharedDrizzleIdleTimeout = "30 seconds" as const;

export type DrizzleDatabase = Effect.Success<ReturnType<typeof Drizzle.Postgres>>;

export interface SharedDrizzleHandle {
  readonly db: DrizzleDatabase;
  readonly scope: Scope.Scope;
  readonly run: <A, E, R>(
    query: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, never, Exclude<R, Scope.Scope>>;
}

/**
 * One shared Drizzle/Postgres handle per process: both the `EffectPgDatabase`
 * and the `Scope` that owns its `@alchemy.run/sql` execution-memoized pool.
 *
 * Sharing both `db` and `scope` is essential because `@alchemy.run/sql`'s
 * `DeferredClient` memoizes its underlying `PgPool` per `Scope` instance.
 */
export class SharedDrizzle extends Context.Service<SharedDrizzle, SharedDrizzleHandle>()(
  "Peal/SharedDrizzle",
) {}

const makeHandle = (db: DrizzleDatabase, scope: Scope.Scope): SharedDrizzleHandle => ({
  db,
  scope,
  run: (query) => query.pipe(Scope.provide(scope), Effect.orDie),
});

/**
 * Provides one bounded Drizzle/Postgres pool scoped to this Layer. Provide the
 * same Layer reference across sibling stores so Effect's Layer MemoMap opens a
 * single pool per process.
 */
export const SharedDrizzleLive = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
  options?: { readonly maxConnections?: number },
): Layer.Layer<SharedDrizzle, E, R> =>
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
