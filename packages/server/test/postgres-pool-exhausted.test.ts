import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

describe.skipIf(!postgresUrl)("A database pool with no free connection", () => {
  it.effect("fails work that would wait for itself, then serves the next", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const stuck = yield* Effect.gen(function* () {
        yield* sql.reserve;

        return yield* sql`SELECT 1 AS one`.pipe(Effect.flip);
      }).pipe(Effect.scoped, Effect.forkScoped({ startImmediately: true }));
      // The connection opens in real time; only the wait for a second one is on the test clock.
      yield* Effect.promise(() => Bun.sleep(500));
      yield* TestClock.adjust("15 seconds");

      expect((yield* Fiber.join(stuck))._tag).toBe("SqlError");
      const next = yield* sql`SELECT 1 AS one`;
      expect(next).toEqual([{ one: 1 }]);
    }).pipe(
      Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl ?? ""), 1)),
      Effect.scoped,
    ),
  );
});
