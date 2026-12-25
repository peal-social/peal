import { callOnce } from "alchemy/Workers/ObjectHost";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import { sha256Hex } from "../db/OperationalStoreTypes.ts";
import {
  isSnapshotDeltaKey,
  readSnapshotSeq,
  replayVerifiedDeltas,
  SNAPSHOT_DELTA_PREFIX,
  SNAPSHOT_KEY,
} from "./ViewSnapshotDelta.ts";

const JsonUnknownSchema = Schema.fromJsonString(Schema.Unknown);
const encodeJsonUnknown = Schema.encodeEffect(JsonUnknownSchema);
const decodeJsonUnknown = Schema.decodeEffect(JsonUnknownSchema);

const ObjectNameRowSchema = Schema.Struct({ object: Schema.String });
const SnapshotRowSchema = Schema.Struct({ key: Schema.String, value: Schema.String });

export interface CompactViewSnapshotsSummary {
  readonly compactedObjects: number;
  readonly deletedDeltas: number;
  readonly staleDeltasDropped: number;
}

const decodeOptionalJson = (raw: string): Effect.Effect<Schema.Json | undefined> =>
  callOnce<Schema.Json>(decodeJsonUnknown(raw)).pipe(Effect.orElseSucceed(() => undefined));

const compactSingleViewObject = (
  sql: SqlClient,
  object: string,
): Effect.Effect<
  { readonly compacted: boolean; readonly deletedDeltas: number; readonly staleDeltas: number },
  SqlError.SqlError | Schema.SchemaError
> =>
  sql.withTransaction(
    Effect.gen(function* () {
      const rows = yield* SqlSchema.findAll({
        Request: Schema.Void,
        Result: SnapshotRowSchema,
        execute: () => sql`
          SELECT key, value FROM alchemy_domain_objects
          WHERE object = ${object}
            AND (key = ${SNAPSHOT_KEY} OR starts_with(key, ${SNAPSHOT_DELTA_PREFIX}))
          ORDER BY key
          FOR UPDATE
        `,
      })(undefined);

      const deltaRows = rows.filter((row) => isSnapshotDeltaKey(row.key));
      if (deltaRows.length === 0) {
        return { compacted: false, deletedDeltas: 0, staleDeltas: 0 };
      }

      const baseRow = rows.find((row) => row.key === SNAPSHOT_KEY);
      const deltaKeys = deltaRows.map((row) => row.key);
      if (baseRow === undefined) {
        yield* sql`
          DELETE FROM alchemy_domain_objects
          WHERE object = ${object} AND ${sql.in("key", deltaKeys)}
        `;

        return { compacted: false, deletedDeltas: deltaKeys.length, staleDeltas: deltaKeys.length };
      }

      const baseValue = yield* callOnce<Schema.Json>(decodeJsonUnknown(baseRow.value));
      const baseHash = yield* sha256Hex(baseRow.value);
      const baseSeq = readSnapshotSeq(baseValue);
      const parsedDeltas = yield* Effect.forEach(
        deltaRows,
        (row) =>
          Effect.map(decodeOptionalJson(row.value), (parsed) => ({
            key: row.key,
            length: row.value.length,
            parsed,
          })),
        { concurrency: 1 },
      );
      const replayed = replayVerifiedDeltas(baseValue, { baseHash, baseSeq }, parsedDeltas);

      if (replayed.appliedDeltaKeys.length > 0) {
        const compactedValue = yield* encodeJsonUnknown(replayed.value);
        const at = yield* Clock.currentTimeMillis;
        yield* sql`
          INSERT INTO alchemy_domain_objects (object, key, value, at)
          VALUES (${object}, ${SNAPSHOT_KEY}, ${compactedValue}, ${at})
          ON CONFLICT (object, key) DO UPDATE SET value = excluded.value, at = excluded.at
        `;
      }

      yield* sql`
        DELETE FROM alchemy_domain_objects
        WHERE object = ${object} AND ${sql.in("key", deltaKeys)}
      `;

      return {
        compacted: replayed.appliedDeltaKeys.length > 0,
        deletedDeltas: deltaKeys.length,
        staleDeltas: replayed.staleDeltaKeys.length,
      };
    }),
  );

/**
 * Atomically folds all `snapshot+*` delta rows into each view's `snapshot` row inside
 * PostgreSQL transactions (`FOR UPDATE` row locks). Run before downgrading to a Peal build
 * that does not read `snapshot+*` rows.
 */
export const compactAllViewSnapshots = (
  sql: SqlClient,
): Effect.Effect<CompactViewSnapshotsSummary, SqlError.SqlError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const objects = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: ObjectNameRowSchema,
      execute: () => sql`
        SELECT DISTINCT object FROM alchemy_domain_objects
        WHERE starts_with(key, ${SNAPSHOT_DELTA_PREFIX})
        ORDER BY object
      `,
    })(undefined);

    let compactedObjects = 0;
    let deletedDeltas = 0;
    let staleDeltasDropped = 0;

    for (const { object } of objects) {
      const result = yield* compactSingleViewObject(sql, object);
      if (result.compacted) {
        compactedObjects += 1;
      }
      deletedDeltas += result.deletedDeltas;
      staleDeltasDropped += result.staleDeltas;
    }

    return { compactedObjects, deletedDeltas, staleDeltasDropped };
  });
