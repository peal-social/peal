import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "@effect/vitest";
import { pealRpcExpose, PublicRestGroup } from "@peal/domain";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import type { Answer, Operation } from "./support/double-fire-operations.ts";
import { operationGroups } from "./support/double-fire-operations.ts";
import type { DoubleFireServer, World } from "./support/double-fire-server.ts";
import { startDoubleFireServer } from "./support/double-fire-server.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

/** Tables that count requests or keep the runtime going, and say nothing about what was done. */
const BOOKKEEPING: ReadonlySet<string> = new Set([
  "alchemy_domain_objects",
  "cluster_locks",
  "cluster_messages",
  "cluster_migrations",
  "cluster_replies",
  "cluster_runners",
  "peal_developer_logs",
  "peal_domain_sync_marks",
  "peal_job_turns",
]);

const queryTexts = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ text: Schema.String }),
      execute: () => sql`${sql.literal(statement)}`,
    })(undefined);

    return rows.map(({ text }) => text);
  }).pipe(Effect.orDie);

const listTables = queryTexts(
  `SELECT tablename AS text FROM pg_tables WHERE schemaname = 'public'`,
).pipe(Effect.map((tables) => tables.filter((table) => !BOOKKEEPING.has(table))));

/** Every row the server keeps, and every domain event it recorded, one text each. */
const readRows = (tables: readonly string[]) =>
  queryTexts(
    [
      ...tables.map(
        (table) => `SELECT '${table} ' || to_jsonb(t)::text AS text FROM "${table}" AS t`,
      ),
      `SELECT 'event ' || (value::jsonb -> 'event')::text AS text FROM alchemy_domain_objects
       WHERE object ~ 'Aggregate/' AND key LIKE 'event:%'`,
    ].join(" UNION ALL "),
  );

/** Events still queued for a policy or view. Future-scheduled `cb:` alarms are excluded. */
const countQueuedDeliveries = queryTexts(
  `SELECT count(*)::text AS text FROM alchemy_domain_objects
   WHERE key ~ '^(inbox|outbox):'`,
).pipe(Effect.map(([count]) => Number(count)));

/** Reads in a row that must agree, because a policy can start after a single quiet moment. */
const QUIET_READS = 3;

/** Waits until the work behind the last request, such as policies, has stopped writing. */
const settle = (tables: readonly string[]) =>
  Effect.gen(function* () {
    let before = yield* readRows(tables);
    let quiet = 0;
    for (let attempt = 0; attempt < 60 && quiet < QUIET_READS; attempt += 1) {
      yield* Effect.sleep("100 millis");
      const pending = yield* countQueuedDeliveries;
      const now = yield* readRows(tables);
      quiet =
        pending === 0 && now.toSorted().join("\n") === before.toSorted().join("\n") ? quiet + 1 : 0;
      before = now;
    }

    return before;
  });

/** Takes out what differs between two runs of the same thing: ids, times and secrets. */
const mask = (text: string, { tag }: World): string =>
  text
    .replaceAll(tag, "WORLD")
    .replaceAll(/\d{4}-\d{2}-\d{2}[T ][\d:.]+(?:Z|[+-]\d{2}(?::?\d{2})?)?/gu, "TIME")
    .replaceAll(
      /("(?:[a-z_]*(?:ciphertext|password|verifier|token|prefix)|clientSecret|[a-zA-Z]+(?:Index|Key)|response_json|request_hash|allowance_key)":\s*)"(?:[^"\\]|\\.)*"/gu,
      '$1"MASKED"',
    )
    .replaceAll(/(\\"tokenPrefix\\":|\\"prefix\\":)\\"[^"\\]*\\"/gu, "$1MASKED")
    .replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "HEX")
    .replaceAll(/[0-9a-f]{12,}/gu, "HEX")
    .replaceAll(/\b[A-Za-z0-9]{32}\b/gu, "ID")
    .replaceAll(/(?<=whd_\w+_)[0-9a-f]{8}\b/gu, "HEX")
    .replaceAll(/(?<="(?:delta_seq|latency_ms)": )\d+/gu, "NUMBER")
    .replaceAll(/\d{10,}/gu, "NUMBER")
    .replaceAll(/\b(mail_mem|cs|bps|re|obj|ext)_\d+/gu, "$1_N");

const without = (from: readonly string[], taken: readonly string[]): readonly string[] => {
  const counts = new Map<string, number>();
  for (const item of taken) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }

  return from.filter((item) => {
    const left = counts.get(item) ?? 0;
    counts.set(item, left - 1);

    return left <= 0;
  });
};

interface Outcome {
  readonly answers: readonly Answer[];
  /** What changed in the database and what left the server. */
  readonly effects: readonly string[];
}

interface Bench {
  readonly server: DoubleFireServer;
  readonly tables: readonly string[];
}

const observe = (
  { server, tables }: Bench,
  operation: Operation,
  { tag, times }: { readonly tag: string; readonly times: 1 | 2 },
) =>
  Effect.gen(function* () {
    const world = yield* server.makeWorld(tag);
    const { send } = yield* operation.prepare(server, world);
    const rowsBefore = yield* settle(tables);
    const sentBefore = yield* server.sentOut;

    const answers = yield* server.rendezvous.whileActive(
      Effect.all(
        globalThis.Array.from({ length: times }, () => send),
        { concurrency: "unbounded" },
      ),
    );

    const rowsAfter = yield* settle(tables);
    const sentAfter = yield* server.sentOut;
    const effects = [
      ...without(rowsAfter, rowsBefore).map((row) => `+ ${row}`),
      ...without(rowsBefore, rowsAfter).map((row) => `- ${row}`),
      ...without(sentAfter, sentBefore).map((sent) => `> ${sent}`),
    ].map((effect) => mask(effect, world));

    return { answers, effects } satisfies Outcome;
  });

const isRefusal = ({ status }: Answer): boolean => status >= 400 && status < 500;

/** What a double fire did that a single one does not, empty when nothing. */
const findFaults = (
  { leavesNothing, mayAnswerDifferently }: Operation,
  { once, twice }: { readonly once: Outcome; readonly twice: Outcome },
): readonly string[] => {
  const expected = once.answers[0]?.status ?? 0;
  const [first, second] = twice.answers.filter(({ status }) => status === expected);

  return [
    ...(expected >= 400 ? [`fails when sent once: ${JSON.stringify(once.answers)}`] : []),
    ...(leavesNothing !== true && Array.isReadonlyArrayEmpty(once.effects)
      ? ["does nothing when sent once"]
      : []),
    ...(first === undefined ? [`neither succeeded: ${JSON.stringify(twice.answers)}`] : []),
    ...twice.answers
      .filter((answer) => answer.status !== expected && !isRefusal(answer))
      .map(({ body, status }) => `broke: ${String(status)} ${body}`),
    ...(mayAnswerDifferently !== true &&
    first !== undefined &&
    second !== undefined &&
    first.body !== second.body
      ? [`two answers: ${first.body} | ${second.body}`]
      : []),
    ...without(twice.effects, once.effects).map((effect) => `extra ${effect}`),
    ...without(once.effects, twice.effects).map((effect) => `lost ${effect}`),
  ];
};

describe.skipIf(postgresUrl.length === 0)("a write fired twice at the same moment", () => {
  for (const [group, operations] of Object.entries(operationGroups)) {
    it.live(
      `does what one does: ${group}`,
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const server = yield* startDoubleFireServer(databaseUrl);
          const observerSql = makePostgresSqlLayer(Redacted.make(databaseUrl), 1).pipe(Layer.orDie);
          yield* Effect.gen(function* () {
            const bench = { server, tables: yield* listTables };
            const faults: Record<string, readonly string[]> = {};
            for (const [index, operation] of operations.entries()) {
              const once = yield* observe(bench, operation, {
                tag: `c${String(index)}solo`,
                times: 1,
              });
              const twice = yield* observe(bench, operation, {
                tag: `c${String(index)}pair`,
                times: 2,
              });
              const found = findFaults(operation, { once, twice });
              if (found.length > 0) {
                faults[operation.name] = found;
              }
            }

            expect(faults).toEqual({});
          }).pipe(Effect.provide(observerSql));
        }).pipe(Effect.scoped),
      600_000,
    );
  }
});

// --- No write may be left out -----------------------------------------------------------------

const covered = new Set(
  Object.values(operationGroups).flatMap((operations) =>
    operations.flatMap(({ covers }) => covers),
  ),
);

const sourcesIn = (folder: string): string =>
  readdirSync(new URL(`../src/${folder}`, import.meta.url), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => readFileSync(`${entry.parentPath}/${entry.name}`, "utf-8"))
    .join("\n");

/** Routes that change nothing here: they hand a body on, or only a read answers there. */
const CHANGES_NOTHING: ReadonlySet<string> = new Set(["* /pulse/site/e/*"]);

/** Reads that finish a sign-in, so they write. */
const WRITING_READS = [
  "GET /api/oauth/social/:platform/callback",
  "GET /api/oauth/ads/:network/callback",
];
describe("the writes this proves", () => {
  it("are all the commands a client can send", () => {
    const commands = pealRpcExpose.filter((call) => !call.includes("."));

    expect(commands.filter((command) => !covered.has(command))).toEqual([]);
  });

  it("are all the writes of the public API", () => {
    const writes = Object.values(PublicRestGroup.endpoints)
      .filter(({ method }) => method !== "GET")
      .map(({ method, path }) => `${method} ${path}`);

    expect(writes.length).toBeGreaterThan(20);
    expect(writes.filter((write) => !covered.has(write))).toEqual([]);
  });

  it("are all the other routes that write", () => {
    const routes = [
      ...sourcesIn("http").matchAll(/router\.add\(\s*"(?<method>[A-Z*]+)",\s*"(?<path>[^"]+)"/gu),
    ].map(({ groups }) => `${groups?.["method"] ?? ""} ${groups?.["path"] ?? ""}`);
    const writes = [
      ...routes.filter((route) => !route.startsWith("GET ") && !CHANGES_NOTHING.has(route)),
      ...WRITING_READS,
    ];

    expect(writes.length).toBeGreaterThan(35);
    expect(writes.filter((write) => !covered.has(write))).toEqual([]);
  });

  it("are all the workers", () => {
    const names = /export type PealWorkerName =(?<names>[^;]+);/u.exec(
      sourcesIn("workers"),
    )?.groups;
    const workers = [...(names?.["names"] ?? "").matchAll(/"(?<name>[^"]+)"/gu)].map(
      ({ groups }) => `worker ${groups?.["name"] ?? ""}`,
    );

    expect(workers.length).toBeGreaterThan(10);
    expect(workers.filter((worker) => !covered.has(worker))).toEqual([]);
  });
});
