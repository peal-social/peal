import { type SQL, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomUuid } from "../RandomIds.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";

/** This database as the bucket's folder knows it: its id, the epoch its owned sweeps reached, and whether it ever held the folder. */
export interface FolderSelf {
  readonly id: string;
  readonly epoch: number;
  readonly claimed: boolean;
}

/**
 * The Postgres cluster the database runs on: its system identifier, which
 * a restore from a physical backup, `pg_upgrade` or a dump loaded elsewhere
 * changes, and its timeline, which a promotion or a point-in-time restore
 * moves on.
 */
export interface Cluster {
  readonly system: string;
  readonly timeline: number;
}

/**
 * What this database keeps of its claim on the bucket's media folder
 * (`media.folder`, one row). Its failures are defects: a database that
 * cannot answer deletes nothing, and the policy that asked runs again.
 */
export class FolderRecord extends Context.Service<
  FolderRecord,
  {
    /** This database's row, made with a new id the first time. */
    readonly self: Effect.Effect<FolderSelf>;
    /** The row, without making it: what an operator reads before a claim. */
    readonly peek: Effect.Effect<Option.Option<FolderSelf>>;
    readonly cluster: Effect.Effect<Cluster>;
    /** Moves the epoch on, committed, and answers it. */
    readonly advance: Effect.Effect<number>;
    /** Notes that this database wrote or found the marker; once. */
    readonly markClaimed: Effect.Effect<void>;
    /** The key the orphan sweep stopped after, relative to the prefix; none to start over. */
    readonly orphanCursor: Effect.Effect<Option.Option<string>>;
    readonly saveOrphanCursor: (after: Option.Option<string>) => Effect.Effect<void>;
  }
>()("Peal/Media/FolderRecord") {}

const Row = Schema.Struct({
  id: Schema.String,
  epoch: Schema.FiniteFromString.pipe(Schema.decodeTo(Schema.Int)),
  claimed: Schema.Boolean,
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const ClusterRow = Schema.Struct({ system: Schema.String, timeline: Schema.Int });
const decodeCluster = Schema.decodeUnknownEffect(Schema.Array(ClusterRow));
const CursorRow = Schema.Struct({ cursor: Schema.NullOr(Schema.String) });
const decodeCursor = Schema.decodeUnknownEffect(Schema.Array(CursorRow));

/**
 * The record on Postgres, in the index's database, on the process's shared
 * Drizzle pool (it opens on the first query, so a plan never connects).
 * The cluster comes from `pg_control_system()` and the timeline of the
 * current WAL file, which a promotion changes at once, where the control
 * file waits for a checkpoint.
 */
export const postgresFolderRecord = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    FolderRecord,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);

      const query = (statement: SQL) =>
        run(db.execute(statement)).pipe(Effect.map((result) => result.rows));
      const rows = Effect.flatMap(
        query(
          sql`SELECT id, epoch::text AS epoch, claimed_at IS NOT NULL AS claimed FROM media.folder WHERE singleton`,
        ),
        decodeRows,
      );
      const peek = rows.pipe(
        Effect.map((found) => Option.fromUndefinedOr(found[0])),
        Effect.orDie,
      );
      const self = Effect.gen(function* () {
        yield* query(
          sql`INSERT INTO media.folder (singleton, id, epoch, created_at) VALUES (true, ${yield* randomUuid}, 0, now()) ON CONFLICT (singleton) DO NOTHING`,
        );
        const found = (yield* rows)[0];

        return found ?? (yield* Effect.die(new Error("media.folder has no row")));
      }).pipe(Effect.orDie);
      return FolderRecord.of({
        self,
        peek,
        cluster: query(
          sql`SELECT (SELECT system_identifier::text FROM pg_control_system()) AS system, ('x' || substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8))::bit(32)::int AS timeline`,
        ).pipe(
          Effect.flatMap(decodeCluster),
          Effect.flatMap((found) => Effect.fromOption(Option.fromUndefinedOr(found[0]))),
          Effect.orDie,
        ),
        advance: Effect.gen(function* () {
          yield* self;
          const moved = yield* query(
            sql`UPDATE media.folder SET epoch = epoch + 1 WHERE singleton RETURNING id, epoch::text AS epoch, claimed_at IS NOT NULL AS claimed`,
          ).pipe(Effect.flatMap(decodeRows));

          return moved[0]?.epoch ?? (yield* Effect.die(new Error("media.folder has no row")));
        }).pipe(Effect.orDie),
        markClaimed: query(
          sql`UPDATE media.folder SET claimed_at = now() WHERE singleton AND claimed_at IS NULL`,
        ).pipe(Effect.asVoid, Effect.orDie),
        orphanCursor: query(
          sql`SELECT orphan_cursor AS cursor FROM media.folder WHERE singleton`,
        ).pipe(
          Effect.flatMap(decodeCursor),
          Effect.map((found) => Option.fromNullishOr(found[0]?.cursor)),
          Effect.orDie,
        ),
        saveOrphanCursor: (after) =>
          query(
            sql`UPDATE media.folder SET orphan_cursor = ${Option.getOrNull(after)} WHERE singleton`,
          ).pipe(Effect.asVoid, Effect.orDie),
      });
    }),
  );

/** A record in memory, as a database that lives as long as the process: for the tests, and a server with no database. */
export const memoryFolderRecord = (
  cluster: Cluster = { system: `memory-${SecureRandom.uuidV4Unsafe()}`, timeline: 1 },
) => {
  let row: FolderSelf | undefined;
  let cursor = Option.none<string>();
  let current = cluster;
  const self = Effect.suspend(() =>
    row === undefined
      ? Effect.map(randomUuid, (id) => (row ??= { id, epoch: 0, claimed: false }))
      : Effect.succeed(row),
  );
  const record = FolderRecord.of({
    self,
    peek: Effect.sync(() => Option.fromUndefinedOr(row)),
    cluster: Effect.sync(() => current),
    advance: Effect.flatMap(self, (found) =>
      Effect.sync(() => {
        row = { ...found, epoch: found.epoch + 1 };
        return row.epoch;
      }),
    ),
    markClaimed: Effect.flatMap(self, (found) =>
      Effect.sync(() => void (row = { ...found, claimed: true })),
    ),
    orphanCursor: Effect.sync(() => cursor),
    saveOrphanCursor: (after) => Effect.sync(() => void (cursor = after)),
  });
  return {
    layer: Layer.succeed(FolderRecord, record),
    /** For the tests: the database as a restore or a rewind leaves it. */
    rewrite: (change: {
      readonly cluster?: Cluster;
      readonly epoch?: number;
      readonly id?: string;
    }) =>
      Effect.flatMap(self, (found) =>
        Effect.sync(() => {
          current = change.cluster ?? current;
          row = { ...found, epoch: change.epoch ?? found.epoch, id: change.id ?? found.id };
        }),
      ),
  };
};
