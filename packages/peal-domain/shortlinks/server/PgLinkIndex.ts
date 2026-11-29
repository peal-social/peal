import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { calendarDayOf } from "../src/Clicks/clickRange.ts";
import { cursorOf, LinkIndex, ReportRow } from "../src/Clicks/LinkIndex.ts";

/**
 * Where the index's Postgres is: `LINK_INDEX_URL` in the Api's container,
 * else `CLUSTER_DATABASE_URL`, which every runner of the pool is given. Both
 * name the cluster's own database, so the projection (on the runners) and
 * the query (in the Api's container) share one store.
 */
const url = Config.Redacted("LINK_INDEX_URL").pipe(Config.orElse(() => Config.Redacted("CLUSTER_DATABASE_URL")));

// Two tables, created when a process starts: today's `shortlinks.links` and
// `shortlinks.clicks`, in the cluster's database next to `alchemy_domain_objects`.
const schema = [
  `CREATE TABLE IF NOT EXISTS shortlinks_links (
     code text PRIMARY KEY,
     workspace_id text NOT NULL,
     channel_id text NOT NULL,
     post_id text NOT NULL,
     target_id text NOT NULL,
     part integer NOT NULL,
     destination text NOT NULL,
     issued_at_ms bigint NOT NULL,
     disabled boolean NOT NULL DEFAULT false)`,
  `CREATE INDEX IF NOT EXISTS shortlinks_links_newest ON shortlinks_links (workspace_id, issued_at_ms DESC, code DESC)`,
  `CREATE TABLE IF NOT EXISTS shortlinks_clicks (
     code text NOT NULL,
     day date NOT NULL,
     clicks integer NOT NULL,
     PRIMARY KEY (code, day))`,
];

const Row = Schema.Struct({
  code: Schema.String,
  workspace_id: Schema.String,
  channel_id: Schema.String,
  post_id: Schema.String,
  target_id: Schema.String,
  part: Schema.Number,
  destination: Schema.String,
  issued_at_ms: Schema.Number,
  disabled: Schema.Boolean,
  clicks: Schema.Number,
});

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeReportRow = Schema.decodeUnknownEffect(ReportRow);

/** The LinkIndex on Postgres. Every failure is a defect: the projection retries its batch. */
export const PgLinkIndex = Layer.effect(
  LinkIndex,
  Effect.gen(function* () {
    yield* Effect.logInfo("LinkIndex: connecting to Postgres");
    const sql = yield* SqlClient;
    // Three processes start at once: a lost race on CREATE is retried.
    for (const statement of schema) {
      yield* sql.unsafe(statement).pipe(Effect.retry({ times: 3 }), Effect.orDie);
    }
    yield* Effect.logInfo("LinkIndex: tables ready");
    return {
      putLink: (row) =>
        sql`INSERT INTO shortlinks_links ${sql.insert({
          code: row.code,
          workspace_id: row.workspaceId,
          channel_id: row.channelId,
          post_id: row.postId,
          target_id: row.targetId,
          part: row.part,
          destination: row.destination,
          issued_at_ms: DateTime.toEpochMillis(row.issuedAt),
          disabled: row.disabled,
        })} ON CONFLICT (code) DO NOTHING`.pipe(Effect.asVoid, Effect.orDie),
      setDisabled: (code, disabled) =>
        sql`UPDATE shortlinks_links SET disabled = ${disabled} WHERE code = ${code}`.pipe(
          Effect.asVoid,
          Effect.orDie,
        ),
      putDay: (code, day, clicks) =>
        sql`INSERT INTO shortlinks_clicks ${sql.insert({ code, day, clicks })}
            ON CONFLICT (code, day) DO UPDATE SET clicks = GREATEST(shortlinks_clicks.clicks, excluded.clicks)`.pipe(
          Effect.asVoid,
          Effect.orDie,
        ),
      report: (workspaceId, filter, range, page) =>
        Effect.gen(function* () {
          const from = calendarDayOf(range.from);
          const to = calendarDayOf(range.to);
          const where = [
            sql`l.workspace_id = ${workspaceId}`,
            ...Option.match(filter.channelId, { onNone: () => [], onSome: (id) => [sql`l.channel_id = ${id}`] }),
            ...Option.match(filter.postId, { onNone: () => [], onSome: (id) => [sql`l.post_id = ${id}`] }),
            ...Option.match(page.after, {
              onNone: () => [],
              onSome: (end) => [sql`(l.issued_at_ms, l.code) < (${end.issuedAt}, ${end.code})`],
            }),
          ];
          const rows = yield* sql`
            SELECT l.code, l.workspace_id, l.channel_id, l.post_id, l.target_id, l.part, l.destination,
                   l.issued_at_ms::float8 AS issued_at_ms, l.disabled,
                   COALESCE(SUM(c.clicks) FILTER (WHERE c.day BETWEEN ${from}::date AND ${to}::date), 0)::int AS clicks
            FROM shortlinks_links l LEFT JOIN shortlinks_clicks c ON c.code = l.code
            WHERE ${sql.and(where)}
            GROUP BY l.code
            ORDER BY l.issued_at_ms DESC, l.code DESC
            LIMIT ${page.take + 1}`.pipe(Effect.flatMap(decodeRows), Effect.orDie);
          const entries = yield* Effect.forEach(rows.slice(0, page.take), (row) =>
            decodeReportRow({
              code: row.code,
              workspaceId: row.workspace_id,
              channelId: row.channel_id,
              postId: row.post_id,
              targetId: row.target_id,
              part: row.part,
              destination: row.destination,
              issuedAt: DateTime.makeUnsafe(row.issued_at_ms),
              disabled: row.disabled,
              clicks: row.clicks,
            }).pipe(Effect.orDie),
          );
          const last = entries.at(-1);
          return { entries, cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null };
        }),
    };
  }),
// No database is a defect: the process cannot serve without its index.
).pipe(Layer.provide(PgClient.layerConfig({ url }).pipe(Layer.orDie)));
