import * as DomainDurableObjects from "@alchemy.run/domain/DurableObjects";
import * as DomainCluster from "@alchemy.run/domain/EffectCluster";
import type { Platform } from "@alchemy.run/domain/Platform";
import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { PgClient } from "@effect/sql-pg";
import { RuntimeContext } from "alchemy/RuntimeContext";
import type { InputGateShape } from "alchemy/Workers/InputGate";
import { makeInputGate } from "alchemy/Workers/InputGate";
import type {
  ListOptions,
  Namespace,
  ObjectImpl,
  ObjectStateShape,
  ObjectStorage,
  Stub,
} from "alchemy/Workers/ObjectHost";
import { callOnce, ObjectState, parseObjectName } from "alchemy/Workers/ObjectHost";
import { storageCallbacks } from "alchemy/Workers/StorageCallbacks";
import * as Clock from "effect/Clock";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as SingleRunner from "effect/cluster/SingleRunner";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { WorkflowEngine } from "effect/workflow";
import { sha256Hex } from "../db/OperationalStoreTypes.ts";
import { shortenAdChangeLists } from "./AdChangeLists.ts";
import {
  domainObjectBelongsToWorkspace,
  eventOwnerRecord,
  needsEventForOwner,
} from "./DomainObjectOwnership.ts";
import {
  computeSnapshotDelta,
  isSnapshotDeltaKey,
  readSnapshotSeq,
  replayVerifiedDeltas,
  shouldCompactAfterDelta,
  shouldCompactBeforeDelta,
  SNAPSHOT_KEY,
  snapshotDeltaKey,
} from "./ViewSnapshotDelta.ts";
import {
  isUnkeptInput,
  isViewObject,
  UNLOGGED_VIEW_OBJECTS,
  withRecentSources,
} from "./ViewStorage.ts";

const MAX_CACHED_INSTANCES = 4096;
/** Characters of stored text the cached objects keep in memory together: 256 MiB at two bytes each. */
export const MaxCachedLength = Context.Reference<number>("Peal/MaxCachedLength", {
  defaultValue: () => 128 * 1024 * 1024,
});
/**
 * Whether view updates write append-only `snapshot+*` delta rows (default `true`).
 * Set to `false` (via `PEAL_VIEW_SNAPSHOT_DELTAS=false`) to stop writing new deltas and
 * compact any existing delta chain into `snapshot` on the next write before downgrading.
 */
export const ViewSnapshotDeltasEnabled = Context.Reference<boolean>(
  "Peal/ViewSnapshotDeltasEnabled",
  {
    defaultValue: () => true,
  },
);
/**
 * The largest message PostgreSQL may send, in bytes. A row above it cannot be read any more, so it
 * stays well above the largest value the server stores (see `maxWorkspacePostsLength`). The driver
 * allows 16 MiB, which the posts of one busy workspace used to pass.
 */
const MAX_DATABASE_MESSAGE_BYTES = 64 * 1024 * 1024;
const SQL_BATCH_CHUNK_SIZE = 1000;
const ALARMS_INDEX_NAME = "alchemy_domain_objects_alarms";
const CALLBACKS_INDEX_NAME = "alchemy_domain_objects_callbacks";
const DOMAIN_RETENTION_BATCH_SIZE = 1000;
const DOMAIN_RETENTION_MAX_BATCHES_PER_KIND = 50;
/** How long work the database refused waits before it is tried again: 1 second, doubling to a minute. */
const RECOVERY_SCHEDULE = Schedule.min([
  Schedule.exponential("1 second"),
  Schedule.spaced("1 minute"),
]).pipe(Schedule.jittered);
const CANCELLED_SCHEDULED_VALUE = JSON.stringify("cancelled");

/** Default retention windows for `alchemy_domain_objects` dedupe rows (matching upstream EffectCluster defaults). */
export const DOMAIN_RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const DOMAIN_DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const DOMAIN_CANCELLED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const DOMAIN_REWRITE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface DomainRetentionOptions {
  readonly cancelledMs?: number;
  readonly deliveriesMs?: number;
  readonly receiptsMs?: number;
  readonly rewritesMs?: number;
}

export interface DomainRetentionSummary {
  readonly cancelledPruned: number;
  readonly deliveriesPruned: number;
  readonly receiptsPruned: number;
  readonly rewritesPruned: number;
  readonly viewEntriesPruned: number;
  readonly totalPruned: number;
}

/**
 * Domain durable-object and Effect Cluster mailbox relations required in PostgreSQL
 * for `PostgresDomainPlatformLayer` readiness probes.
 */
export const REQUIRED_DOMAIN_RELATIONS: readonly string[] = [
  "alchemy_domain_objects",
  "alchemy_domain_objects_at",
  "cluster_messages",
  "cluster_replies",
];

const AlarmRowSchema = Schema.Struct({ object: Schema.String });
const DeletedDomainRowSchema = Schema.Struct({ key: Schema.String, object: Schema.String });
const StorageRowSchema = Schema.Struct({ key: Schema.String, value: Schema.String });
const IndexReadyRowSchema = Schema.Struct({ ready: Schema.Boolean });
const WorkspaceAnalyticsIdRowSchema = Schema.Struct({ workspace_id: Schema.String });
const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const encodeJsonUnknown = Schema.encodeEffect(JsonUnknownSchema);
const decodeJsonUnknown = Schema.decodeEffect(JsonUnknownSchema);
const isFiniteNumber = Schema.is(Schema.Finite);

/**
 * The logs of an object: one row for each event it recorded, took in or sent on, for good. They are
 * read from PostgreSQL when a range is asked for, never kept in memory: a log can hold far more
 * than the state it leads to.
 */
const LOG_PREFIXES = ["entry:", "event:", "in:"] as const;
const isLogKey = (key: string): boolean => LOG_PREFIXES.some((prefix) => key.startsWith(prefix));
/** Where a prefix ends, in the `C` order the keys are stored in. */
const endOfPrefix = (prefix: string): string => `${prefix.slice(0, -1)};`;

const logsIn = ({ prefix }: ListOptions): readonly string[] =>
  prefix === undefined || prefix.length === 0
    ? LOG_PREFIXES
    : LOG_PREFIXES.filter((log) => prefix.startsWith(log) || log.startsWith(prefix));

const isInRange = (key: string, { end, prefix, start, startAfter }: ListOptions): boolean =>
  (prefix === undefined || key.startsWith(prefix)) &&
  (start === undefined || key >= start) &&
  (startAfter === undefined || key > startAfter) &&
  (end === undefined || key < end);

/** Whether these options read a log from its first row on. */
const readsFromStart = (log: string, options: ListOptions): boolean =>
  options.prefix === log &&
  options.start === undefined &&
  options.startAfter === undefined &&
  options.reverse !== true;

/** The key a cached object remembers one of its events under, to tell whose it is. No row has it. */
const OWNER_EVENT_KEY = "event:";

const compareKeysAsc = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const compareKeysDesc = (left: string, right: string): number => {
  if (left > right) return -1;
  if (left < right) return 1;
  return 0;
};

const makeObjectRuntimeContext = (id: string) => ({
  Type: "Peal.PostgresClusterObject",
  env: {},
  get: <T>() => Effect.succeed<T | undefined>(undefined),
  id,
  set: (key: string) => Effect.succeed(key),
});

export class ClusterObjectNotFoundError extends Schema.TaggedError<
  ClusterObjectNotFoundError,
  { readonly brand: unique symbol }
>()("ClusterObjectNotFoundError", {
  classKey: Schema.String,
}) {}

interface AlarmCallbackRef {
  fire: Effect.Effect<void>;
}

interface StorageFailureRef {
  /** Runs whenever an operation on the object's storage fails or is cut short. */
  notify: Effect.Effect<void>;
}

interface BackgroundTaskItem {
  readonly effect: Effect.Effect<void>;
  readonly onForked?: (fiber: Fiber.Fiber<void, never>) => Effect.Effect<void>;
}

interface RunningObjectInstance {
  readonly cachedLength: () => number;
  readonly call: (method: string, args: readonly unknown[]) => Effect.Effect<unknown>;
  readonly dispose: () => Effect.Effect<void>;
  readonly isActive: () => boolean;
  readonly isDisposed: () => boolean;
  readonly isInvalidated: () => boolean;
  readonly markDisposed: () => void;
  readonly markInvalidated: () => void;
  readonly matchesWorkspace: (workspaceId: string) => boolean;
  readonly pruneCachedKey: (key: string) => void;
  readonly release: () => void;
  readonly retain: () => void;
}

interface SnapshotState {
  readonly baseHash: string;
  readonly baseLength: number;
  readonly baseSeq: number;
  readonly deltaBytes: number;
  readonly deltaKeys: readonly string[];
  readonly nextSeq: number;
  readonly value: Schema.Json;
}

interface TxOverlay {
  /** By log, the last of the rows at its start that this transaction deleted. */
  readonly goneThrough: Map<string, string>;
  /**
   * View snapshot staged inside this transaction:
   * - `undefined`: untouched in this transaction (inherit committed snapshot)
   * - `null`: deleted in this transaction
   * - `SnapshotState`: written in this transaction
   */
  snap?: SnapshotState | null | undefined;
  readonly staged: Map<string, string | null>;
}

/**
 * Counts the rows of a page that this transaction did not delete. When the page is the next one from
 * the start of `log`, the deleted rows before the first other one are gone through.
 */
const countLive = (
  page: ReadonlyArray<typeof StorageRowSchema.Type>,
  tx: TxOverlay | undefined,
  log: string | null,
): number => {
  let live = 0;
  for (const { key } of page) {
    if (tx?.staged.get(key) !== null) {
      live += 1;
    } else if (log !== null && live === 0) {
      tx.goneThrough.set(log, key);
    }
  }

  return live;
};

interface CachedStorageHandle {
  readonly isDisposed: () => boolean;
  readonly isInvalidated: () => boolean;
  readonly markDisposed: () => void;
  readonly markInvalidated: () => void;
  readonly matchesWorkspace: (workspaceId: string) => boolean;
  readonly pruneCachedKey: (key: string) => void;
  readonly cachedLength: () => number;
  readonly storage: ObjectStorage;
}

interface DeletedDomainRow {
  readonly key: string;
  readonly object: string;
}

const isCallableMethod = (
  value: unknown,
): value is (...args: readonly unknown[]) => Effect.Effect<unknown> => typeof value === "function";

const isPropertyKeyString = Schema.is(Schema.String);

const workspaceCacheInvalidators = new Set<
  (workspaceId: string, deletedObjects: ReadonlySet<string>) => Effect.Effect<void>
>();
const domainKeyPruners = new Set<(rows: readonly DeletedDomainRow[]) => void>();

/**
 * Evicts any cached single-node Postgres domain object instances belonging to `workspaceId`
 * after direct SQL GDPR erasure (`DELETE FROM alchemy_domain_objects`) so subsequent reads
 * re-hydrate from Postgres (observing only the preserved `Erased` workspace tombstone).
 * `deletedObjects` names the objects the erasure deleted, which are evicted as well.
 */
export const invalidatePostgresObjectCacheForWorkspace = (
  workspaceId: string,
  deletedObjects: ReadonlySet<string> = new Set(),
): Effect.Effect<void> =>
  Effect.forEach(
    [...workspaceCacheInvalidators],
    (invalidate) => invalidate(workspaceId, deletedObjects).pipe(Effect.ignore),
    { concurrency: "unbounded", discard: true },
  );

type DomainRetentionMode =
  | "plain"
  | "cancelled_scheduled"
  | "completed_rewrite"
  | "settled_revision"
  | "unkept_input"
  | "view_entry";

interface DomainRetentionKind {
  readonly bucket: "receipts" | "deliveries" | "cancelled" | "rewrites" | "viewEntries";
  readonly mode: DomainRetentionMode;
  readonly prefix: string;
  readonly windowMs: number;
}

const backfillMissingDomainTimestamps = (sql: SqlClient, now: number, kind: DomainRetentionKind) =>
  kind.mode === "cancelled_scheduled"
    ? sql`
        UPDATE alchemy_domain_objects
        SET at = ${now}
        WHERE at IS NULL
          AND starts_with(key, ${kind.prefix})
          AND value = ${CANCELLED_SCHEDULED_VALUE}
      `
    : sql`
        UPDATE alchemy_domain_objects
        SET at = ${now}
        WHERE at IS NULL
          AND starts_with(key, ${kind.prefix})
      `;

const notifyPrunedDomainRows = (rows: readonly DeletedDomainRow[]): void => {
  if (rows.length === 0) {
    return;
  }
  for (const prune of domainKeyPruners) {
    prune(rows);
  }
};

const sweepDomainRetentionKind = (
  sql: SqlClient,
  deleteBatchQuery: (req: {
    readonly cutoff: number;
    readonly mode: DomainRetentionMode;
    readonly prefix: string;
  }) => Effect.Effect<readonly DeletedDomainRow[], SqlError.SqlError | Schema.SchemaError>,
  now: number,
  kind: DomainRetentionKind,
) =>
  Effect.gen(function* () {
    yield* backfillMissingDomainTimestamps(sql, now, kind);
    const cutoff = now - kind.windowMs;
    let deletedCount = 0;

    for (let batch = 0; batch < DOMAIN_RETENTION_MAX_BATCHES_PER_KIND; batch += 1) {
      const deleted = yield* deleteBatchQuery({
        cutoff,
        mode: kind.mode,
        prefix: kind.prefix,
      });
      notifyPrunedDomainRows(deleted);
      deletedCount += deleted.length;

      if (deleted.length < DOMAIN_RETENTION_BATCH_SIZE) {
        break;
      }
    }

    return deletedCount;
  });

/**
 * Lists distinct workspace IDs that have persisted `WorkspaceAnalytics` or `WorkspaceAds` view
 * rows in `alchemy_domain_objects`, including workspaces whose last token was already deleted.
 */
export const listPostgresWorkspaceAnalyticsIds = (
  sql: SqlClient,
): Effect.Effect<readonly string[], SqlError.SqlError | Schema.SchemaError> => {
  const query = SqlSchema.findAll({
    Request: Schema.Void,
    Result: WorkspaceAnalyticsIdRowSchema,
    execute: () => sql`
      SELECT DISTINCT split_part(object, '/', 2) AS workspace_id
      FROM alchemy_domain_objects
      WHERE (
        starts_with(object, 'Peal.WorkspaceAnalyticsView')
        OR starts_with(object, 'Peal.WorkspaceAdsView')
      )
        AND position('/' IN object) > 0
        AND key = 'snapshot'
    `,
  });

  return query(undefined).pipe(
    Effect.map((rows) => rows.map((row) => row.workspace_id).filter((id) => id.length > 0)),
  );
};

/**
 * Periodically sweeps expired domain dedupe rows (`receipt:`, `decided:`, `seen:`,
 * cancelled `scheduled:`, completed `rw:`, and settled `revised:` markers) from
 * `alchemy_domain_objects` by `at` timestamp.
 *
 * Replaces per-write KV `aged:*` scans disabled via `{ retention: false }` while keeping
 * retention windows at or above upstream `@alchemy.run/domain/EffectCluster` defaults
 * (30 days for receipts/decisions, 7 days for policy deliveries, cancelled schedules,
 * completed rewrite receipts, and settled view revision markers). Also deletes the `entry:` rows
 * earlier versions wrote for every change of a view, and the `in:` and `rev:` rows of the views
 * that keep no log.
 */
export const prunePostgresDomainRetentionOnce = (
  sql: SqlClient,
  options: DomainRetentionOptions = {},
): Effect.Effect<DomainRetentionSummary, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const receiptsMs = Math.max(0, options.receiptsMs ?? DOMAIN_RECEIPT_RETENTION_MS);
    const deliveriesMs = Math.max(0, options.deliveriesMs ?? DOMAIN_DELIVERY_RETENTION_MS);
    const cancelledMs = Math.max(0, options.cancelledMs ?? DOMAIN_CANCELLED_RETENTION_MS);
    const rewritesMs = Math.max(0, options.rewritesMs ?? DOMAIN_REWRITE_RETENTION_MS);

    const deleteBatchQuery = SqlSchema.findAll({
      Request: Schema.Struct({
        cutoff: Schema.Finite,
        mode: Schema.Literals([
          "plain",
          "cancelled_scheduled",
          "completed_rewrite",
          "settled_revision",
          "unkept_input",
          "view_entry",
        ]),
        prefix: Schema.String,
      }),
      Result: DeletedDomainRowSchema,
      execute: (req) => {
        if (req.mode === "cancelled_scheduled") {
          return sql`
            DELETE FROM alchemy_domain_objects
            WHERE (object, key) IN (
              SELECT object, key FROM alchemy_domain_objects
              WHERE at < ${req.cutoff}
                AND starts_with(key, ${req.prefix})
                AND value = ${CANCELLED_SCHEDULED_VALUE}
              LIMIT ${DOMAIN_RETENTION_BATCH_SIZE}
            )
              AND at < ${req.cutoff}
              AND value = ${CANCELLED_SCHEDULED_VALUE}
            RETURNING object, key
          `;
        }

        if (req.mode === "completed_rewrite") {
          return sql`
            DELETE FROM alchemy_domain_objects
            WHERE (object, key) IN (
              SELECT o.object, o.key FROM alchemy_domain_objects AS o
              WHERE o.at < ${req.cutoff}
                AND starts_with(o.key, ${req.prefix})
                AND o.value LIKE '%"done":true%'
                AND NOT EXISTS (
                  SELECT 1 FROM alchemy_domain_objects AS j
                  WHERE j.object = o.object AND j.key = 'rw-job'
                )
              LIMIT ${DOMAIN_RETENTION_BATCH_SIZE}
            )
              AND at < ${req.cutoff}
            RETURNING object, key
          `;
        }

        if (req.mode === "settled_revision") {
          return sql`
            DELETE FROM alchemy_domain_objects
            WHERE (object, key) IN (
              SELECT o.object, o.key FROM alchemy_domain_objects AS o
              WHERE o.at < ${req.cutoff}
                AND starts_with(o.key, ${req.prefix})
                AND NOT EXISTS (
                  SELECT 1 FROM alchemy_domain_objects AS w
                  WHERE w.object = o.object
                    AND w.key = 'rev-wait:' || substring(o.key FROM 9)
                )
              LIMIT ${DOMAIN_RETENTION_BATCH_SIZE}
            )
              AND at < ${req.cutoff}
            RETURNING object, key
          `;
        }

        const ofView = Match.value(req.mode).pipe(
          Match.when(
            "unkept_input",
            () => sql`AND object ~ ${sql.literal(`'${UNLOGGED_VIEW_OBJECTS}'`)}`,
          ),
          Match.when("view_entry", () => sql`AND object ~ '^Peal\\.\\w+View(V\\d+)?/'`),
          Match.orElse(() => sql``),
        );

        return sql`
          DELETE FROM alchemy_domain_objects
          WHERE (object, key) IN (
            SELECT object, key FROM alchemy_domain_objects
            WHERE at < ${req.cutoff}
              AND starts_with(key, ${req.prefix})
              ${ofView}
            LIMIT ${DOMAIN_RETENTION_BATCH_SIZE}
          )
            AND at < ${req.cutoff}
          RETURNING object, key
        `;
      },
    });

    const kinds: readonly DomainRetentionKind[] = [
      { bucket: "receipts", mode: "plain", prefix: "receipt:", windowMs: receiptsMs },
      { bucket: "receipts", mode: "plain", prefix: "decided:", windowMs: receiptsMs },
      { bucket: "deliveries", mode: "plain", prefix: "seen:", windowMs: deliveriesMs },
      {
        bucket: "cancelled",
        mode: "cancelled_scheduled",
        prefix: "scheduled:",
        windowMs: cancelledMs,
      },
      { bucket: "rewrites", mode: "completed_rewrite", prefix: "rw:", windowMs: rewritesMs },
      { bucket: "rewrites", mode: "settled_revision", prefix: "revised:", windowMs: rewritesMs },
      // Views emit no events any more (see `Peal`'s views). Each one of these was a copy of a whole
      // view, and nothing reads them.
      { bucket: "viewEntries", mode: "view_entry", prefix: "entry:", windowMs: 0 },
      // Earlier versions logged every event these views took in. Nothing reads that log any more.
      { bucket: "viewEntries", mode: "unkept_input", prefix: "in:", windowMs: 0 },
      { bucket: "viewEntries", mode: "unkept_input", prefix: "rev:", windowMs: 0 },
    ];

    const counts = { cancelled: 0, deliveries: 0, receipts: 0, rewrites: 0, viewEntries: 0 };
    for (const kind of kinds) {
      counts[kind.bucket] += yield* sweepDomainRetentionKind(sql, deleteBatchQuery, now, kind);
    }

    return {
      cancelledPruned: counts.cancelled,
      deliveriesPruned: counts.deliveries,
      receiptsPruned: counts.receipts,
      rewritesPruned: counts.rewrites,
      totalPruned: Object.values(counts).reduce((total, count) => total + count, 0),
      viewEntriesPruned: counts.viewEntries,
    };
  });

/**
 * Single-node PostgreSQL 18 Effect Cluster platform for `@alchemy.run/domain`:
 * - `PgClient.layer` shared across domain object storage, Effect Cluster sharding, and `OperationalStorePostgres`
 * - Write-through cached, transaction-batched single-node `ObjectStorage` over `alchemy_domain_objects`
 *   (1-query cold hydration, 0-SQL hot reads/lists, single-statement batched upserts/deletes on commit)
 * - `{ retention: false }` so Postgres row timestamps (`at`) replace per-write KV `aged:*` scans
 * - Partial alarm index (`alchemy_domain_objects_alarms`) with single-query startup recovery and fiber cleanup
 * - `SingleRunner.layer({ runnerStorage: "memory", shardingConfig: { entityMessagePollInterval: "1 hour", shardsPerGroup: 1 } })`
 *   + `ClusterWorkflowEngine.layer` retaining SQL-backed `MessageStorage` while avoiding 300-shard Postgres advisory lock polling
 *   and idle 10-second `cluster_messages` polling while `Peal` defines zero sagas.
 */
export const PostgresDomainPlatformLayer: Layer.Layer<
  Platform | WorkflowEngine.WorkflowEngine | SecureRandom.SecureRandom,
  never,
  SqlClient
> = Layer.mergeAll(
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const runtimeScope = yield* Scope.Scope;
      const maxCachedLength = yield* MaxCachedLength;
      const viewSnapshotDeltasEnabled = yield* ViewSnapshotDeltasEnabled;
      yield* ObjectHost.migrate(sql);
      yield* shortenAdChangeLists(sql).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not shorten the lists of ad changes that are too long", error),
        ),
      );

      const checkIndexQuery = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: IndexReadyRowSchema,
        execute: (indexName) => sql`SELECT (to_regclass(${indexName}) IS NOT NULL) AS ready`,
      });

      const alarmsIndexCheck = yield* checkIndexQuery(ALARMS_INDEX_NAME).pipe(
        Effect.orElseSucceed(() => ({ _tag: "None" as const })),
      );
      if (alarmsIndexCheck._tag === "None" || !alarmsIndexCheck.value.ready) {
        yield* sql`
          CREATE INDEX IF NOT EXISTS alchemy_domain_objects_alarms
          ON alchemy_domain_objects (object)
          WHERE key = '~alarm'
        `.pipe(Effect.ignore);
      }

      const callbacksIndexCheck = yield* checkIndexQuery(CALLBACKS_INDEX_NAME).pipe(
        Effect.orElseSucceed(() => ({ _tag: "None" as const })),
      );
      if (callbacksIndexCheck._tag === "None" || !callbacksIndexCheck.value.ready) {
        yield* sql`
          CREATE INDEX IF NOT EXISTS alchemy_domain_objects_callbacks
          ON alchemy_domain_objects (object)
          WHERE key >= 'cb:' AND key < 'cb;'
        `.pipe(Effect.ignore);
      }

      const loadAllPendingAlarmsQuery = SqlSchema.findAll({
        Request: Schema.Void,
        Result: AlarmRowSchema,
        execute: () => sql`
          SELECT DISTINCT object FROM alchemy_domain_objects WHERE key = '~alarm'
          UNION
          SELECT DISTINCT object FROM alchemy_domain_objects WHERE key >= 'cb:' AND key < 'cb;'
        `,
      });

      const keysOfLog = (prefix: string) =>
        sql`(key >= ${prefix} AND key < ${endOfPrefix(prefix)})`;

      const loadObjectRowsQuery = SqlSchema.findAll({
        Request: Schema.String,
        Result: StorageRowSchema,
        execute: (object) => sql`
          SELECT key, value FROM alchemy_domain_objects
          WHERE object = ${object} AND NOT ${sql.or(LOG_PREFIXES.map(keysOfLog))}
          ORDER BY key
        `,
      });

      const loadFirstEventQuery = SqlSchema.findOneOption({
        Request: Schema.String,
        Result: StorageRowSchema,
        execute: (object) => sql`
          SELECT key, value FROM alchemy_domain_objects
          WHERE object = ${object} AND ${keysOfLog("event:")}
          ORDER BY key
          LIMIT 1
        `,
      });

      const loadLogRowQuery = SqlSchema.findOneOption({
        Request: Schema.Struct({ key: Schema.String, object: Schema.String }),
        Result: StorageRowSchema,
        execute: ({ key, object }) => sql`
          SELECT key, value FROM alchemy_domain_objects WHERE object = ${object} AND key = ${key}
        `,
      });

      const findLogKeysQuery = SqlSchema.findAll({
        Request: Schema.Struct({ keys: Schema.Array(Schema.String), object: Schema.String }),
        Result: Schema.Struct({ key: Schema.String }),
        execute: ({ keys, object }) => sql`
          SELECT key FROM alchemy_domain_objects
          WHERE object = ${object} AND ${sql.in("key", keys)}
        `,
      });

      /** The rows of one log in a range. Only these, and at most `limit` of them, are read. */
      const loadLogRange = (
        object: string,
        log: string,
        { end, limit, prefix, reverse, start, startAfter }: ListOptions,
      ) =>
        SqlSchema.findAll({
          Request: Schema.Void,
          Result: StorageRowSchema,
          execute: () => sql`
            SELECT key, value FROM alchemy_domain_objects
            WHERE ${sql.and([
              sql`object = ${object}`,
              keysOfLog(log),
              ...(prefix === undefined ? [] : [sql`starts_with(key, ${prefix})`]),
              ...(start === undefined ? [] : [sql`key >= ${start}`]),
              ...(startAfter === undefined ? [] : [sql`key > ${startAfter}`]),
              ...(end === undefined ? [] : [sql`key < ${end}`]),
            ])}
            ORDER BY key ${sql.literal(reverse === true ? "DESC" : "ASC")}
            ${limit === undefined ? sql`` : sql`LIMIT ${limit}`}
          `,
        })(undefined);

      const upsertObjectRows = (
        object: string,
        entries: readonly (readonly [string, string])[],
        at: number,
      ) =>
        Effect.gen(function* () {
          for (let offset = 0; offset < entries.length; offset += SQL_BATCH_CHUNK_SIZE) {
            const slice = entries.slice(offset, offset + SQL_BATCH_CHUNK_SIZE);
            const first = slice[0];
            if (first === undefined) continue;
            const rows: [
              {
                readonly at: number;
                readonly key: string;
                readonly object: string;
                readonly value: string;
              },
              ...{
                readonly at: number;
                readonly key: string;
                readonly object: string;
                readonly value: string;
              }[],
            ] = [
              { at, key: first[0], object, value: first[1] },
              ...slice.slice(1).map(([key, value]) => ({ at, key, object, value })),
            ];
            yield* sql`
              INSERT INTO alchemy_domain_objects ${sql.insert(rows)}
              ON CONFLICT (object, key) DO UPDATE SET value = excluded.value, at = excluded.at
            `;
          }
        });

      const deleteObjectKeys = (object: string, keys: readonly string[]) =>
        Effect.gen(function* () {
          for (let offset = 0; offset < keys.length; offset += SQL_BATCH_CHUNK_SIZE) {
            const slice = keys.slice(offset, offset + SQL_BATCH_CHUNK_SIZE);
            if (slice.length === 0) continue;
            yield* sql`
              DELETE FROM alchemy_domain_objects
              WHERE object = ${object} AND ${sql.in("key", slice)}
            `;
          }
        });

      /** What an overlay changes. Log rows are not cached, so deleting one is always written. */
      const changedRows = (
        overlay: ReadonlyMap<string, string | null>,
        currentCache: ReadonlyMap<string, string>,
      ) => {
        const puts: Array<readonly [string, string]> = [];
        const deletes: string[] = [];

        for (const [key, val] of overlay) {
          if (val === null) {
            if (isLogKey(key) || currentCache.has(key)) {
              deletes.push(key);
            }
          } else if (currentCache.get(key) !== val) {
            puts.push([key, val]);
          }
        }

        return { deletes, puts };
      };

      const flushStorageOverlay = (
        object: string,
        overlay: ReadonlyMap<string, string | null>,
        currentCache: ReadonlyMap<string, string>,
        isInvalidated: () => boolean,
      ) =>
        Effect.gen(function* () {
          if (isInvalidated()) {
            return;
          }

          const { deletes, puts } = changedRows(overlay, currentCache);
          if (puts.length === 0 && deletes.length === 0) {
            return;
          }

          const at = yield* Clock.currentTimeMillis;
          if (isInvalidated()) {
            return;
          }

          if (puts.length > 0 && puts.length <= SQL_BATCH_CHUNK_SIZE && deletes.length === 0) {
            yield* upsertObjectRows(object, puts, at);
            return;
          }

          if (deletes.length > 0 && deletes.length <= SQL_BATCH_CHUNK_SIZE && puts.length === 0) {
            yield* deleteObjectKeys(object, deletes);
            return;
          }

          yield* sql.withTransaction(
            Effect.gen(function* () {
              if (isInvalidated()) {
                return;
              }
              if (puts.length > 0) {
                yield* upsertObjectRows(object, puts, at);
              }
              if (deletes.length > 0) {
                yield* deleteObjectKeys(object, deletes);
              }
            }),
          );
        });

      // What every live object keeps in memory, in characters.
      let cachedLengthOfAll = 0;

      const makeCachedObjectStorage = (
        fullId: string,
        gate: InputGateShape,
        failure: StorageFailureRef,
      ): CachedStorageHandle => {
        let loaded = false;
        let invalidated = false;
        let disposed = false;
        let activeTx: TxOverlay | undefined;
        let snap: SnapshotState | undefined;
        let snapOverhead = 0;
        const isDeltaView = isViewObject(fullId);
        const cache = new Map<string, string>();
        let cachedLength = 0;

        const resize = (change: number): void => {
          cachedLength += change;
          cachedLengthOfAll += change;
        };
        const setSnap = (next: SnapshotState | undefined): void => {
          snap = next;
          // Parsed JS objects + memoized decoded views retain roughly 2x extra memory on top of
          // the raw cached JSON strings, so count 3x total weight toward `MaxCachedLength`.
          const nextOverhead =
            next === undefined || disposed ? 0 : (next.baseLength + next.deltaBytes) * 2;
          if (nextOverhead !== snapOverhead) {
            resize(nextOverhead - snapOverhead);
            snapOverhead = nextOverhead;
          }
        };
        const forget = (key: string): void => {
          const value = cache.get(key);
          if (value !== undefined && cache.delete(key)) {
            resize(-key.length - value.length);
          }
        };
        const remember = (key: string, value: string): void => {
          forget(key);
          // An object that was given up keeps nothing: nobody would take it out of the count again.
          if (!disposed) {
            cache.set(key, value);
            resize(key.length + value.length);
          }
        };
        const forgetAll = (): void => {
          setSnap(undefined);
          cache.clear();
          resize(-cachedLength);
        };

        const isDisposed = (): boolean => disposed;
        const isInvalidated = (): boolean => invalidated || disposed;
        const markInvalidated = (): void => {
          invalidated = true;
        };
        const markDisposed = (): void => {
          invalidated = true;
          disposed = true;
          forgetAll();
        };

        const pruneCachedKey = (key: string): void => {
          if (disposed || activeTx?.staged.has(key) === true) {
            return;
          }
          if (key.startsWith("scheduled:") && cache.get(key) !== CANCELLED_SCHEDULED_VALUE) {
            return;
          }
          if (key === SNAPSHOT_KEY || isSnapshotDeltaKey(key)) {
            setSnap(undefined);
          }
          forget(key);
        };

        const currentDeltaKeys = (): readonly string[] => {
          const keys = new Set<string>();
          for (const key of cache.keys()) {
            if (isSnapshotDeltaKey(key)) {
              keys.add(key);
            }
          }
          if (activeTx !== undefined) {
            for (const [key, val] of activeTx.staged) {
              if (!isSnapshotDeltaKey(key)) {
                continue;
              }
              if (val === null) {
                keys.delete(key);
              } else {
                keys.add(key);
              }
            }
          }

          return [...keys].toSorted(compareKeysAsc);
        };

        const parseCachedDeltaRow = (
          key: string,
        ): Effect.Effect<{
          readonly key: string;
          readonly length: number;
          readonly parsed: Schema.Json | undefined;
        }> => {
          const raw = cache.get(key);
          if (raw === undefined) {
            return Effect.succeed({ key, length: 0, parsed: undefined });
          }

          return callOnce<Schema.Json>(decodeJsonUnknown(raw)).pipe(
            Effect.map((parsed) => ({ key, length: raw.length, parsed })),
            Effect.orElseSucceed(() => ({ key, length: raw.length, parsed: undefined })),
          );
        };

        const cleanupStaleDeltas = (
          staleDeltaKeys: readonly string[],
          baseSeq: number,
        ): Effect.Effect<void> =>
          Effect.gen(function* () {
            if (staleDeltaKeys.length === 0) {
              return;
            }
            yield* Effect.logWarning(
              `Ignoring and deleting ${String(staleDeltaKeys.length)} stale snapshot delta row(s) for ${fullId} (base seq ${String(baseSeq)} mismatch)`,
            );
            for (const staleKey of staleDeltaKeys) {
              forget(staleKey);
            }
            if (!isInvalidated()) {
              yield* deleteObjectKeys(fullId, staleDeltaKeys).pipe(Effect.ignore);
            }
          });

        const reconstructSnap = (): Effect.Effect<SnapshotState | undefined> =>
          Effect.gen(function* () {
            const raw = cache.get(SNAPSHOT_KEY);
            if (raw === undefined) {
              return undefined;
            }
            const baseValue = yield* callOnce<Schema.Json>(decodeJsonUnknown(raw));
            const baseHash = yield* sha256Hex(raw);
            const baseSeq = readSnapshotSeq(baseValue);
            const deltaKeys = [...cache.keys()].filter(isSnapshotDeltaKey).toSorted(compareKeysAsc);
            const parsedDeltas = yield* Effect.forEach(deltaKeys, parseCachedDeltaRow, {
              concurrency: 1,
            });
            const replayed = replayVerifiedDeltas(baseValue, { baseHash, baseSeq }, parsedDeltas);
            yield* cleanupStaleDeltas(replayed.staleDeltaKeys, baseSeq);
            const nextSeq = Math.max(replayed.maxSeq, replayed.appliedDeltaKeys.length) + 1;
            const reconstructed: SnapshotState = {
              baseHash,
              baseLength: raw.length,
              baseSeq,
              deltaBytes: replayed.appliedDeltaBytes,
              deltaKeys: replayed.appliedDeltaKeys,
              nextSeq,
              value: replayed.value,
            };
            setSnap(reconstructed);

            return reconstructed;
          });

        const currentSnap = (): Effect.Effect<SnapshotState | undefined> =>
          Effect.suspend(() => {
            if (activeTx !== undefined) {
              if (activeTx.snap === null) {
                return Effect.undefined;
              }
              if (activeTx.snap !== undefined) {
                return Effect.succeed(activeTx.snap);
              }
            }
            if (snap !== undefined) {
              return Effect.succeed(snap);
            }

            return reconstructSnap();
          });

        const tryStageDelta = (
          before: SnapshotState,
          kept: Schema.Json,
          overlay: Map<string, string | null>,
        ): Effect.Effect<SnapshotState | undefined, Schema.SchemaError> =>
          Effect.gen(function* () {
            if (
              shouldCompactBeforeDelta({
                baseLength: before.baseLength,
                deltaBytes: before.deltaBytes,
                deltaCount: before.deltaKeys.length,
              })
            ) {
              return undefined;
            }
            const delta = computeSnapshotDelta(before.value, kept, {
              baseHash: before.baseHash,
              baseSeq: before.baseSeq,
            });
            if (delta === undefined) {
              return undefined;
            }
            const deltaText = yield* encodeJsonUnknown(delta);
            if (
              shouldCompactAfterDelta({
                baseLength: before.baseLength,
                deltaBytes: before.deltaBytes,
                nextDeltaLength: deltaText.length,
              })
            ) {
              return undefined;
            }
            const deltaKey = snapshotDeltaKey(before.nextSeq);
            overlay.set(deltaKey, deltaText);

            return {
              baseHash: before.baseHash,
              baseLength: before.baseLength,
              baseSeq: before.baseSeq,
              deltaBytes: before.deltaBytes + deltaText.length,
              deltaKeys: [...before.deltaKeys, deltaKey],
              nextSeq: before.nextSeq + 1,
              value: kept,
            };
          });

        const stageSnapshotWrite = (
          kept: Schema.Json,
          overlay: Map<string, string | null>,
        ): Effect.Effect<SnapshotState, Schema.SchemaError> =>
          Effect.gen(function* () {
            const before = yield* currentSnap();
            if (viewSnapshotDeltasEnabled && before !== undefined) {
              const stagedDelta = yield* tryStageDelta(before, kept, overlay);
              if (stagedDelta !== undefined) {
                return stagedDelta;
              }
            }

            for (const deltaKey of currentDeltaKeys()) {
              overlay.set(deltaKey, null);
            }
            const fullText = yield* encodeJsonUnknown(kept);
            const baseHash = yield* sha256Hex(fullText);
            overlay.set(SNAPSHOT_KEY, fullText);

            return {
              baseHash,
              baseLength: fullText.length,
              baseSeq: readSnapshotSeq(kept),
              deltaBytes: 0,
              deltaKeys: [],
              nextSeq: 1,
              value: kept,
            };
          });

        const orDieAndNotify = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A> =>
          effect.pipe(
            Effect.orDie,
            Effect.onError(() => failure.notify),
          );
        const run = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A> =>
          gate.storage(orDieAndNotify(effect));

        const rememberOwner = (event: string): void => {
          const owner = eventOwnerRecord(event);
          if (owner !== undefined) {
            remember(OWNER_EVENT_KEY, owner);
          }
        };

        const applyCommittedSnap = (nextSnap: SnapshotState | null | undefined): void => {
          if (nextSnap === null) {
            setSnap(undefined);
          } else if (nextSnap !== undefined) {
            setSnap(nextSnap);
          }
        };

        const commitOverlay = (
          overlay: ReadonlyMap<string, string | null>,
          nextSnap?: SnapshotState | null,
        ): Effect.Effect<void> =>
          Effect.uninterruptible(
            flushStorageOverlay(fullId, overlay, cache, isInvalidated).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  if (isInvalidated()) {
                    return;
                  }
                  for (const [key, val] of overlay) {
                    if (isLogKey(key)) {
                      if (val !== null && key.startsWith("event:") && !cache.has(OWNER_EVENT_KEY)) {
                        rememberOwner(val);
                      }
                    } else if (val === null) {
                      forget(key);
                    } else {
                      remember(key, val);
                    }
                  }
                  applyCommittedSnap(nextSnap);
                }),
              ),
              Effect.onError(() =>
                Effect.sync(() => {
                  // Commit outcome in PostgreSQL is unknown when a flush fails: drop the
                  // in-memory cache so the next operation reloads authoritative rows from Postgres.
                  loaded = false;
                  forgetAll();
                }),
              ),
              orDieAndNotify,
            ),
          );

        const ensureLoaded: Effect.Effect<void> = Effect.suspend(() => {
          if (loaded || disposed) {
            return Effect.void;
          }

          return Effect.gen(function* () {
            const rows = yield* loadObjectRowsQuery(fullId);
            // Its events alone say whose it is, once an object has no state any more.
            const firstEvent = needsEventForOwner(fullId, rows)
              ? yield* loadFirstEventQuery(fullId)
              : Option.none();
            if (disposed) {
              return;
            }
            forgetAll();
            for (const row of rows) {
              remember(row.key, row.value);
            }
            if (Option.isSome(firstEvent)) {
              rememberOwner(firstEvent.value.value);
            }
            loaded = true;
          }).pipe(orDieAndNotify);
        });

        /** What this object holds under `key`: staged, cached, or in its logs. */
        const readRaw = (
          key: string,
        ): Effect.Effect<string | undefined, Schema.SchemaError | SqlError.SqlError> =>
          Effect.gen(function* () {
            const staged = activeTx?.staged.get(key);
            if (staged !== undefined) {
              return staged ?? undefined;
            }
            if (!isLogKey(key)) {
              return cache.get(key);
            }
            const row = disposed ? Option.none() : yield* loadLogRowQuery({ key, object: fullId });

            return Option.getOrUndefined(row)?.value;
          });

        /** Which of `keys` hold a value. Reads no value from the logs. */
        const presentKeys = (
          keys: ReadonlySet<string>,
        ): Effect.Effect<readonly string[], Schema.SchemaError | SqlError.SqlError> =>
          Effect.gen(function* () {
            const present: string[] = [];
            const logKeys: string[] = [];
            for (const key of keys) {
              const staged = activeTx?.staged.get(key);
              if (staged === undefined && isLogKey(key)) {
                logKeys.push(key);
              } else if (staged === undefined ? cache.has(key) : staged !== null) {
                present.push(key);
              }
            }
            const stored =
              logKeys.length === 0 || disposed
                ? []
                : yield* findLogKeysQuery({ keys: logKeys, object: fullId });

            return [...present, ...stored.map((row) => row.key)];
          });

        const get = <T>(key: string): Effect.Effect<T | undefined> =>
          run(
            Effect.gen(function* () {
              yield* ensureLoaded;
              if (isDeltaView) {
                if (isSnapshotDeltaKey(key)) {
                  return undefined;
                }
                if (key === SNAPSHOT_KEY) {
                  const current = yield* currentSnap();

                  return current === undefined
                    ? undefined
                    : yield* callOnce<T>(Effect.succeed(current.value));
                }
              }
              const raw = yield* readRaw(key);
              if (raw === undefined) {
                return undefined;
              }

              return yield* callOnce<T>(decodeJsonUnknown(raw));
            }),
          );

        const isHiddenDeltaKey = (key: string): boolean => isDeltaView && isSnapshotDeltaKey(key);

        const stagePutEntry = <T>(
          entryKey: string,
          entryValue: T | undefined,
          batch: Map<string, string | null>,
        ): Effect.Effect<
          { readonly snap?: SnapshotState | undefined; readonly wrote: boolean },
          Schema.SchemaError
        > =>
          Effect.gen(function* () {
            if (isUnkeptInput(fullId, entryKey) || isHiddenDeltaKey(entryKey)) {
              return { wrote: false };
            }
            const kept = withRecentSources(fullId, entryKey, entryValue ?? null);
            if (isDeltaView && entryKey === SNAPSHOT_KEY) {
              const jsonKept = yield* callOnce<Schema.Json>(Effect.succeed(kept));
              const nextSnap = yield* stageSnapshotWrite(jsonKept, batch);
              if (activeTx !== undefined) {
                activeTx.snap = nextSnap;
              }

              return { snap: nextSnap, wrote: true };
            }
            const encoded = yield* encodeJsonUnknown(kept);
            batch.set(entryKey, encoded);

            return { wrote: true };
          });

        function put<T>(key: string, value: T): Effect.Effect<void>;
        function put<T>(entries: Record<string, T>): Effect.Effect<void>;
        function put<T>(keyOrEntries: string | Record<string, T>, value?: T): Effect.Effect<void> {
          return run(
            Effect.gen(function* () {
              yield* ensureLoaded;
              if (isInvalidated()) {
                return;
              }
              const entries: ReadonlyArray<readonly [string, T | undefined]> = isPropertyKeyString(
                keyOrEntries,
              )
                ? [[keyOrEntries, value]]
                : Object.entries(keyOrEntries);
              const batch =
                activeTx !== undefined ? activeTx.staged : new Map<string, string | null>();
              let nextSnap: SnapshotState | undefined;
              let wroteAny = false;

              for (const [entryKey, entryValue] of entries) {
                const staged = yield* stagePutEntry(entryKey, entryValue, batch);
                wroteAny ||= staged.wrote;
                if (staged.snap !== undefined) {
                  nextSnap = staged.snap;
                }
              }

              if (!wroteAny || isInvalidated() || activeTx !== undefined) {
                return;
              }

              yield* commitOverlay(batch, nextSnap);
            }),
          );
        }

        const deleteCount = (isSingle: boolean, count: number): boolean | number =>
          isSingle ? count > 0 : count;

        const stageDeleteKeys = (
          target: Map<string, string | null>,
          keysToDelete: readonly string[],
          deltaKeysToDelete: readonly string[],
        ): void => {
          for (const key of keysToDelete) {
            target.set(key, null);
          }
          for (const deltaKey of deltaKeysToDelete) {
            target.set(deltaKey, null);
          }
        };

        function del(key: string): Effect.Effect<boolean>;
        function del(keys: ReadonlyArray<string>): Effect.Effect<number>;
        function del(keyOrKeys: string | ReadonlyArray<string>): Effect.Effect<boolean | number> {
          const isSingle = isPropertyKeyString(keyOrKeys);
          const rawKeys = isSingle ? [keyOrKeys] : keyOrKeys;
          const keys = rawKeys.filter((key) => !isHiddenDeltaKey(key));

          return run(
            Effect.gen(function* () {
              yield* ensureLoaded;
              if (keys.length === 0 || isInvalidated()) {
                return deleteCount(isSingle, 0);
              }

              const deletesSnapshot = isDeltaView && keys.includes(SNAPSHOT_KEY);
              const existingKeys = yield* presentKeys(new Set(keys));
              const deltaKeysToDelete = deletesSnapshot ? currentDeltaKeys() : [];
              if (activeTx !== undefined) {
                stageDeleteKeys(activeTx.staged, keys, deltaKeysToDelete);
                if (deletesSnapshot) {
                  activeTx.snap = null;
                }

                return deleteCount(isSingle, existingKeys.length);
              }

              if (existingKeys.length === 0 && deltaKeysToDelete.length === 0) {
                return deleteCount(isSingle, 0);
              }

              const batch = new Map<string, string | null>();
              stageDeleteKeys(batch, existingKeys, deltaKeysToDelete);
              yield* commitOverlay(batch, deletesSnapshot ? null : undefined);
              if (isInvalidated()) {
                return deleteCount(isSingle, 0);
              }

              return deleteCount(isSingle, existingKeys.length);
            }),
          );
        }

        /**
         * The first `limit` rows of a log's range that this transaction did not delete, with the
         * deleted ones before them. A transaction that empties a log asks for its first rows again
         * and again: what it went through already is not read a second time.
         */
        const readLog = (log: string, options: ListOptions, limit: number | undefined) =>
          Effect.gen(function* () {
            const tx = activeTx;
            const fromStart = readsFromStart(log, options);
            let rows: ReadonlyArray<typeof StorageRowSchema.Type> = [];
            let readThrough = fromStart ? tx?.goneThrough.get(log) : undefined;
            let live = 0;
            while (true) {
              const after = options.reverse === true ? "end" : "startAfter";
              const page = yield* loadLogRange(fullId, log, {
                ...options,
                ...(limit === undefined ? {} : { limit }),
                ...(readThrough === undefined ? {} : { [after]: readThrough }),
              });
              rows = rows.concat(page);
              live += countLive(page, tx, fromStart && live === 0 ? log : null);
              const last = page.at(-1);
              if (
                limit === undefined ||
                last === undefined ||
                page.length < limit ||
                live >= limit
              ) {
                return rows;
              }
              readThrough = last.key;
            }
          });

        const mergeCachedAndStaged = (
          matched: Map<string, string>,
          options: ListOptions,
          staged: ReadonlyMap<string, string | null>,
        ): void => {
          for (const [key, value] of cache) {
            if (
              !isLogKey(key) &&
              !isUnkeptInput(fullId, key) &&
              !isHiddenDeltaKey(key) &&
              isInRange(key, options)
            ) {
              matched.set(key, value);
            }
          }
          for (const [key, value] of staged) {
            if (isHiddenDeltaKey(key)) {
              continue;
            }
            if (value === null) {
              matched.delete(key);
            } else if (isInRange(key, options)) {
              matched.set(key, value);
            }
          }
        };

        const decodeMatchedEntry = (
          key: string,
          matched: ReadonlyMap<string, string>,
        ): Effect.Effect<unknown, Schema.SchemaError> =>
          Effect.gen(function* () {
            if (isDeltaView && key === SNAPSHOT_KEY) {
              return (yield* currentSnap())?.value;
            }
            const raw = matched.get(key);

            return raw === undefined ? undefined : yield* decodeJsonUnknown(raw);
          });

        const list = <T>(options: ListOptions = {}): Effect.Effect<Map<string, T>> =>
          run(
            Effect.gen(function* () {
              yield* ensureLoaded;
              const limit =
                options.limit === undefined ? undefined : Math.max(0, Math.trunc(options.limit));
              const matched = new Map<string, string>();
              const logs = disposed
                ? []
                : logsIn(options).filter((log) => !isUnkeptInput(fullId, log));
              for (const log of logs) {
                for (const row of yield* readLog(log, options, limit)) {
                  matched.set(row.key, row.value);
                }
              }
              mergeCachedAndStaged(matched, options, activeTx?.staged ?? new Map());

              const keys = [...matched.keys()]
                .toSorted(options.reverse === true ? compareKeysDesc : compareKeysAsc)
                .slice(0, limit);

              return yield* callOnce<Map<string, T>>(
                Effect.gen(function* () {
                  const result = new Map<string, unknown>();
                  for (const key of keys) {
                    const decoded = yield* decodeMatchedEntry(key, matched);
                    if (decoded !== undefined) {
                      result.set(key, decoded);
                    }
                  }

                  return result;
                }),
              );
            }),
          );

        const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
          gate.exclusive(
            Effect.suspend(() => {
              const parentTx = activeTx;
              const overlay = new Map<string, string | null>(parentTx?.staged);
              activeTx = { goneThrough: new Map(), snap: parentTx?.snap, staged: overlay };

              return Effect.gen(function* () {
                yield* ensureLoaded;
                const result = yield* effect;
                const nextSnap = activeTx?.snap;

                if (parentTx !== undefined) {
                  parentTx.staged.clear();
                  for (const [key, val] of overlay) {
                    parentTx.staged.set(key, val);
                  }
                  parentTx.snap = nextSnap;
                  return result;
                }

                if (!isInvalidated() && overlay.size > 0) {
                  yield* commitOverlay(overlay, nextSnap);
                }

                return result;
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    activeTx = parentTx;
                  }),
                ),
              );
            }),
          );

        const matchesWorkspace = (workspaceId: string): boolean =>
          domainObjectBelongsToWorkspace(fullId, cache, workspaceId);

        return {
          cachedLength: () => cachedLength,
          isDisposed,
          isInvalidated,
          markDisposed,
          markInvalidated,
          matchesWorkspace,
          pruneCachedKey,
          storage: {
            delete: del,
            get,
            list,
            put,
            transaction,
          },
        };
      };

      const MAX_TRACKED_INVALIDATIONS = 1024;
      const MAX_HYDRATION_RETRIES = 3;
      const classes = new Map<string, ObjectImpl>();
      const instances = new Map<string, RunningObjectInstance>();
      const inFlight = new Map<
        string,
        Deferred.Deferred<RunningObjectInstance, ClusterObjectNotFoundError>
      >();
      let invalidationEpoch = 0;
      let minTrackedEpoch = 0;
      const workspaceInvalidationGen = new Map<string, number>();

      const recordWorkspaceInvalidation = (workspaceId: string): void => {
        invalidationEpoch += 1;
        if (workspaceInvalidationGen.has(workspaceId)) {
          workspaceInvalidationGen.delete(workspaceId);
        } else if (workspaceInvalidationGen.size >= MAX_TRACKED_INVALIDATIONS) {
          const oldest = workspaceInvalidationGen.entries().next().value;
          if (oldest !== undefined) {
            workspaceInvalidationGen.delete(oldest[0]);
            minTrackedEpoch = Math.max(minTrackedEpoch, oldest[1]);
          }
        }
        workspaceInvalidationGen.set(workspaceId, invalidationEpoch);
      };

      const wasInvalidatedSince = (
        sinceEpoch: number,
        matchesWorkspace: (workspaceId: string) => boolean,
      ): boolean => {
        if (invalidationEpoch === sinceEpoch) {
          return false;
        }
        if (sinceEpoch < minTrackedEpoch) {
          return true;
        }
        for (const [wsId, gen] of workspaceInvalidationGen) {
          if (gen > sinceEpoch && matchesWorkspace(wsId)) {
            return true;
          }
        }
        return false;
      };

      // Single startup alarm discovery query across all declared classes (replaces 38 per-class LIKE scans).
      const pendingAlarmsByClass = new Map<string, string[]>();
      // Without this list, nothing would deliver what was pending: better not to start at all.
      const allPendingAlarms = yield* loadAllPendingAlarmsQuery(undefined).pipe(Effect.orDie);
      for (const row of allPendingAlarms) {
        const parsed = parseObjectName(row.object);
        if (parsed === undefined) continue;
        const list = pendingAlarmsByClass.get(parsed.className);
        if (list !== undefined) {
          list.push(parsed.key);
        } else {
          pendingAlarmsByClass.set(parsed.className, [parsed.key]);
        }
      }

      const invalidateWorkspace = (
        workspaceId: string,
        deletedObjects: ReadonlySet<string>,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          recordWorkspaceInvalidation(workspaceId);
          const toDispose: RunningObjectInstance[] = [];
          for (const [fullId, instance] of instances) {
            if (deletedObjects.has(fullId) || instance.matchesWorkspace(workspaceId)) {
              // Mark invalidated synchronously BEFORE awaiting gate.exclusive so any in-flight
              // transaction refuses to flush pre-erasure state back to Postgres WITHOUT clearing
              // cached reads mid-transaction; cache.clear() happens inside dispose() under gate.exclusive.
              instance.markInvalidated();
              instances.delete(fullId);
              toDispose.push(instance);
            }
          }
          if (toDispose.length > 0) {
            yield* Effect.forEach(toDispose, (instance) => instance.dispose(), {
              concurrency: "unbounded",
              discard: true,
            });
          }
        });

      const pruneCachedDomainKeys = (rows: readonly DeletedDomainRow[]): void => {
        for (const row of rows) {
          instances.get(row.object)?.pruneCachedKey(row.key);
        }
      };

      workspaceCacheInvalidators.add(invalidateWorkspace);
      domainKeyPruners.add(pruneCachedDomainKeys);
      yield* Scope.addFinalizer(
        runtimeScope,
        Effect.sync(() => {
          workspaceCacheInvalidators.delete(invalidateWorkspace);
          domainKeyPruners.delete(pruneCachedDomainKeys);
        }),
      );

      /** Gives up the objects used longest ago until `room` more fit, by number and by size. */
      const evictIdle = (room: number): Effect.Effect<void> =>
        Effect.suspend(() => {
          const evicted: RunningObjectInstance[] = [];
          let length = cachedLengthOfAll;
          for (const [candidateKey, candidate] of instances) {
            if (instances.size + room <= MAX_CACHED_INSTANCES && length <= maxCachedLength) {
              break;
            }
            if (!candidate.isActive()) {
              candidate.markInvalidated();
              instances.delete(candidateKey);
              length -= candidate.cachedLength();
              evicted.push(candidate);
            }
          }

          return Effect.forEach(evicted, (item) => item.dispose(), {
            concurrency: "unbounded",
            discard: true,
          });
        });

      const cacheInstance = (
        fullId: string,
        instance: RunningObjectInstance,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          if (instances.has(fullId)) {
            instances.delete(fullId);
            instances.set(fullId, instance);
            return;
          }

          yield* evictIdle(1);
          instances.set(fullId, instance);
        });

      // Background tasks (alarms and waitUntil) are dispatched by a top-level fiber
      // created outside any SQL transaction so they never inherit an ended SqlClient transaction.
      const backgroundQueue = yield* Queue.unbounded<BackgroundTaskItem>();
      yield* Effect.forever(
        Effect.flatMap(Queue.take(backgroundQueue), (item) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkIn(
              item.effect.pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Postgres cluster background task failed", cause),
                ),
              ),
              runtimeScope,
            );
            if (item.onForked !== undefined) {
              yield* item.onForked(fiber);
            }
          }),
        ),
      ).pipe(Effect.forkIn(runtimeScope));

      const startInstance = (
        impl: ObjectImpl,
        fullId: string,
        gate: InputGateShape,
        cachedStorage: CachedStorageHandle,
        storageFailure: StorageFailureRef,
      ): Effect.Effect<RunningObjectInstance> =>
        Effect.gen(function* () {
          const storage = cachedStorage.storage;
          const callbacksRef: AlarmCallbackRef = { fire: Effect.void };
          // The `cb:` rows alone say what is due, and `fire` sets the alarm for what they leave.
          const runDueCallbacks = Effect.suspend(() =>
            cachedStorage.isInvalidated()
              ? Effect.void
              : Effect.andThen(storage.delete("~alarm"), callbacksRef.fire),
          );
          let alarmSeq = 0;
          let activeCalls = 0;
          let pendingAlarmOffers = 0;
          let activeAlarmFiber: Fiber.Fiber<void, never> | undefined;

          const scheduleAlarm = (at: number, persist = true) =>
            Effect.gen(function* () {
              if (cachedStorage.isInvalidated()) {
                return;
              }
              if (persist) {
                yield* storage.put("~alarm", at);
              }
              alarmSeq += 1;
              const currentSeq = alarmSeq;

              if (activeAlarmFiber !== undefined) {
                const previous = activeAlarmFiber;
                activeAlarmFiber = undefined;
                yield* Effect.forkIn(Fiber.interrupt(previous), runtimeScope);
              }

              pendingAlarmOffers += 1;
              let alarmFiring = false;
              let alarmFinished = false;
              yield* Queue.offer(backgroundQueue, {
                effect: Effect.gen(function* () {
                  const now = yield* Clock.currentTimeMillis;
                  const delayMs = Math.max(0, at - now);

                  if (delayMs > 0) {
                    yield* Effect.sleep(Duration.millis(delayMs));
                  }

                  if (currentSeq !== alarmSeq || cachedStorage.isInvalidated()) {
                    return;
                  }

                  yield* Effect.acquireUseRelease(
                    Effect.sync(() => {
                      activeCalls += 1;
                    }),
                    () =>
                      gate.call(
                        Effect.gen(function* () {
                          if (currentSeq !== alarmSeq || cachedStorage.isInvalidated()) {
                            return;
                          }
                          // Once firing starts, detach from activeAlarmFiber so scheduling a new
                          // alarm only replaces a pending sleep and never interrupts in-flight work.
                          alarmFiring = true;
                          if (currentSeq === alarmSeq) {
                            activeAlarmFiber = undefined;
                          }
                          yield* runDueCallbacks;
                        }),
                      ),
                    () =>
                      Effect.sync(() => {
                        activeCalls = Math.max(0, activeCalls - 1);
                      }),
                  );
                }).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      alarmFinished = true;
                      if (currentSeq === alarmSeq) {
                        activeAlarmFiber = undefined;
                      }
                    }),
                  ),
                  Effect.catchCause((cause) =>
                    Effect.logWarning(`Postgres object alarm failed for ${fullId}`, cause),
                  ),
                ),
                onForked: (fiber) =>
                  Effect.gen(function* () {
                    pendingAlarmOffers = Math.max(0, pendingAlarmOffers - 1);
                    if (alarmFiring || alarmFinished) {
                      return;
                    }
                    if (currentSeq === alarmSeq && !cachedStorage.isInvalidated()) {
                      activeAlarmFiber = fiber;
                    } else {
                      yield* Effect.forkIn(Fiber.interrupt(fiber), runtimeScope);
                    }
                  }),
              }).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    pendingAlarmOffers = Math.max(0, pendingAlarmOffers - 1);
                  }),
                ),
              );
            });

          const callbacks = storageCallbacks(storage, {
            get: storage.get<number>("~alarm").pipe(Effect.map((at) => at ?? null)),
            set: (at) => scheduleAlarm(at),
          });
          callbacksRef.fire = callbacks.fire;

          // A storage operation that failed may have left work without its alarm, and an alarm that
          // failed is not delivered again. So the object looks at its callbacks once more, until it
          // gets through them with no failure.
          let storageFailures = 0;
          let recovering = false;
          const recover = Effect.suspend(() => {
            const failuresBefore = storageFailures;

            return gate
              .call(runDueCallbacks)
              .pipe(
                Effect.andThen(
                  Effect.suspend(() =>
                    storageFailures === failuresBefore
                      ? Effect.void
                      : Effect.die(new Error("The storage failed again during the recovery")),
                  ),
                ),
              );
          }).pipe(
            Effect.tapCause((cause) =>
              Effect.logWarning(`Postgres object ${fullId} is not recovered yet`, cause),
            ),
            Effect.sandbox,
            Effect.retry(RECOVERY_SCHEDULE),
            Effect.orDie,
            Effect.delay("1 second"),
            Effect.ensuring(
              Effect.sync(() => {
                recovering = false;
                activeCalls = Math.max(0, activeCalls - 1);
              }),
            ),
          );
          storageFailure.notify = Effect.suspend(() => {
            storageFailures += 1;
            if (recovering || cachedStorage.isInvalidated()) {
              return Effect.void;
            }
            recovering = true;
            activeCalls += 1;

            return Effect.asVoid(Queue.offer(backgroundQueue, { effect: recover }));
          });

          const state: ObjectStateShape = {
            exclusive: (effect) => gate.exclusive(effect),
            storage,
            waitUntil: (effect) =>
              Effect.suspend(() => {
                activeCalls += 1;
                return Queue.offer(backgroundQueue, {
                  effect: effect.pipe(
                    Effect.ensuring(
                      Effect.sync(() => {
                        activeCalls = Math.max(0, activeCalls - 1);
                      }),
                    ),
                  ),
                }).pipe(
                  Effect.onError(() =>
                    Effect.sync(() => {
                      activeCalls = Math.max(0, activeCalls - 1);
                    }),
                  ),
                  Effect.asVoid,
                );
              }),
          };

          const record = yield* impl.pipe(
            Effect.provideService(ObjectState, state),
            Effect.provideService(RuntimeContext, makeObjectRuntimeContext(fullId)),
            Effect.provide(callbacks.callbacks),
            Effect.provideService(Scope.Scope, runtimeScope),
          );

          const pendingAlarm = yield* storage.get<number>("~alarm");
          const pendingCallbacks = yield* storage.list<{ readonly due?: number } | null>({
            prefix: "cb:",
          });
          let nextWakeAt: number | undefined = pendingAlarm;
          for (const job of pendingCallbacks.values()) {
            const jobDue = job !== null && isFiniteNumber(job.due) ? job.due : 0;
            nextWakeAt = nextWakeAt === undefined ? jobDue : Math.min(nextWakeAt, jobDue);
          }
          if (nextWakeAt !== undefined && !cachedStorage.isInvalidated()) {
            const shouldPersistAlarm = pendingAlarm === undefined || nextWakeAt < pendingAlarm;
            yield* scheduleAlarm(nextWakeAt, shouldPersistAlarm);
          }

          const running: RunningObjectInstance = {
            cachedLength: cachedStorage.cachedLength,
            call: (method, args) =>
              Effect.acquireUseRelease(
                Effect.sync(() => {
                  activeCalls += 1;
                }),
                () =>
                  gate.call(
                    Effect.suspend(() => {
                      const fn = record[method];

                      if (!isCallableMethod(fn)) {
                        return Effect.die(new Error(`${fullId} has no method "${method}"`));
                      }

                      return fn(...args);
                    }),
                  ),
                () =>
                  Effect.sync(() => {
                    activeCalls = Math.max(0, activeCalls - 1);
                  }),
              ),
            dispose: () =>
              Effect.gen(function* () {
                cachedStorage.markInvalidated();
                alarmSeq += 1;
                if (activeAlarmFiber !== undefined) {
                  const previous = activeAlarmFiber;
                  activeAlarmFiber = undefined;
                  yield* Effect.forkIn(Fiber.interrupt(previous), runtimeScope);
                }
                yield* gate.exclusive(
                  Effect.sync(() => {
                    cachedStorage.markDisposed();
                  }),
                );
              }),
            isActive: () =>
              activeCalls > 0 || activeAlarmFiber !== undefined || pendingAlarmOffers > 0,
            isDisposed: cachedStorage.isDisposed,
            isInvalidated: cachedStorage.isInvalidated,
            markDisposed: cachedStorage.markDisposed,
            markInvalidated: cachedStorage.markInvalidated,
            matchesWorkspace: cachedStorage.matchesWorkspace,
            pruneCachedKey: cachedStorage.pruneCachedKey,
            release: () => {
              activeCalls = Math.max(0, activeCalls - 1);
            },
            retain: () => {
              activeCalls += 1;
            },
          };

          return running;
        });

      const hydrateInstance = (
        impl: ObjectImpl,
        fullId: string,
      ): Effect.Effect<{
        readonly cachedStorage: CachedStorageHandle;
        readonly running: RunningObjectInstance;
      }> =>
        Effect.gen(function* () {
          const gate = yield* makeInputGate;
          const failure: StorageFailureRef = { notify: Effect.void };
          const cachedStorage = makeCachedObjectStorage(fullId, gate, failure);
          const running = yield* startInstance(impl, fullId, gate, cachedStorage, failure).pipe(
            // Nobody gets this instance, so none of its timers may work beside the next one.
            Effect.onError(() => Effect.sync(cachedStorage.markDisposed)),
          );

          return { cachedStorage, running };
        });

      const createInstanceInner = (
        classKey: string,
        fullId: string,
      ): Effect.Effect<RunningObjectInstance, ClusterObjectNotFoundError> =>
        Effect.gen(function* () {
          const impl = classes.get(classKey);

          if (impl === undefined) {
            return yield* new ClusterObjectNotFoundError({ classKey });
          }

          for (let attempt = 0; attempt < MAX_HYDRATION_RETRIES; attempt += 1) {
            const startEpoch = invalidationEpoch;
            const { cachedStorage, running } = yield* hydrateInstance(impl, fullId);

            if (!wasInvalidatedSince(startEpoch, cachedStorage.matchesWorkspace)) {
              // Hold an activeCalls reservation across cacheInstance's eviction yield so LRU
              // cannot evict this handle before the caller runs; re-check invalidation afterward
              // in case GDPR invalidation fired during the yield.
              running.retain();
              yield* cacheInstance(fullId, running).pipe(
                Effect.onInterrupt(() => Effect.sync(() => running.release())),
              );
              if (!running.isInvalidated()) {
                return running;
              }
              running.release();
            }

            // Workspace was GDPR-invalidated while this instance was hydrating or caching: dispose
            // stale state and re-hydrate cleanly rather than caching/returning pre-erasure rows.
            yield* running.dispose();
          }

          // Final fallback after repeated concurrent invalidations: return fresh uncached instance.
          const { running } = yield* hydrateInstance(impl, fullId);
          running.retain();

          return running;
        });

      // Returns an instance with a reserved `activeCalls` ref owned by the caller;
      // callers MUST pair every successful acquisition with `instance.release()`.
      const acquireInstance = (
        classKey: string,
        key: string,
      ): Effect.Effect<RunningObjectInstance, ClusterObjectNotFoundError> =>
        Effect.gen(function* () {
          const fullId = `${classKey}/${key}`;

          while (true) {
            const existing = instances.get(fullId);

            if (existing !== undefined) {
              if (!existing.isInvalidated()) {
                // Reserve activeCalls and refresh LRU recency synchronously before returning.
                existing.retain();
                instances.delete(fullId);
                instances.set(fullId, existing);

                return existing;
              }
              instances.delete(fullId);
            }

            // Deduplicate concurrent instantiations per fullId so two requests never spin up
            // competing InputGate instances for the same aggregate/view.
            const pending = inFlight.get(fullId);
            if (pending !== undefined) {
              const awaited = yield* Deferred.await(pending);
              if (!awaited.isInvalidated()) {
                awaited.retain();

                return awaited;
              }
              continue;
            }

            const deferred = yield* Deferred.make<
              RunningObjectInstance,
              ClusterObjectNotFoundError
            >();
            inFlight.set(fullId, deferred);

            return yield* createInstanceInner(classKey, fullId).pipe(
              Effect.onExit((exit) => {
                inFlight.delete(fullId);
                return Deferred.done(deferred, exit);
              }),
            );
          }
        });

      /** Loads objects so that they set their alarms. Those that can't be loaded are tried again. */
      const rearm = (classKey: string, keys: readonly string[]): Effect.Effect<void> => {
        let left = keys;
        const loadLeft = Effect.gen(function* () {
          const failed: string[] = [];
          yield* Effect.forEach(
            left,
            (key) =>
              Effect.acquireUseRelease(
                acquireInstance(classKey, key),
                () => Effect.void,
                (instance) => Effect.sync(() => instance.release()),
              ).pipe(
                Effect.exit,
                Effect.tap((exit) => {
                  if (Exit.isSuccess(exit)) {
                    return Effect.void;
                  }
                  failed.push(key);

                  return Effect.logWarning(`Postgres object ${classKey}/${key} is not loaded yet`);
                }),
              ),
            { concurrency: 8, discard: true },
          );
          left = failed;

          return failed.length;
        });

        return loadLeft.pipe(
          Effect.repeat({ schedule: RECOVERY_SCHEDULE, until: (failed) => failed === 0 }),
          Effect.asVoid,
        );
      };

      const makeNamespaceFor = (classKey: string): Namespace => ({
        getByName: (key: string): Stub =>
          new Proxy<Stub>(
            {},
            {
              get: (_target, prop) => {
                if (!isPropertyKeyString(prop)) {
                  return undefined;
                }

                return (...args: readonly unknown[]) =>
                  Effect.acquireUseRelease(
                    acquireInstance(classKey, key),
                    (instance) => instance.call(prop, args),
                    (instance) =>
                      Effect.sync(() => instance.release()).pipe(Effect.andThen(evictIdle(0))),
                  );
              },
            },
          ),
      });

      const host: DomainDurableObjects.Host = {
        claimKey: DomainDurableObjects.runtimeClaim("Peal.PostgresCluster"),
        declare: ({ modelName }, cls, impl) =>
          Effect.gen(function* () {
            const classKey = DomainDurableObjects.className(modelName, cls);
            classes.set(classKey, impl);

            // Re-arm only the exact alarms discovered during startup for this class.
            const pendingKeys = pendingAlarmsByClass.get(classKey);
            if (pendingKeys !== undefined && pendingKeys.length > 0) {
              pendingAlarmsByClass.delete(classKey);
              yield* Queue.offer(backgroundQueue, { effect: rearm(classKey, pendingKeys) });
            }

            return makeNamespaceFor(classKey);
          }),
        lookup: ({ modelName }, cls) =>
          makeNamespaceFor(DomainDurableObjects.className(modelName, cls)),
      };

      return DomainDurableObjects.makePlatform(host, { retention: false }).pipe(
        Layer.provideMerge(SecureRandom.layerWebCrypto),
      );
    }),
  ),
  Layer.effect(
    WorkflowEngine.WorkflowEngine,
    Effect.map(WorkflowEngine.WorkflowEngine, DomainCluster.sagaEngine),
  ).pipe(
    Layer.provide(ClusterWorkflowEngine.layer),
    Layer.provide(
      SingleRunner.layer({
        runnerStorage: "memory",
        shardingConfig: {
          // `Peal` currently defines zero domain sagas, so `cluster_messages` stays empty.
          // Lower this interval if a saga is added: `DeliverAt` / `DurableClock.sleep`
          // and shard-acquisition retries depend on it (enforced by `cluster-poll-interval.test.ts`).
          entityMessagePollInterval: "1 hour",
          shardsPerGroup: 1,
        },
      }).pipe(Layer.provide(Digest.layerWebCrypto), Layer.orDie),
    ),
  ),
);

/**
 * Opens a shared PostgreSQL 18 `SqlClient` pool for both `OperationalStorePostgres`
 * and `makePostgresDomainPlatformLayer`.
 *
 * Work that waits too long for a connection fails. Otherwise work that keeps one while it waits
 * for another could stop the whole server for good once all of them are taken.
 *
 * `minConnections` defaults to `0` so tests (including those under `TestClock`) do not open
 * connections eagerly; the production server passes a warm minimum so the pool does not drain
 * to zero after 60s idle.
 */
export const makePostgresSqlLayer = (
  databaseUrl: Redacted.Redacted<string>,
  maxConnections = 24,
  minConnections = 0,
) =>
  PgClient.layer({
    acquireTimeout: "15 seconds",
    maxConnections,
    maxMessageSize: MAX_DATABASE_MESSAGE_BYTES,
    minConnections: Math.max(0, Math.min(minConnections, maxConnections)),
    url: databaseUrl,
  });
