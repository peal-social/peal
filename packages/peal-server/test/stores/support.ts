import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { migrate } from "../../src/Migrations.ts";

/** The Postgres the run was given (`PEAL_TEST_DATABASE_URL`), or "". */
export const databaseUrl = process.env["PEAL_TEST_DATABASE_URL"] ?? "";
export const databaseMissing =
  databaseUrl === ""
    ? "no PEAL_TEST_DATABASE_URL and no Docker: the Postgres store suites are skipped"
    : "";

/** The run's database URL, as the stores take it. */
export const url = Effect.succeed(Redacted.make(databaseUrl));

/** The committed migrations, applied once before a Postgres store is built. */
export const Migrated = url.pipe(migrate, Effect.orDie, Layer.effectDiscard);

/** A suffix that keeps one test's rows apart from another's in the shared database. */
export const unique = () => Math.random().toString(36).slice(2, 9);
