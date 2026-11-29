import { ActivityIndex, ActivityRow, cursorOf } from "peal-activity/Log/ActivityIndex";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";

// One table, created when a process starts: today's `activity.events`, in the
// cluster's database next to `alchemy_domain_objects`.
const schema = [
  `CREATE TABLE IF NOT EXISTS activity_events (
     id text PRIMARY KEY,
     workspace_id text NOT NULL,
     day text NOT NULL,
     occurred_at_ms bigint NOT NULL,
     operation text NOT NULL,
     status integer,
     error_code text,
     actor jsonb NOT NULL,
     via text NOT NULL,
     application jsonb,
     impersonated boolean NOT NULL,
     object_ids jsonb NOT NULL,
     request_id text)`,
  `CREATE INDEX IF NOT EXISTS activity_events_newest ON activity_events (workspace_id, occurred_at_ms DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS activity_events_day ON activity_events (day)`,
];

const Row = Schema.Struct({
  id: Schema.String,
  workspace_id: Schema.String,
  day: Schema.String,
  occurred_at_ms: Schema.Number,
  operation: Schema.String,
  status: Schema.NullOr(Schema.Number),
  error_code: Schema.NullOr(Schema.String),
  actor: Schema.Unknown,
  via: Schema.String,
  application: Schema.Unknown,
  impersonated: Schema.Boolean,
  object_ids: Schema.Unknown,
  request_id: Schema.NullOr(Schema.String),
});

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeActivityRow = Schema.decodeUnknownEffect(ActivityRow);

/** The ActivityIndex on Postgres (`Pg.ts` gives it its client). Every failure is a defect: the projection retries its batch. */
export const PgActivityIndex = Layer.effect(
  ActivityIndex,
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    // Several processes start at once: a lost race on CREATE is retried.
    for (const statement of schema) {
      yield* sql.unsafe(statement).pipe(Effect.retry({ times: 3 }), Effect.orDie);
    }
    return {
      insert: (rows) =>
        Effect.forEach(rows, (row) =>
          sql`INSERT INTO activity_events ${sql.insert({
                id: row.id,
                workspace_id: row.workspaceId,
                day: row.day,
                occurred_at_ms: DateTime.toEpochMillis(row.occurredAt),
                operation: row.operation,
                status: row.status,
                error_code: row.errorCode,
                actor: JSON.stringify(row.actor),
                via: row.via,
                application: row.application === null ? null : JSON.stringify(row.application),
                impersonated: row.impersonated,
                object_ids: JSON.stringify(row.objectIds),
                request_id: row.requestId,
          })} ON CONFLICT (id) DO NOTHING`.pipe(Effect.asVoid, Effect.orDie),
        ).pipe(Effect.asVoid),
      removeDay: (day) => sql`DELETE FROM activity_events WHERE day = ${day}`.pipe(Effect.asVoid, Effect.orDie),
      page: (workspaceId, filter, page) =>
        Effect.gen(function* () {
          const where = [
            sql`workspace_id = ${workspaceId}`,
            ...Option.match(filter.operation, { onNone: () => [], onSome: (op) => [sql`operation = ${op}`] }),
            ...Option.match(filter.actorId, {
              onNone: () => [],
              onSome: (id) => [sql`(actor->>'userId' = ${id} OR actor->>'apiKeyId' = ${id})`],
            }),
            ...Option.match(page.after, {
              onNone: () => [],
              onSome: (end) => [sql`(occurred_at_ms, id) < (${end.occurredAt}, ${end.id})`],
            }),
          ];
          const rows = yield* sql`
            SELECT id, workspace_id, day, occurred_at_ms::float8 AS occurred_at_ms, operation, status, error_code,
                   actor, via, application, impersonated, object_ids, request_id
            FROM activity_events
            WHERE ${sql.and(where)}
            ORDER BY occurred_at_ms DESC, id DESC
            LIMIT ${page.take + 1}`.pipe(Effect.flatMap(decodeRows), Effect.orDie);
          // jsonb columns come back parsed or as text, by driver: read either.
          const json = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : value);
          const entries = yield* Effect.forEach(rows.slice(0, page.take), (row) =>
            decodeActivityRow({
              id: row.id,
              workspaceId: row.workspace_id,
              day: row.day,
              occurredAt: DateTime.makeUnsafe(row.occurred_at_ms),
              operation: row.operation,
              status: row.status,
              errorCode: row.error_code,
              actor: json(row.actor),
              via: row.via,
              application: json(row.application),
              impersonated: row.impersonated,
              objectIds: json(row.object_ids),
              requestId: row.request_id,
            }).pipe(Effect.orDie),
          );
          const last = entries.at(-1);
          return { entries, cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null };
        }),
    };
  }),
);
