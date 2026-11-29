import * as SQL from "@alchemy.run/sql/Postgres";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { migrate as migrateDrizzle } from "drizzle-orm/effect-postgres/migrator";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { migrations } from "./Migrations.generated.ts";

/**
 * The committed migrations, laid out as drizzle-kit wrote them, in a
 * temporary folder removed when the scope closes. The program on the cluster
 * runs from Alchemy's bundle, which has no `drizzle/` folder, so it carries
 * the SQL (src/Migrations.generated.ts) and hands Drizzle's migrator the same
 * files a checkout has.
 */
export const migrationsFolder = Effect.acquireRelease(
  Effect.sync(() => {
    const folder = mkdtempSync(join(tmpdir(), "peal-domain-migrations-"));
    for (const { name, sql } of migrations) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, "migration.sql"), sql);
    }
    return folder;
  }),
  (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
);

/**
 * Applies the pending migrations with Drizzle's migrator, which records them
 * in `drizzle.__drizzle_migrations`, as peal-server does today. It all runs in
 * one transaction that holds an advisory lock, so the processes that start
 * together (two runners and the server's container on the cluster) take
 * turns, and each migration runs once. The pool it opens closes when it ends.
 */
export const migrate = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Effect.gen(function* () {
    const folder = yield* migrationsFolder;
    const client = yield* SQL.Postgres({ url });
    const db = yield* PgDrizzle.makeWithDefaults().pipe(Effect.provideService(PgClient.PgClient, client));
    yield* client.withTransaction(
      Effect.gen(function* () {
        yield* client`SELECT pg_advisory_xact_lock(hashtext('peal-domain/migrations'))`;
        yield* migrateDrizzle(db, { migrationsFolder: folder });
      }),
    );
  }).pipe(Effect.scoped, Effect.withSpan("Peal.migrate"));
