import { join } from "node:path";
import * as SQL from "@alchemy.run/sql/Postgres";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { migrate as migrateDrizzle } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Redacted from "effect/Redacted";
import { migrations } from "./Migrations.generated.ts";

/**
 * The committed migrations, laid out as drizzle-kit wrote them, in a
 * temporary folder removed when the scope closes. The program on the cluster
 * runs from Alchemy's bundle, which has no `drizzle/` folder, so it carries
 * the SQL (src/Migrations.generated.ts) and hands Drizzle's migrator the same
 * files a checkout has.
 */
export const migrationsFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "peal-domain-migrations-" });
  for (const { name, sql } of migrations) {
    yield* fs.makeDirectory(join(folder, name));
    yield* fs.writeFileString(join(folder, name, "migration.sql"), sql);
  }
  return folder;
}).pipe(Effect.orDie, Effect.provide(NodeFileSystem.layer));

/**
 * Applies the pending migrations with Drizzle's migrator, which records them
 * in `drizzle.__drizzle_migrations`, as peal-server does today. It all runs in
 * one transaction that holds an advisory lock, so the processes that start
 * together (two runners and the server's container on the cluster) take
 * turns, and each migration runs once. The pool it opens closes when it ends.
 */
export const migrate = Effect.fn("Peal.migrate")(
  function* <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) {
    const folder = yield* migrationsFolder;
    const client = yield* SQL.Postgres({ url });
    const db = yield* PgDrizzle.makeWithDefaults().pipe(
      Effect.provideService(PgClient.PgClient, client),
    );
    yield* client.withTransaction(
      Effect.gen(function* () {
        yield* client`SELECT pg_advisory_xact_lock(hashtext('peal-domain/migrations'))`;
        yield* migrateDrizzle(db, { migrationsFolder: folder });
      }),
    );
  },
  (_) => Effect.scoped(_),
);
