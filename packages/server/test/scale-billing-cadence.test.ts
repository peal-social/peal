import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import {
  REQUIRED_OPERATIONAL_RELATIONS,
  ensureOperationalTables,
} from "../src/db/OperationalStore.ts";
import { makePealWorkersLive, workerCyclesTotal } from "../src/workers/WorkerSupervisor.ts";
import { makeConnectionHarness } from "./connection-harness.ts";

const INDEX = "idx_peal_workspace_billing_scale";

const makeSqlConnectionError = (message: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({ cause: new Error(message), message }),
  });

const makeRecordingSqlClient = (ready: boolean) => {
  const executedSql: string[] = [];

  const execute = (
    sqlText: string,
  ): Effect.Effect<readonly Readonly<Record<string, boolean>>[], SqlError.SqlError> =>
    Effect.sync(() => {
      const normalized = sqlText.replace(/\s+/gu, " ").trim();
      executedSql.push(normalized);

      if (normalized.toUpperCase().includes("AS READY")) {
        return [{ ready }];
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

  return SqlClient.make({
    acquirer: Effect.succeed(connection),
    compiler: PgClient.makeCompiler(),
    driver: "pg",
    spanAttributes: [],
  }).pipe(
    Effect.provide(Reactivity.layer),
    Effect.map((sql) => ({ executedSql, sql })),
  );
};

const waitUntil = (label: string, predicate: Effect.Effect<boolean>, timeoutMs = 5_000) =>
  Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (yield* predicate) {
        return;
      }
      yield* TestClock.withLive(Effect.sleep("1 millis"));
      yield* Effect.yieldNow;
    }

    if (yield* predicate) {
      return;
    }

    return yield* Effect.die(
      new Error(`Timed out after ${String(timeoutMs)}ms waiting for ${label}`),
    );
  });

describe("Scale billing index migration safeguard and worker cadence", () => {
  it("does not gate /readyz on idx_peal_workspace_billing_scale during rolling deploys", () => {
    expect(REQUIRED_OPERATIONAL_RELATIONS).not.toContain(INDEX);
  });

  it.effect(
    "checks idx_peal_workspace_billing_scale in checkSchemaReady and creates it when missing",
    () =>
      Effect.gen(function* () {
        const missing = yield* makeRecordingSqlClient(false);
        yield* ensureOperationalTables(missing.sql);

        expect(missing.executedSql[0]).toContain(`to_regclass('${INDEX}') IS NOT NULL`);
        expect(
          missing.executedSql.some(
            (query) =>
              query.includes(`CREATE INDEX IF NOT EXISTS ${INDEX}`) &&
              query.includes("ON peal_workspace_billing (workspace_id)") &&
              query.includes(
                "WHERE tier = 'scale' AND billing_enabled AND stripe_subscription_id IS NOT NULL",
              ),
          ),
        ).toBe(true);

        const ready = yield* makeRecordingSqlClient(true);
        yield* ensureOperationalTables(ready.sql);

        expect(ready.executedSql).toHaveLength(1);
        expect(ready.executedSql[0]).toContain(`to_regclass('${INDEX}') IS NOT NULL`);
      }),
  );

  it.effect(
    "defaults account-billing worker to 12 sweeps per hour (288/day) instead of 60/hour (1,440/day)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let listCalls = 0;
          const { sharedLayer } = yield* makeConnectionHarness({
            config: {
              billingEnabled: true,
              stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_scale_cadence")),
            },
            wrapStore: (base) => ({
              ...base,
              listScaleSubscriptions: base.listScaleSubscriptions.pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    listCalls += 1;
                  }),
                ),
              ),
            }),
          });

          const metricRegistry: Metric.MetricRegistry = new Map();
          yield* Layer.build(
            makePealWorkersLive({
              accountLimitsInterval: "100 hours",
              erasureInterval: "100 hours",
              liveVerificationInterval: "100 hours",
              mediaDeletionInterval: "100 hours",
              metricsSyncInterval: "100 hours",
              postDispatchInterval: "100 hours",
              scheduledJobPruneInterval: "100 hours",
              tokenHealthInterval: "100 hours",
              webhookDeliveryInterval: "100 hours",
            }).pipe(Layer.provide(sharedLayer)),
          ).pipe(Effect.provideService(Metric.MetricRegistry, metricRegistry));

          const cycleCount = Metric.value(
            Metric.withAttributes(workerCyclesTotal, { worker: "account-billing" }),
          ).pipe(
            Effect.provideService(Metric.MetricRegistry, metricRegistry),
            Effect.map((state) => state.count),
          );

          // Wait for the initial boot sweep to finish and park on its spaced schedule.
          yield* waitUntil(
            "initial account-billing cycle",
            Effect.map(cycleCount, (count) => count >= 1),
          );
          const callsAfterBoot = listCalls;
          const cyclesAfterBoot = yield* cycleCount;

          // Advance 1 hour in 1-minute increments so both 60s and 5m cadences fire every scheduled tick.
          for (let minute = 0; minute < 60; minute += 1) {
            yield* TestClock.adjust("1 minute");
            yield* TestClock.withLive(Effect.sleep("1 millis"));
            yield* Effect.yieldNow;
          }

          const cyclesInOneHour = (yield* cycleCount) - cyclesAfterBoot;
          const callsInOneHour = listCalls - callsAfterBoot;

          expect(cyclesInOneHour).toBe(12);
          expect(callsInOneHour).toBe(12);
        }),
      ),
  );
});
