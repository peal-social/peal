import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { afterAll, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import {
  makePostgresSqlLayer,
  PostgresDomainPlatformLayer,
  selectRowsAroundLogs,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const LOGS = ["entry", "event", "in"] as const;
const OBJECT = "Peal.WorkspacePostsView/ws_load";
const Row = Schema.Struct({ key: Schema.String, value: Schema.String });

interface ExplainNode {
  readonly "Actual Rows"?: number;
  readonly "Index Name"?: string;
  readonly "Node Type": string;
  readonly Plans?: readonly ExplainNode[];
  readonly "Rows Removed by Filter"?: number;
}

const ExplainNodeSchema: Schema.Codec<ExplainNode> = Schema.Struct({
  "Actual Rows": Schema.optionalKey(Schema.Finite),
  "Index Name": Schema.optionalKey(Schema.String),
  "Node Type": Schema.String,
  Plans: Schema.optionalKey(Schema.Array(Schema.suspend(() => ExplainNodeSchema))),
  "Rows Removed by Filter": Schema.optionalKey(Schema.Finite),
});

const ExplainRowSchema = Schema.Struct({
  "QUERY PLAN": Schema.Array(Schema.Struct({ Plan: ExplainNodeSchema })),
});

const PostListSchema = Schema.Struct({
  posts: Schema.Record(
    Schema.String,
    Schema.Struct({
      scheduledAt: Schema.NullOr(Schema.String),
      status: Schema.String,
    }),
  ),
});

/**
 * A database whose tables and indexes the server made. Its one connection runs each statement as the
 * driver prepares it, with the plan PostgreSQL falls back to for any values.
 */
const database = Layer.unwrap(
  Effect.map(ownDatabase, (databaseUrl) =>
    Layer.effectDiscard(
      Effect.flatMap(SqlClient, (sql) => sql`SET plan_cache_mode = force_generic_plan`),
    ).pipe(
      Layer.provideMerge(PostgresDomainPlatformLayer),
      Layer.provideMerge(makePostgresWriterLayer(Redacted.make(databaseUrl), 1)),
    ),
  ),
);

const load = (object: string) =>
  Effect.flatMap(SqlClient, (sql) =>
    SqlSchema.findAll({
      Request: Schema.String,
      Result: Row,
      execute: (name) => selectRowsAroundLogs(sql, name),
    })(object),
  );

/** The previous `NOT (... OR ...)` query that `selectRowsAroundLogs` replaces. */
const loadPreviousQuery = (object: string) =>
  Effect.flatMap(SqlClient, (sql) =>
    SqlSchema.findAll({
      Request: Schema.String,
      Result: Row,
      execute: (name) => sql`
        SELECT key, value FROM alchemy_domain_objects
        WHERE object = ${name}
          AND NOT (
            (key >= 'entry:' AND key < 'entry;')
            OR (key >= 'event:' AND key < 'event;')
            OR (key >= 'in:' AND key < 'in;')
          )
        ORDER BY key
      `,
    })(object),
  );

/** The rows of an object, each looked at by itself to tell whether a log has it. */
const rowsInNoLog = (object: string) =>
  Effect.flatMap(SqlClient, (sql) =>
    SqlSchema.findAll({
      Request: Schema.String,
      Result: Row,
      execute: (name) => sql`
        SELECT key, value FROM alchemy_domain_objects
        WHERE object = ${name} AND key !~ '^(entry|event|in):'
        ORDER BY key
      `,
    })(object),
  );

/** What a transaction read from the table so far, in rows, whether it kept them or not. */
const rowsRead = Effect.flatMap(SqlClient, (sql) =>
  SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ rows: Schema.Int }),
    execute: () => sql`
      SELECT (seq_tup_read + idx_tup_fetch)::int AS rows FROM pg_stat_xact_user_tables
      WHERE relname = 'alchemy_domain_objects'
    `,
  })(undefined),
).pipe(Effect.map(({ rows }) => rows));

const collectPlanNodes = (root: ExplainNode): readonly ExplainNode[] => [
  root,
  ...(root.Plans ?? []).flatMap(collectPlanNodes),
];

const explainLoad = (object: string) =>
  Effect.flatMap(SqlClient, (sql) =>
    SqlSchema.findOne({
      Request: Schema.String,
      Result: ExplainRowSchema,
      execute: (name) =>
        sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${selectRowsAroundLogs(sql, name)}`,
    })(object),
  ).pipe(
    Effect.map((row) => {
      const root = row["QUERY PLAN"][0]?.Plan;
      if (root === undefined) {
        return [] as readonly ExplainNode[];
      }

      return collectPlanNodes(root);
    }),
  );

/** Every exact prefix boundary, adjacent byte, case variant, empty string, and Unicode edge. */
const BOUNDARY_KEYS: readonly string[] = [
  "",
  "\u{1}",
  " ",
  "0",
  "Entry:",
  "EVENT:",
  "IN:",
  "a",
  "bf:id",
  "entry",
  "entry9",
  "entry:",
  "entry:0",
  "entry:\u{1}",
  "entry:\u{10ffff}",
  "entry;",
  "entry;0",
  "entryz",
  "ev",
  "event",
  "event9",
  "event:",
  "event:000000000001",
  "event:\u{1}",
  "event:\u{10ffff}",
  "event;",
  "event;0",
  "f",
  "in",
  "in-seq",
  "in9",
  "in:",
  "in:000000000001",
  "in:\u{1}",
  "in:\u{10ffff}",
  "in;",
  "in;0",
  "meta",
  "routed",
  "snapshot",
  "~alarm",
  "é",
  "\u{ffff}",
  "\u{10ffff}",
];

/** Keys at both edges of each log, inside it, and spelled almost like it. */
const keys = gen
  .array(
    gen
      .tuple(
        gen.constantFrom(
          ...LOGS.flatMap((log) => [
            `${log}:`,
            log,
            `${log}9`,
            `${log};`,
            log.slice(0, -1),
            `${log.toUpperCase()}:`,
          ]),
          "",
          "meta",
          "~alarm",
        ),
        gen.array(
          gen.constantFrom(
            "0",
            "9",
            ":",
            ";",
            "\u{1}",
            " ",
            "Z",
            "z",
            "é",
            "\u{ffff}",
            "\u{10ffff}",
          ),
          { maxLength: 3 },
        ),
      )
      .map(([start, rest]) => start + rest.join("")),
    { maxLength: 40, minLength: 1 },
  )
  .map((generated) => [...new Set(generated)]);

const assertIndexedPlanWithZeroFiltered = (nodes: readonly ExplainNode[]) => {
  expect(nodes.length).toBeGreaterThan(0);
  const seqScans = nodes.filter((node) => node["Node Type"] === "Seq Scan");
  expect(seqScans).toEqual([]);

  const indexScans = nodes.filter(
    (node) =>
      node["Node Type"] === "Index Scan" ||
      node["Node Type"] === "Index Only Scan" ||
      node["Node Type"] === "Bitmap Index Scan",
  );
  expect(indexScans.length).toBe(4);
  for (const scan of indexScans) {
    expect(scan["Index Name"]).toBe("alchemy_domain_objects_pkey");
  }

  const totalFiltered = nodes.reduce((sum, node) => sum + (node["Rows Removed by Filter"] ?? 0), 0);
  expect(totalFiltered).toBe(0);
};

const insertRows = (
  sql: SqlClient,
  rows: readonly { readonly key: string; readonly object: string; readonly value: string }[],
) => {
  const [first, ...rest] = rows;
  if (first === undefined) {
    return Effect.void;
  }

  return sql`INSERT INTO alchemy_domain_objects ${sql.insert([first, ...rest])}`.pipe(
    Effect.asVoid,
  );
};

describe.skipIf(postgresUrl.length === 0)("loading a domain object from PostgreSQL", () => {
  const runtime = ManagedRuntime.make(database);
  afterAll(() => runtime.dispose());

  it("matches the previous NOT (... OR ...) query across all boundary and special keys", () =>
    runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        yield* sql`DELETE FROM alchemy_domain_objects`;
        for (const object of [OBJECT, `${OBJECT}_2`]) {
          yield* insertRows(
            sql,
            BOUNDARY_KEYS.map((key, index) => ({ key, object, value: `${object}:${index}` })),
          );
        }

        const actual = yield* load(OBJECT);
        const previous = yield* loadPreviousQuery(OBJECT);
        const regex = yield* rowsInNoLog(OBJECT);

        expect(actual).toEqual([...previous]);
        expect(actual).toEqual([...regex]);
        expect(actual.some(({ key }) => /^(?:entry|event|in):/u.test(key))).toBe(false);
        expect(actual.map(({ key }) => key)).toContain("");
        expect(actual.map(({ key }) => key)).toContain("entry;");
        expect(actual.map(({ key }) => key)).toContain("event;");
        expect(actual.map(({ key }) => key)).toContain("in;");
        expect(actual.map(({ key }) => key)).toContain("\u{10ffff}");
      }),
    ));

  propTest(
    "finds every row of the object that is in no log, and no other",
    { maxRuns: 300, timeout: 60_000 },
    property(keys, (stored) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* sql`DELETE FROM alchemy_domain_objects`;
          for (const object of [OBJECT, `${OBJECT}_2`]) {
            yield* insertRows(
              sql,
              stored.map((key, index) => ({ key, object, value: `${object} ${index}` })),
            );
          }

          const actual = yield* load(OBJECT);
          const previous = yield* loadPreviousQuery(OBJECT);
          expect(actual).toEqual([...previous]);
        }),
      ),
    ),
  );

  it("uses primary-key range scans and reads zero log rows regardless of log length", () =>
    runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        yield* sql`DELETE FROM alchemy_domain_objects`;
        yield* sql`
          INSERT INTO alchemy_domain_objects (object, key, value)
          SELECT ${OBJECT}, log || ':' || lpad(seq::text, 12, '0'), '{}'
          FROM unnest(${LOGS}::text[]) AS log, generate_series(1, 2000) AS seq
        `;
        const kept = ["bf:id", "in-seq", "routed", "snapshot"];
        yield* insertRows(
          sql,
          kept.map((key) => ({ key, object: OBJECT, value: "{}" })),
        );
        yield* sql`ANALYZE alchemy_domain_objects`;

        const checkCurrentTable = Effect.gen(function* () {
          const { loaded, read } = yield* sql.withTransaction(
            Effect.gen(function* () {
              const before = yield* rowsRead;
              const rows = yield* load(OBJECT);

              return { loaded: rows.map(({ key }) => key), read: (yield* rowsRead) - before };
            }),
          );
          expect(loaded).toEqual(kept);
          expect(read).toBe(kept.length);

          const genericPlan = yield* explainLoad(OBJECT);
          assertIndexedPlanWithZeroFiltered(genericPlan);

          yield* sql`SET plan_cache_mode = auto`;
          const autoPlan = yield* explainLoad(OBJECT);
          yield* sql`SET plan_cache_mode = force_generic_plan`;
          assertIndexedPlanWithZeroFiltered(autoPlan);
        });

        // Single-object table: all rows belong to the target object.
        yield* checkCurrentTable;

        // Multi-object table with fragmented `in:` rows across many pages.
        yield* sql`
          INSERT INTO alchemy_domain_objects (object, key, value, at)
          SELECT
            CASE WHEN k = 0 THEN ${OBJECT} ELSE 'Peal.FillAggregate/f' || i END,
            CASE WHEN k = 0 THEN 'in:' || lpad((i + 10000)::text, 12, '0') ELSE 'event:' || k END,
            '{}',
            1
          FROM generate_series(1, 2000) AS i, generate_series(0, 4) AS k
          ORDER BY i, k
        `;
        yield* sql`ANALYZE alchemy_domain_objects`;
        yield* checkCurrentTable;
      }),
    ));

  it.live(
    "preserves workspace posts and continues writing cleanly across cold restarts with large logs",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const start = makeReviewServer({ postgresUrl: databaseUrl });
        const viewObject = `Peal.WorkspacePostsView/${reviewWorkspaceId}`;
        const scheduledFirst = "2027-04-02T10:00:00.000Z";
        const scheduledSecond = "2027-04-03T12:00:00.000Z";

        const readPosts = (server: Effect.Success<typeof start>) =>
          Effect.gen(function* () {
            const response = yield* server.request(
              `/v1/WorkspacePosts/${reviewWorkspaceId}`,
              undefined,
              "owner_token",
            );
            expect(response.status).toBe(200);
            const decoded = yield* decodeJson(Schema.NullOr(PostListSchema), response.text);

            return decoded?.posts ?? {};
          });

        const waitForPosts = (
          server: Effect.Success<typeof start>,
          predicate: (posts: (typeof PostListSchema.Type)["posts"]) => boolean,
        ) =>
          Effect.gen(function* () {
            let posts = yield* readPosts(server);
            for (let attempt = 0; !predicate(posts) && attempt < 200; attempt += 1) {
              yield* Effect.sleep("50 millis");
              posts = yield* readPosts(server);
            }
            expect(predicate(posts)).toBe(true);

            return posts;
          });

        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const createdA = yield* server.createPost("post_cold_a", { text: "Synthetic post A" });
            expect(createdA.status).toBe(200);
            const createdB = yield* server.createPost("post_cold_b", { text: "Synthetic post B" });
            expect(createdB.status).toBe(200);
            const scheduled = yield* server.v1("SchedulePost", {
              input: {
                postId: "post_cold_a",
                revision: 0,
                scheduledAt: scheduledFirst,
                timeZone: "UTC",
                workspaceId: reviewWorkspaceId,
              },
              token: "owner_token",
            });
            expect(scheduled.status).toBe(200);
            yield* waitForPosts(
              server,
              (posts) =>
                posts["post_cold_a"]?.scheduledAt === scheduledFirst &&
                posts["post_cold_b"]?.status === "draft",
            );
          }),
        );

        // Append a long `in:` log to the persisted view while the server is down.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT ${viewObject}, 'in:' || lpad((seq + 1000)::text, 12, '0'), '{}', 1
            FROM generate_series(1, 2000) AS seq
          `;
        }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1)));

        // First cold restart: view must reload intact and accept new mutations.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const reloaded = yield* readPosts(server);
            expect(reloaded["post_cold_a"]?.scheduledAt).toBe(scheduledFirst);
            expect(reloaded["post_cold_b"]?.status).toBe("draft");

            const rescheduled = yield* server.v1("SchedulePost", {
              input: {
                postId: "post_cold_b",
                revision: 0,
                scheduledAt: scheduledSecond,
                timeZone: "UTC",
                workspaceId: reviewWorkspaceId,
              },
              token: "owner_token",
            });
            expect(rescheduled.status).toBe(200);
            yield* waitForPosts(
              server,
              (posts) => posts["post_cold_b"]?.scheduledAt === scheduledSecond,
            );
          }),
        );

        // Second cold restart: mutations written after the first cold reload also persist.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* start;
            const reloaded = yield* readPosts(server);
            expect(reloaded["post_cold_a"]?.scheduledAt).toBe(scheduledFirst);
            expect(reloaded["post_cold_b"]?.scheduledAt).toBe(scheduledSecond);
          }),
        );
      }).pipe(Effect.scoped),
    60_000,
  );
});
