import { sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { sharedDrizzle } from "./SharedDrizzle.ts";

// What Effect Cluster keeps of its own work, as staff read it on the
// console's health page: its runners, and the messages its entities have
// not handled yet (the models' commands and policies, the scheduled
// commands, each cron's next run), counted by entity type.

/** The messages one entity type has waiting. */
export const WaitingWork = Schema.Struct({
  /** The entity type, as the cluster names it (`ClusterCron/inboxComments`, a model's aggregate). */
  entityType: Schema.String,
  /** How many are waiting, the scheduled ones included. */
  waiting: Schema.Int,
  /** How many of them were due more than five minutes ago. */
  late: Schema.Int,
  /** When the oldest that is due was due; null when none is due yet. */
  oldestDueAt: Schema.NullOr(Schema.String),
});
export type WaitingWork = typeof WaitingWork.Type;

/** The cluster, as staff read it. */
export const ClusterFacts = Schema.Struct({
  /** Whether a cluster keeps its work in the database; false in memory, where the rest is empty. */
  clustered: Schema.Boolean,
  /** Runners whose heartbeat is recent, and every runner registered. */
  runners: Schema.Struct({ healthy: Schema.Int, registered: Schema.Int }),
  /** The entity types with work waiting, the most first, at most `waitingListed`. */
  work: Schema.Array(WaitingWork),
});
export type ClusterFacts = typeof ClusterFacts.Type;

/** How many entity types the read lists. */
export const waitingListed = 30;

/** How late a message may be before it counts as late. */
const lateAfter = Duration.minutes(5);

/** The runners' heartbeat window: Effect Cluster's `shardLockExpiration`, as the readiness check reads it. */
const heartbeatSeconds = 35;

/** What the staff's health page reads of the cluster. Never fails: a read that fails answers what it could not read as empty. */
export class ClusterHealth extends Context.Service<
  ClusterHealth,
  { readonly read: Effect.Effect<ClusterFacts> }
>()("Peal/ClusterHealth") {}

/** No cluster: a server whose models run in memory. */
export const MemoryClusterHealth = Layer.succeed(
  ClusterHealth,
  ClusterHealth.of({
    read: Effect.succeed({ clustered: false, runners: { healthy: 0, registered: 0 }, work: [] }),
  }),
);

const Runners = Schema.Struct({
  rows: Schema.Tuple([
    Schema.Struct({ healthy: Schema.FiniteFromString, registered: Schema.FiniteFromString }),
  ]),
});
const Work = Schema.Struct({
  rows: Schema.Array(
    Schema.Struct({
      entity_type: Schema.String,
      waiting: Schema.FiniteFromString,
      late: Schema.FiniteFromString,
      oldest_due: Schema.NullOr(Schema.FiniteFromString),
    }),
  ),
});

/**
 * The cluster's own tables in the database at `url` (`cluster_runners`,
 * `cluster_messages`, the default prefix): one query each, on a pool of
 * this Layer's scope.
 */
export const PostgresClusterHealth = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ClusterHealth,
    Effect.gen(function* () {
      const { db, scope } = yield* sharedDrizzle(url);

      const run = <A>(query: ReturnType<typeof sql>, schema: Schema.Decoder<A>) =>
        db.execute(query).pipe(
          Scope.provide(scope),
          Effect.flatMap((result) => Schema.decodeEffect(schema)(result)),
          Effect.option,
        );
      return ClusterHealth.of({
        read: Effect.gen(function* () {
          const nowMillis = yield* Clock.currentTimeMillis;
          const lateBefore = nowMillis - Duration.toMillis(lateAfter);
          const runners = yield* run(
            sql`select count(*) filter (where healthy and last_heartbeat > now() - make_interval(secs => ${heartbeatSeconds}))::text as healthy, count(*)::text as registered from cluster_runners`,
            Runners,
          );
          const work = yield* run(
            sql`select entity_type,
                  count(*)::text as waiting,
                  count(*) filter (where coalesce(deliver_at, 0) < ${lateBefore})::text as late,
                  min(coalesce(deliver_at, 0)) filter (where coalesce(deliver_at, 0) <= ${nowMillis})::text as oldest_due
                from cluster_messages
                where not processed
                group by entity_type
                order by count(*) desc, entity_type
                limit ${waitingListed}`,
            Work,
          );

          return {
            clustered: true,
            runners: Option.match(runners, {
              onNone: () => ({ healthy: 0, registered: 0 }),
              onSome: ({ rows: [row] }) => row,
            }),
            work: Option.match(work, {
              onNone: () => [],
              onSome: ({ rows }) =>
                rows.map((row) => ({
                  entityType: row.entity_type,
                  waiting: row.waiting,
                  late: row.late,
                  // A message with no delivery time was due when it was sent; its time is not kept, so none is said.
                  oldestDueAt:
                    row.oldest_due === null || row.oldest_due === 0
                      ? null
                      : DateTime.formatIso(DateTime.makeUnsafe(row.oldest_due)),
                })),
            }),
          };
        }).pipe(
          Effect.timeoutOrElse({
            duration: "3 seconds",
            orElse: () =>
              Effect.succeed({ clustered: true, runners: { healthy: 0, registered: 0 }, work: [] }),
          }),
        ),
      });
    }),
  );
