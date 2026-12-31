import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import type { PlatformStoreShape } from "../src/db/PlatformStore.ts";
import { makeMemoryPlatformStore, makePostgresPlatformStore } from "../src/db/PlatformStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const workspaceId = "ws_latest";

const snapshotOf = (
  platformPostId: string,
  {
    connectionId = "sa_1",
    day,
    scope = "organic_post",
  }: {
    readonly connectionId?: string;
    readonly day: string;
    readonly scope?: "organic_account" | "organic_post";
  },
) => ({
  connectionId,
  entityKey: `${connectionId}:${platformPostId}:${day}`,
  payloadJson: JSON.stringify({ day, platformPostId }),
  platformOrNetwork: "instagram",
  scope,
  syncedAt: `${day}T10:00:00.000Z`,
});

const checkLatestSnapshots = (store: PlatformStoreShape) =>
  Effect.gen(function* () {
    // The newest day is written first, so the order of writing is not the answer.
    yield* store.recordAnalyticsSnapshots(workspaceId, [
      snapshotOf("post_1", { day: "2026-12-26" }),
    ]);
    yield* store.recordAnalyticsSnapshots(workspaceId, [
      snapshotOf("post_1", { day: "2026-12-25" }),
      snapshotOf("post_2", { day: "2026-12-24" }),
      snapshotOf("post_2", { day: "2026-12-25" }),
      snapshotOf("post_unasked", { day: "2026-12-25" }),
      snapshotOf("post_1", { day: "2026-12-27", connectionId: "sa_2" }),
      snapshotOf("post_1", { day: "2026-12-28", scope: "organic_account" }),
    ]);
    yield* store.recordAnalyticsSnapshots("ws_other", [
      snapshotOf("post_2", { day: "2026-12-29" }),
    ]);

    const latest = yield* store.getLatestOrganicPostSnapshotsByKeys({
      connectionId: "sa_1",
      platformPostIds: ["post_1", "post_2", "post_never_seen"],
      workspaceId,
    });

    assert.deepStrictEqual(latest.map(({ entityKey }) => entityKey).toSorted(), [
      "sa_1:post_1:2026-12-26",
      "sa_1:post_2:2026-12-25",
    ]);
  });

describe("the latest snapshots of some posts", () => {
  it.effect("are one for each post of the account, in memory", () =>
    Effect.gen(function* () {
      const store = yield* makeMemoryPlatformStore;
      yield* checkLatestSnapshots(store);
    }),
  );

  it.live.skipIf(postgresUrl.length === 0)("are the same on PostgreSQL", () =>
    Effect.gen(function* () {
      const databaseUrl = yield* ownDatabase;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient;
        const store = yield* makePostgresPlatformStore(sql);
        yield* checkLatestSnapshots(store);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(databaseUrl), 1)));
    }).pipe(Effect.scoped),
  );
});
