import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Writes src/Migrations.generated.ts from the migrations drizzle-kit wrote in
 * ./drizzle: each folder's name and SQL, in order. The program on the
 * cluster runs from Alchemy's bundle, without this package's files, so it
 * applies the SQL it carries. `bun run db:generate` runs this after
 * drizzle-kit, and test/stores/Migrations.test.ts fails while it is stale.
 */
const root = new URL("..", import.meta.url).pathname;
const folder = join(root, "drizzle");

export const embedded = () =>
  readdirSync(folder)
    .filter((name) => existsSync(join(folder, name, "migration.sql")))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, sql: readFileSync(join(folder, name, "migration.sql"), "utf8") }));

export const render = (migrations: ReadonlyArray<{ readonly name: string; readonly sql: string }>) =>
  [
    "// Written by scripts/embed-migrations.ts from ./drizzle. Do not edit.",
    "",
    "/** The committed migrations, in the order they apply. */",
    "export const migrations: ReadonlyArray<{ readonly name: string; readonly sql: string }> = [",
    ...migrations.map((migration) => `  { name: ${JSON.stringify(migration.name)}, sql: ${JSON.stringify(migration.sql)} },`),
    "];",
    "",
  ].join("\n");

if (import.meta.main) {
  writeFileSync(join(root, "src", "Migrations.generated.ts"), render(embedded()));
}
