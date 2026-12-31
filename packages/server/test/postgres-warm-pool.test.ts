import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfigSchema } from "../src/config/ServerConfig.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const countActivity = (dbName: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const query = SqlSchema.findOne({
      Request: Schema.String,
      Result: Schema.Struct({ count: Schema.Finite }),
      execute: (name) =>
        sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = ${name} AND backend_type = 'client backend'`,
    });
    const row = yield* query(dbName);

    return row.count;
  }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 1)));

const waitForActivityCount = (dbName: string, expected: number) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 80; attempt++) {
      const count = yield* countActivity(dbName);
      if (count === expected) {
        return count;
      }
      yield* Effect.promise(() => Bun.sleep(50));
    }

    return yield* countActivity(dbName);
  });

/** The server lists a new connection a moment before the pool counts it as idle. */
const waitForIdleStats = (pg: PgClient.PgClient, expected: number) =>
  Effect.gen(function* () {
    let stats = yield* pg.poolStats;
    for (let attempt = 0; attempt < 80 && stats.idle !== expected; attempt++) {
      yield* Effect.promise(() => Bun.sleep(50));
      stats = yield* pg.poolStats;
    }

    return stats;
  });

describe.skipIf(postgresUrl.length === 0)("PostgreSQL warm minimum pool connections", () => {
  it.effect("defaults minConnections to 0 and drains completely after idle timeout", () =>
    Effect.gen(function* () {
      const dbUrl = yield* ownDatabase;
      const dbName = new URL(dbUrl).pathname.slice(1);

      yield* Effect.gen(function* () {
        const pg = yield* PgClient.PgClient;
        yield* Effect.promise(() => Bun.sleep(200));

        const startupStats = yield* pg.poolStats;
        const startupActivity = yield* countActivity(dbName);
        expect(startupStats.min).toBe(0);
        expect(startupStats.max).toBe(24);
        expect(startupActivity).toBe(0);

        yield* Effect.forEach(
          Array.from({ length: 12 }, (_, index) => index),
          () => pg`SELECT pg_sleep(0.05), 1 AS one`,
          { concurrency: 12, discard: true },
        );
        const burstActivity = yield* countActivity(dbName);
        expect(burstActivity).toBe(12);

        yield* TestClock.adjust("65 seconds");
        const idleActivity = yield* waitForActivityCount(dbName, 0);
        const idleStats = yield* pg.poolStats;
        expect(idleActivity).toBe(0);
        expect(idleStats.idle).toBe(0);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(dbUrl))), Effect.scoped);
    }).pipe(Effect.scoped),
  );

  it.effect("pre-warms and retains 8 idle connections across idle timeout windows", () =>
    Effect.gen(function* () {
      const dbUrl = yield* ownDatabase;
      const dbName = new URL(dbUrl).pathname.slice(1);

      yield* Effect.gen(function* () {
        const pg = yield* PgClient.PgClient;

        const startupActivity = yield* waitForActivityCount(dbName, 8);
        const startupStats = yield* waitForIdleStats(pg, 8);
        expect(startupActivity).toBe(8);
        expect(startupStats.min).toBe(8);
        expect(startupStats.max).toBe(24);
        expect(startupStats.idle).toBe(8);

        yield* Effect.forEach(
          Array.from({ length: 12 }, (_, index) => index),
          () => pg`SELECT pg_sleep(0.05), 1 AS one`,
          { concurrency: 12, discard: true },
        );
        const burstActivity = yield* countActivity(dbName);
        expect(burstActivity).toBe(12);

        yield* TestClock.adjust("65 seconds");
        const idleActivity = yield* waitForActivityCount(dbName, 8);
        const idleStats = yield* waitForIdleStats(pg, 8);
        expect(idleActivity).toBe(8);
        expect(idleStats.idle).toBe(8);

        const results = yield* Effect.forEach(
          Array.from({ length: 8 }, (_, index) => index),
          () => pg`SELECT 1 AS one`,
          { concurrency: 8 },
        );
        const postWarmBurstActivity = yield* countActivity(dbName);
        expect(results).toHaveLength(8);
        expect(postWarmBurstActivity).toBe(8);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(dbUrl), 24, 8)), Effect.scoped);
    }).pipe(Effect.scoped),
  );

  it.effect("opens no more connections than PEAL_POSTGRES_MAX_CONNECTIONS allows", () =>
    Effect.gen(function* () {
      const dbUrl = yield* ownDatabase;
      const dbName = new URL(dbUrl).pathname.slice(1);
      const config = yield* ServerConfigSchema.parse(
        ConfigProvider.fromUnknown({
          PEAL_POSTGRES_MAX_CONNECTIONS: "16",
          PEAL_POSTGRES_MIN_CONNECTIONS: "2",
        }),
      );

      yield* Effect.gen(function* () {
        const pg = yield* PgClient.PgClient;
        yield* Effect.forEach(
          Array.from({ length: 40 }, (_, index) => index),
          () => pg`SELECT pg_sleep(0.05), 1 AS one`,
          { concurrency: 40, discard: true },
        );
        const activity = yield* countActivity(dbName);
        const stats = yield* pg.poolStats;
        expect(activity).toBe(16);
        expect([stats.min, stats.max]).toEqual([2, 16]);
      }).pipe(
        Effect.provide(
          makePostgresSqlLayer(
            Redacted.make(dbUrl),
            config.postgresMaxConnections,
            config.postgresMinConnections,
          ),
        ),
        Effect.scoped,
      );
    }).pipe(Effect.scoped),
  );

  it.effect("clamps minConnections safely into [0, maxConnections]", () =>
    Effect.gen(function* () {
      const dbUrl = yield* ownDatabase;
      const dbName = new URL(dbUrl).pathname.slice(1);

      yield* Effect.gen(function* () {
        const pg = yield* PgClient.PgClient;
        const clampedHighActivity = yield* waitForActivityCount(dbName, 4);
        const stats = yield* pg.poolStats;
        expect(clampedHighActivity).toBe(4);
        expect(stats.min).toBe(4);
        expect(stats.max).toBe(4);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(dbUrl), 4, 8)), Effect.scoped);

      const drainedActivity = yield* waitForActivityCount(dbName, 0);
      expect(drainedActivity).toBe(0);

      yield* Effect.gen(function* () {
        const pg = yield* PgClient.PgClient;
        yield* Effect.promise(() => Bun.sleep(150));
        const stats = yield* pg.poolStats;
        const clampedLowActivity = yield* countActivity(dbName);
        expect(stats.min).toBe(0);
        expect(stats.max).toBe(4);
        expect(clampedLowActivity).toBe(0);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(dbUrl), 4, -2)), Effect.scoped);
    }).pipe(Effect.scoped),
  );
});
