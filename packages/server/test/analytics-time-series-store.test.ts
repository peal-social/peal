import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import type { AnalyticsTimeSeriesCursor, PlatformStoreShape } from "../src/db/PlatformStore.ts";
import { makeMemoryPlatformStore, makePostgresPlatformStore } from "../src/db/PlatformStore.ts";
import { ensurePlatformTables } from "../src/db/PlatformStoreDdl.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const workspaceId = "ws_series";

const snapshotOf = (
  key: string,
  {
    account = "ad_1",
    payload = {},
    snapshotDate,
    syncedAt = "2026-12-20T10:00:00.000Z",
  }: {
    readonly account?: string;
    readonly payload?: Readonly<Record<string, string>>;
    readonly snapshotDate?: string;
    readonly syncedAt?: string;
  },
) => ({
  adAccountId: account,
  entityKey: key,
  payloadJson: JSON.stringify({ key, ...payload }),
  platformOrNetwork: "meta",
  scope: "paid_ad" as const,
  ...(snapshotDate !== undefined ? { snapshotDate } : {}),
  syncedAt,
});

const readAll = (
  store: PlatformStoreShape,
  request: { readonly adAccountId?: string; readonly from: string; readonly to: string },
) =>
  Effect.gen(function* () {
    const items: { readonly day: string; readonly key: string }[] = [];
    let cursor: AnalyticsTimeSeriesCursor | null | undefined;
    while (cursor !== null) {
      const page = yield* store.listAnalyticsTimeSeries({
        ...request,
        ...(cursor !== undefined ? { cursor } : {}),
        limit: 2,
        scope: "paid_ad",
        workspaceId,
      });
      items.push(
        ...page.items.map(({ entityKey, snapshotDate }) => ({ day: snapshotDate, key: entityKey })),
      );
      cursor = page.nextCursor;
    }

    const days = items.map(({ day }) => day);
    assert.deepStrictEqual(days, days.toSorted());

    // Within a day, a store may answer in any order.
    return items.map(({ day, key }) => `${day} ${key}`).toSorted();
  });

const checkTimeSeries = (store: PlatformStoreShape) =>
  Effect.gen(function* () {
    yield* store.recordAnalyticsSnapshots(workspaceId, [
      // Written out of order: a late day comes back where it belongs.
      snapshotOf("third", { snapshotDate: "2026-12-12" }),
      snapshotOf("first", { payload: { day: "2026-12-10" } }),
      snapshotOf("second_a", { snapshotDate: "2026-12-11" }),
      snapshotOf("second_b", { payload: { snapshotDate: "2026-12-11" } }),
      snapshotOf("other_account", { account: "ad_2", snapshotDate: "2026-12-11" }),
      snapshotOf("from_sync_time", { syncedAt: "2026-12-13T23:59:00.000Z" }),
      snapshotOf("too_old", { snapshotDate: "2026-08-01" }),
    ]);
    yield* store.recordAnalyticsSnapshots("ws_other", [
      snapshotOf("not_ours", { snapshotDate: "2026-12-11" }),
    ]);

    const ofAccount = yield* readAll(store, {
      adAccountId: "ad_1",
      from: "2026-12-10",
      to: "2026-12-13",
    });
    assert.deepStrictEqual(ofAccount, [
      "2026-12-10 first",
      "2026-12-11 second_a",
      "2026-12-11 second_b",
      "2026-12-12 third",
      "2026-12-13 from_sync_time",
    ]);
    const ofOneDay = yield* readAll(store, { from: "2026-12-11", to: "2026-12-11" });
    assert.deepStrictEqual(ofOneDay, [
      "2026-12-11 other_account",
      "2026-12-11 second_a",
      "2026-12-11 second_b",
    ]);
    // However early `from` is, nothing older than the longest period is read.
    const sinceForever = yield* readAll(store, { from: "2020-01-01", to: "2026-12-13" });
    assert.notInclude(sinceForever, "2026-08-01 too_old");
    assert.include(sinceForever, "2026-12-10 first");
  });

describe("stored days of a time series", () => {
  it.effect("come oldest first, page by page, in memory", () =>
    Effect.gen(function* () {
      const store = yield* makeMemoryPlatformStore;
      yield* checkTimeSeries(store);
    }),
  );

  it.live.skipIf(postgresUrl.length === 0)("are the same on PostgreSQL", () =>
    Effect.gen(function* () {
      const database = yield* ownDatabase;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient;
        const store = yield* makePostgresPlatformStore(sql);
        yield* checkTimeSeries(store);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(database), 1)));
    }).pipe(Effect.scoped),
  );

  it.live.skipIf(postgresUrl.length === 0)("get their day when an older database is opened", () =>
    Effect.gen(function* () {
      const database = yield* ownDatabase;
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient;
        const store = yield* makePostgresPlatformStore(sql);
        yield* store.recordAnalyticsSnapshots(workspaceId, [
          snapshotOf("organic", { payload: { snapshotDate: "2026-12-10" } }),
          snapshotOf("paid", { payload: { day: "2026-12-11" } }),
          snapshotOf("neither", { syncedAt: "2026-12-12T23:30:00.000Z" }),
        ]);
        yield* sql`DROP INDEX idx_peal_analytics_ws_scope_date`;
        yield* sql`ALTER TABLE peal_analytics_snapshots DROP COLUMN snapshot_date`;

        yield* ensurePlatformTables(sql);
        // Opening it again changes nothing.
        yield* ensurePlatformTables(sql);

        const days = yield* readAll(store, { from: "2026-12-01", to: "2026-12-31" });
        assert.deepStrictEqual(days, [
          "2026-12-10 organic",
          "2026-12-11 paid",
          "2026-12-12 neither",
        ]);
      }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(database), 1)));
    }).pipe(Effect.scoped),
  );
});
