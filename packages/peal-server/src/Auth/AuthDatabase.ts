import { Database } from "@alchemy.run/better-auth/Database";
import { Memory } from "@alchemy.run/better-auth/Memory";
import { applyMigrations } from "@alchemy.run/better-auth/Migrate";
import { Postgres } from "@alchemy.run/better-auth/Postgres";
import * as SQL from "@alchemy.run/sql/Postgres";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { authOptions } from "./Auth.ts";

/** The Postgres schema Better Auth's tables live in, apart from the models' and the cluster's. */
export const authSchema = "auth";

/** Every connection Better Auth opens looks in its own schema first. */
const pool = { options: `-c search_path=${authSchema}` };

/** Better Auth's records in this process's memory: tests and `bun run dev`. Nothing is kept. */
export const MemoryAuthDatabase = Memory();

/**
 * Better Auth's tables on Postgres, in the `auth` schema, once its pending
 * migrations are applied. Alchemy applies them at deploy where the deploying
 * machine reaches the database; the cluster's Postgres is not reachable from
 * there, so, as the models' Drizzle migrations do, every process applies them
 * when it starts: in the schema `auth`, under an advisory lock, so the
 * processes that start together take turns. Better Auth's migrations are
 * additive and do nothing on an up-to-date schema.
 */
export const PostgresAuthDatabase = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const resolved = yield* url;
      const database = Postgres(resolved, { pool });
      yield* migrateAuth(resolved, database);
      return database;
    }),
  );

/** Applies Better Auth's pending migrations to the `auth` schema, one process at a time. */
export const migrateAuth = (url: Redacted.Redacted<string>, database: Layer.Layer<Database>) =>
  Effect.gen(function* () {
    const client = yield* SQL.Postgres({ url: Effect.succeed(url) });
    const service = yield* Database.pipe(Effect.provide(database));
    if (service.migrate === undefined) return yield* Effect.die(new Error("Better Auth's Postgres layer cannot migrate"));
    const migrate = service.migrate;
    const locked = <A, E2, R2>(effect: Effect.Effect<A, E2, R2>) =>
      client.withTransaction(
        Effect.andThen(client`SELECT pg_advisory_xact_lock(hashtext('peal/auth-migrations'))`, effect),
      );
    // The schema first, committed: the migrator works on connections of its own.
    yield* locked(client.unsafe(`CREATE SCHEMA IF NOT EXISTS "${authSchema}"`));
    // Then the migrations, while this transaction holds the lock.
    yield* locked(applyMigrations(migrate, { ...authOptions }).pipe(Effect.provide(RuntimeContext.phantom)));
  }).pipe(Effect.scoped, Effect.orDie, Effect.withSpan("Peal.migrateAuth"));
