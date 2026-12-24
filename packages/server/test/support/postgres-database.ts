import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import { makePostgresSqlLayer } from "../../src/runtime/PostgresClusterRuntime.ts";

/** Empty unless the live PostgreSQL tests are meant to run. */
export const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim() ?? "";

const runSql = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    yield* sql.unsafe(statement);
  }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 1)), Effect.orDie);

const newDatabase = (options: string) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const name = `t_own_${crypto.randomUUID().slice(0, 8)}`;
      yield* runSql(`CREATE DATABASE ${name} ${options}`);
      const url = new URL(postgresUrl);
      url.pathname = `/${name}`;

      return { name, url: url.href };
    }),
    ({ name }) => runSql(`DROP DATABASE ${name} WITH (FORCE)`),
  ).pipe(Effect.map(({ url }) => url));

/** The address of a database that only the calling test uses. It is dropped with the scope. */
export const ownDatabase = newDatabase("");

/** The same, with what `databaseUrl` holds now. Nothing may be connected to that database. */
export const copyDatabase = (databaseUrl: string) =>
  newDatabase(`TEMPLATE ${new URL(databaseUrl).pathname.slice(1)}`);
