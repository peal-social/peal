import * as SQL from "@alchemy.run/sql/Postgres";
import { assert, describe, it } from "@effect/vitest";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { migrate, migrationsFolder } from "../../src/Migrations.ts";
import { databaseMissing, databaseUrl, unique } from "./support.ts";

// What Drizzle's migrator reads from the committed folder.
const fromFolder = readMigrationFiles({
  migrationsFolder: new URL("../../drizzle", import.meta.url).pathname,
});
const committed = fromFolder.length;

describe("Migrations.generated.ts", () => {
  it.effect("carries the committed migrations as Drizzle reads them (bun run db:generate)", () =>
    Effect.gen(function* () {
      const carried = readMigrationFiles({ migrationsFolder: yield* migrationsFolder });
      assert.deepStrictEqual(carried, fromFolder);
    }).pipe(Effect.scoped),
  );
});

/** The run's server with another database name in its URL. */
const urlOf = (database: string) => {
  const url = new URL(databaseUrl);
  url.pathname = `/${database}`;
  return Redacted.make(url.toString());
};

describe.skipIf(databaseUrl === "")(
  `Migrations${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.effect("three processes starting at once apply each migration once", () =>
      Effect.gen(function* () {
        const database = `peal_domain_migrations_${unique()}`;
        const admin = yield* SQL.Postgres({ url: Effect.succeed(Redacted.make(databaseUrl)) });
        yield* admin.unsafe(`CREATE DATABASE "${database}"`);
        // Each call opens a pool of its own, as each process would.
        yield* Effect.forEach([1, 2, 3], () => urlOf(database).pipe(Effect.succeed, migrate), {
          concurrency: "unbounded",
        });
        const fresh = yield* SQL.Postgres({ url: Effect.succeed(urlOf(database)) });
        const [applied] = yield* fresh<{
          readonly count: number;
        }>`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`;
        assert.strictEqual(applied?.count, committed);
        const tables = yield* fresh<{ readonly name: string }>`
        SELECT table_schema || '.' || table_name AS name FROM information_schema.tables
        WHERE table_schema IN ('short_links', 'audit_logs') ORDER BY 1`;
        assert.deepStrictEqual(
          tables.map((row) => row.name),
          [
            "audit_logs.logs",
            "audit_logs.staff_entries",
            "short_links.clicks",
            "short_links.links",
          ],
        );
        // A later start finds nothing pending.
        yield* urlOf(database).pipe(Effect.succeed, migrate);
        const [again] = yield* fresh<{
          readonly count: number;
        }>`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`;
        assert.strictEqual(again?.count, committed);
      }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            const admin = yield* SQL.Postgres({ url: Effect.succeed(Redacted.make(databaseUrl)) });
            const rows = yield* admin<{
              readonly datname: string;
            }>`SELECT datname FROM pg_database WHERE datname LIKE 'peal_domain_migrations_%'`;
            for (const row of rows)
              yield* admin.unsafe(`DROP DATABASE "${row.datname}" WITH (FORCE)`);
          }).pipe(Effect.scoped, Effect.orDie),
        ),
        Effect.scoped,
      ),
    );
  },
);
