import * as SQL from "@alchemy.run/sql/Postgres";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlSchema } from "effect/sql";
import { migrate } from "../../src/Migrations.ts";
import { databaseMissing, databaseUrl, unique } from "./support.ts";

/** The run's server with another database name in its URL. */
const urlOf = (database: string) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  return Redacted.make(url.toString());
};

/** Every table Better Auth's options shape, and its secondary storage, in the `auth` schema. */
const authTables = [
  "auth.account",
  "auth.device_code",
  "auth.jwks",
  "auth.oauth_access_token",
  "auth.oauth_client",
  "auth.oauth_client_assertion",
  "auth.oauth_client_resource",
  "auth.oauth_consent",
  "auth.oauth_refresh_token",
  "auth.oauth_resource",
  "auth.session",
  "auth.storage",
  "auth.two_factor",
  "auth.user",
  "auth.verification",
];

const Named = Schema.Struct({ name: Schema.String });
const Database = Schema.Struct({ datname: Schema.String });

describe.skipIf(databaseUrl === "")(
  `Better Auth's tables${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.effect(
      "the server's migration chain makes them, once, in the auth schema, whoever starts first; a later start changes nothing",
      () =>
        Effect.gen(function* () {
          const database = `peal_auth_migrations_${unique()}`;
          const admin = yield* SQL.Postgres({ url: Effect.succeed(Redacted.make(databaseUrl)) });
          yield* admin.unsafe(`CREATE DATABASE "${database}"`);
          const url = Effect.succeed(urlOf(database));
          // Each call opens a pool of its own, as each process would.
          yield* Effect.forEach([1, 2, 3], () => migrate(url), { concurrency: "unbounded" });
          const fresh = yield* SQL.Postgres({ url });
          const tablesOf = SqlSchema.findAll({
            Request: Schema.Void,
            Result: Named,
            execute: () => fresh`
        SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
        WHERE table_schema = 'auth' ORDER BY 1`,
          })(undefined);
          const tables = (yield* tablesOf).map((row) => row.name);
          assert.deepStrictEqual(tables, authTables);
          yield* migrate(url);
          assert.deepStrictEqual(
            (yield* tablesOf).map((row) => row.name),
            tables,
          );
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              const admin = yield* SQL.Postgres({
                url: Effect.succeed(Redacted.make(databaseUrl)),
              });
              const rows = yield* SqlSchema.findAll({
                Request: Schema.Void,
                Result: Database,
                execute: () =>
                  admin`SELECT datname FROM pg_database WHERE datname LIKE 'peal_auth_migrations_%'`,
              })(undefined);
              for (const row of rows)
                yield* admin.unsafe(`DROP DATABASE "${row.datname}" WITH (FORCE)`);
            }).pipe(Effect.scoped, Effect.orDie),
          ),
          Effect.scoped,
        ),
    );
  },
);
