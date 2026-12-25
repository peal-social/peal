import { BunRuntime } from "@effect/platform-bun";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { SqlClient } from "effect/sql/SqlClient";
import { compactAllViewSnapshots } from "./CompactViewSnapshots.ts";
import { makePostgresSqlLayer } from "./PostgresClusterRuntime.ts";

const program = Effect.gen(function* () {
  const databaseUrl = yield* Config.Redacted("DATABASE_URL");
  const summary = yield* Effect.flatMap(SqlClient, compactAllViewSnapshots).pipe(
    Effect.provide(makePostgresSqlLayer(databaseUrl, 2, 0)),
    Effect.scoped,
  );
  yield* Effect.logInfo(
    `Compacted ${String(summary.compactedObjects)} view snapshot(s), deleted ${String(summary.deletedDeltas)} delta row(s), dropped ${String(summary.staleDeltasDropped)} stale delta(s).`,
  );
});

BunRuntime.runMain(program);
