import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { sql } from "drizzle-orm";
import { migrate as migrateDrizzle } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Redacted from "effect/Redacted";
import { migrations } from "./Migrations.generated.ts";
import { sharedDrizzle } from "./SharedDrizzle.ts";

/**
 * The committed migrations, laid out as drizzle-kit wrote them, in a
 * temporary folder removed when the scope closes. The program on the cluster
 * runs from Alchemy's bundle, which has no `drizzle/` folder, so it carries
 * the SQL (src/Migrations.generated.ts) and hands Drizzle's migrator the same
 * files a checkout has.
 */
export const migrationsFolder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "peal-domain-migrations-" });
  for (const { name, sql } of migrations) {
    yield* fs.makeDirectory(join(folder, name));
    yield* fs.writeFileString(join(folder, name, "migration.sql"), sql);
  }

  return folder;
}).pipe(Effect.orDie, Effect.provide([NodeFileSystem.layer, NodePath.layer]));

/**
 * Applies the pending migrations with Drizzle's migrator, which records them
 * in `drizzle.__drizzle_migrations`, as peal-server does today. It all runs in
 * one transaction that holds an advisory lock, so the processes that start
 * together (two runners and the server's container on the cluster) take
 * turns, and each migration runs once. Without the process's shared pool in
 * context, the pool it opens closes when it ends.
 */
export const migrate = Effect.fn("Peal.migrate")(
  function* <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) {
    const folder = yield* migrationsFolder;
    const { db, run } = yield* sharedDrizzle(url);
    // Every query of this fiber joins the transaction, the migrator's included.
    yield* run(
      db.transaction(() =>
        Effect.gen(function* () {
          yield* db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('peal-domain/migrations'))`);
          yield* migrateDrizzle(db, { migrationsFolder: folder });
        }),
      ),
    );
  },
  (_) => Effect.scoped(_),
);
