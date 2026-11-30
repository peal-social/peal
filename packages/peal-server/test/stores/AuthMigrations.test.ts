import * as SQL from "@alchemy.run/sql/Postgres";
import { Postgres } from "@alchemy.run/better-auth/Postgres";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { authSchema, migrateAuth } from "../../src/Auth/AuthDatabase.ts";
import { databaseMissing, databaseUrl, unique } from "./support.ts";

/** The run's server with another database name in its URL. */
const urlOf = (database: string) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  return Redacted.make(url.toString());
};

const pool = { options: `-c search_path=${authSchema}` };

describe.skipIf(databaseUrl === "")(`Better Auth's migrations${databaseUrl === "" ? ` (${databaseMissing})` : ""}`, () => {
  it.effect("three processes starting at once make Better Auth's tables once, in the auth schema; a later start changes nothing", () =>
    Effect.gen(function* () {
      const database = `peal_auth_migrations_${unique()}`;
      const admin = yield* SQL.Postgres({ url: Effect.succeed(Redacted.make(databaseUrl)) });
      yield* admin.unsafe(`CREATE DATABASE "${database}"`);
      const url = urlOf(database);
      // Each call opens pools of its own, as each process would.
      yield* Effect.all(
        [1, 2, 3].map(() => migrateAuth(url, Postgres(url, { pool }))),
        { concurrency: "unbounded" },
      );
      const fresh = yield* SQL.Postgres({ url: Effect.succeed(url) });
      const tablesOf = fresh<{ readonly name: string }>`
        SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
        WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`;
      const tables = (yield* tablesOf).map((row) => row.name);
      assert.deepStrictEqual(tables, ["auth.account", "auth.session", "auth.twoFactor", "auth.user", "auth.verification"]);
      yield* migrateAuth(url, Postgres(url, { pool }));
      assert.deepStrictEqual((yield* tablesOf).map((row) => row.name), tables);
    }).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          const admin = yield* SQL.Postgres({ url: Effect.succeed(Redacted.make(databaseUrl)) });
          const rows = yield* admin<{ readonly datname: string }>`SELECT datname FROM pg_database WHERE datname LIKE 'peal_auth_migrations_%'`;
          for (const row of rows) yield* admin.unsafe(`DROP DATABASE "${row.datname}" WITH (FORCE)`);
        }).pipe(Effect.scoped, Effect.orDie),
      ),
      Effect.scoped,
    ),
  );
});
