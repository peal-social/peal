import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Writes src/Migrations.generated.ts from the migrations drizzle-kit wrote in
 * ./drizzle: each folder's name and SQL, in order. The program on the
 * cluster runs from Alchemy's bundle, without this package's files, so it
 * applies the SQL it carries. `bun run db:generate` runs this after
 * drizzle-kit, and test/stores/Migrations.test.ts fails while it is stale.
 */
const root = new URL("..", import.meta.url).pathname;

export const embedded = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = path.join(root, "drizzle");
  const names = (yield* fs.readDirectory(folder)).toSorted((a, b) => a.localeCompare(b));
  const migrations: Array<{ readonly name: string; readonly sql: string }> = [];
  for (const name of names) {
    const file = path.join(folder, name, "migration.sql");
    if (yield* fs.exists(file)) migrations.push({ name, sql: yield* fs.readFileString(file) });
  }

  return migrations;
});

export const render = (
  migrations: ReadonlyArray<{ readonly name: string; readonly sql: string }>,
) =>
  [
    "// Written by scripts/embed-migrations.ts from ./drizzle. Do not edit.",
    "",
    "/** The committed migrations, in the order they apply. */",
    "export const migrations: ReadonlyArray<{ readonly name: string; readonly sql: string }> = [",
    ...migrations.map(
      (migration) =>
        `  { name: ${JSON.stringify(migration.name)}, sql: ${JSON.stringify(migration.sql)} },`,
    ),
    "];",
    "",
  ].join("\n");

if (import.meta.main) {
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const migrations = yield* embedded;
    yield* fs.writeFileString(
      path.join(root, "src", "Migrations.generated.ts"),
      render(migrations),
    );
  }).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
