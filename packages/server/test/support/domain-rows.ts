import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { makePostgresSqlLayer } from "../../src/runtime/PostgresClusterRuntime.ts";
import { postgresUrl } from "./postgres-database.ts";

const connectTo = (databaseUrl: string) =>
  makePostgresSqlLayer(Redacted.make(databaseUrl), 1).pipe(Layer.orDie);

/** The texts a statement selects, from a database that no server needs to run on. */
export const selectTexts = (databaseUrl: string, statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: Schema.Struct({ text: Schema.String }),
      execute: () => sql`${sql.literal(statement)}`,
    })(undefined);

    return rows.map(({ text }) => text);
  }).pipe(Effect.provide(connectTo(databaseUrl)), Effect.orDie);

/** Events on their way to a policy or view, and callbacks that are due. An idle server has none. */
export const countPending = (databaseUrl: string) =>
  selectTexts(
    databaseUrl,
    `SELECT count(*)::text AS text FROM alchemy_domain_objects
     WHERE key ~ '^(cb|inbox|outbox):'`,
  ).pipe(Effect.map(([count]) => Number(count)));

/** Reads until `isDone`, for ten seconds at most, and returns what was read last. */
export const readUntil = <A, E, R>(read: Effect.Effect<A, E, R>, isDone: (value: A) => boolean) =>
  Effect.gen(function* () {
    let value = yield* read;
    for (let attempt = 0; !isDone(value) && attempt < 100; attempt += 1) {
      yield* Effect.sleep("100 millis");
      value = yield* read;
    }

    return value;
  });

const transactionsOf = (databaseUrl: string) =>
  selectTexts(
    postgresUrl,
    `SELECT xact_commit::text AS text FROM pg_stat_database
     WHERE datname = '${new URL(databaseUrl).pathname.slice(1)}'`,
  ).pipe(Effect.map(([count]) => Number(count)));

/** How many transactions the server makes in two seconds. PostgreSQL counts them every second. */
export const transactionsInTwoSeconds = (databaseUrl: string) =>
  Effect.gen(function* () {
    const before = yield* transactionsOf(databaseUrl);
    yield* Effect.sleep("2 seconds");

    return (yield* transactionsOf(databaseUrl)) - before;
  });

/**
 * Leaves a database that no server runs on as a version of `model` without `view` left it, or
 * without any view: nothing built, and no event delivered to it.
 */
export const forgetViews = (
  databaseUrl: string,
  { model, view }: { readonly model: string; readonly view?: string | undefined },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const objects = `^${model}\\.${view ?? "\\w+"}View(V\\d+)?(Run)?/`;
    yield* sql`DELETE FROM alchemy_domain_objects WHERE object ~ ${objects}`;
    yield* sql`DELETE FROM alchemy_domain_objects WHERE key ~ '^bf:(from|kick):'`;
    yield* sql`
      UPDATE alchemy_domain_objects
      SET value = ${view === undefined ? sql`'{}'` : sql`(value::jsonb - ${`view:${view}`}::text)::text`}
      WHERE key = 'routed'
    `;
  }).pipe(Effect.provide(connectTo(databaseUrl)), Effect.orDie);

/** Stores rows of one domain object, as a server that ran before left them. */
export const storeRows = (
  databaseUrl: string,
  {
    object,
    rows,
  }: { readonly object: string; readonly rows: Readonly<Record<string, Schema.Json>> },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    for (const [key, value] of Object.entries(rows)) {
      yield* sql`
        INSERT INTO alchemy_domain_objects (object, key, value)
        VALUES (${object}, ${key}, ${JSON.stringify(value)})
      `;
    }
  }).pipe(Effect.provide(connectTo(databaseUrl)), Effect.orDie);
