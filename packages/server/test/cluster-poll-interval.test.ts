import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import { Peal } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { WorkflowEngine } from "effect/workflow";
import {
  PostgresDomainPlatformLayer,
  REQUIRED_DOMAIN_RELATIONS,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

type FakeSqlRow = Readonly<Record<string, boolean | number | string | null>>;

const makeSqlConnectionError = (message: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({ cause: new Error(message), message }),
  });

const makeCountingSqlLayer = () => {
  const executedSql: string[] = [];

  const execute = (sqlText: string): Effect.Effect<readonly FakeSqlRow[], SqlError.SqlError> =>
    Effect.sync(() => {
      const normalized = sqlText.replace(/\s+/gu, " ").trim();
      const upper = normalized.toUpperCase();
      executedSql.push(normalized);

      if (upper.includes("AS MIGRATED")) {
        return [{ migrated: true }];
      }
      if (upper.includes("TO_REGCLASS(") && upper.includes("AS READY")) {
        return [{ ready: true }];
      }

      return [];
    });

  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL operation"));
  const connection: Connection = {
    execute,
    executeRaw: execute,
    executeStream: () => Stream.empty,
    executeUnprepared: execute,
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  return {
    executedSql,
    layer: Layer.effect(
      SqlClient.SqlClient,
      SqlClient.make({
        acquirer: Effect.succeed(connection),
        compiler: PgClient.makeCompiler(),
        driver: "pg",
        spanAttributes: [],
      }).pipe(Effect.provide(Reactivity.layer)),
    ),
  };
};

const countClusterMessagePolls = (queries: readonly string[]): number =>
  queries.filter((query) => {
    const upper = query.toUpperCase();
    return (
      upper.includes("CLUSTER_MESSAGES") &&
      !upper.startsWith("CREATE ") &&
      !upper.startsWith("ALTER ")
    );
  }).length;

const readPealSagas = (): readonly unknown[] => {
  if (!("sagas" in Peal)) {
    throw new Error("Expected Domain.Model to expose a static `sagas` getter.");
  }
  return Schema.decodeUnknownSync(Schema.Array(Schema.Unknown))(Peal.sagas);
};

describe("PostgresClusterRuntime idle cluster message polling", () => {
  it("invariant: Peal defines zero sagas while entityMessagePollInterval is set to 1 hour", () => {
    expect(
      readPealSagas(),
      "Peal now defines domain sagas; lower entityMessagePollInterval in packages/server/src/runtime/PostgresClusterRuntime.ts from '1 hour' because DeliverAt, DurableClock.sleep, and shard-acquisition retries depend on it.",
    ).toHaveLength(0);
  });

  it.effect(
    "polls cluster_messages once per idle hour while keeping cluster DDL and WorkflowEngine intact",
    () =>
      Effect.gen(function* () {
        const sql = makeCountingSqlLayer();

        yield* Effect.gen(function* () {
          const engine = yield* WorkflowEngine.WorkflowEngine;
          expect(engine).toBeDefined();

          // Let startup shard acquisition and the initial storage read settle.
          yield* TestClock.adjust("5 seconds");
          const afterStartup = countClusterMessagePolls(sql.executedSql);

          // Advance 1 full idle hour.
          yield* TestClock.adjust("1 hour");
          const pollsInFirstIdleHour = countClusterMessagePolls(sql.executedSql) - afterStartup;

          // Advance a second idle hour to confirm steady-state cadence.
          yield* TestClock.adjust("1 hour");
          const pollsInTwoIdleHours = countClusterMessagePolls(sql.executedSql) - afterStartup;

          expect(pollsInFirstIdleHour).toBe(1);
          expect(pollsInTwoIdleHours).toBe(2);
        }).pipe(
          Effect.provide(
            PostgresDomainPlatformLayer.pipe(Layer.provide([sql.layer, WriterFenceOpen])),
          ),
        );

        expect(REQUIRED_DOMAIN_RELATIONS).toContain("cluster_messages");
        expect(REQUIRED_DOMAIN_RELATIONS).toContain("cluster_replies");
        expect(
          sql.executedSql.some((query) => /CREATE TABLE.*cluster_messages/iu.test(query)),
        ).toBe(true);
        expect(sql.executedSql.some((query) => /CREATE TABLE.*cluster_replies/iu.test(query))).toBe(
          true,
        );
      }),
  );
});
