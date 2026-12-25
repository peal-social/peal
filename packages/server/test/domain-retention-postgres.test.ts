import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import {
  DOMAIN_CANCELLED_RETENTION_MS,
  DOMAIN_DELIVERY_RETENTION_MS,
  DOMAIN_RECEIPT_RETENTION_MS,
  DOMAIN_REWRITE_RETENTION_MS,
  ensurePostgresDomainRetentionIndex,
  makePostgresSqlLayer,
  PostgresDomainPlatformLayer,
  prunePostgresDomainRetentionOnce,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

interface PlanNode {
  readonly "Index Name"?: string;
  readonly "Node Type": string;
  readonly Plans?: readonly PlanNode[];
  readonly "Relation Name"?: string;
  readonly "Shared Hit Blocks"?: number;
  readonly "Shared Read Blocks"?: number;
}

const PlanNodeSchema: Schema.Codec<PlanNode> = Schema.Struct({
  "Index Name": Schema.optionalKey(Schema.String),
  "Node Type": Schema.String,
  Plans: Schema.optionalKey(Schema.Array(Schema.suspend(() => PlanNodeSchema))),
  "Relation Name": Schema.optionalKey(Schema.String),
  "Shared Hit Blocks": Schema.optionalKey(Schema.Finite),
  "Shared Read Blocks": Schema.optionalKey(Schema.Finite),
});

const ExplainDocumentSchema = Schema.Array(
  Schema.Struct({
    Plan: PlanNodeSchema,
  }),
);

const decodeExplainDocument = Schema.decodeUnknownEffect(ExplainDocumentSchema);

const collectPlanNodes = (root: PlanNode): readonly PlanNode[] => {
  const nodes: PlanNode[] = [root];
  for (const child of root.Plans ?? []) {
    nodes.push(...collectPlanNodes(child));
  }

  return nodes;
};

const KeyRowSchema = Schema.Struct({
  at: Schema.NullOr(Schema.String),
  key: Schema.String,
  object: Schema.String,
});

const IndexStateRowSchema = Schema.Struct({
  indexdef: Schema.String,
  indisvalid: Schema.Boolean,
});

const ScanStatsRowSchema = Schema.Struct({
  retentionIdxScans: Schema.Int,
  tableSeqScans: Schema.Int,
});

const readScanStats = (sql: SqlClient) =>
  Effect.gen(function* () {
    yield* sql`SELECT pg_stat_force_next_flush()`;
    return yield* SqlSchema.findOne({
      Request: Schema.Void,
      Result: ScanStatsRowSchema,
      execute: () => sql`
        SELECT
          COALESCE(
            (SELECT seq_scan::int FROM pg_stat_user_tables WHERE relname = 'alchemy_domain_objects'),
            0
          ) AS "tableSeqScans",
          COALESCE(
            (SELECT idx_scan::int FROM pg_stat_user_indexes WHERE indexrelname = 'alchemy_domain_objects_retention'),
            0
          ) AS "retentionIdxScans"
      `,
    })(undefined);
  });

const explainPlan = (sql: SqlClient, statement: string) =>
  Effect.gen(function* () {
    const rows = yield* sql.unsafe<{ readonly "QUERY PLAN": unknown }>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement}`,
    );
    const first = rows[0];
    if (first === undefined) {
      return yield* Effect.die(new Error("EXPLAIN returned no rows"));
    }
    const parsed = yield* decodeExplainDocument(first["QUERY PLAN"]);
    const doc = parsed[0];
    if (doc === undefined) {
      return yield* Effect.die(new Error("EXPLAIN document was empty"));
    }

    return doc.Plan;
  });

describe.skipIf(postgresUrl.length === 0)("domain retention pruning on PostgreSQL", () => {
  it.live(
    "deletes the exact expired rows across all 9 prefixes, respects boundaries and guards, preserves non-expiring rows, and still sweeps legacy upgrade rows on subsequent runs",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* ObjectHost.migrate(sql);
          yield* ensurePostgresDomainRetentionIndex(sql);

          const now = yield* Clock.currentTimeMillis;
          const receiptsWindowMs = DOMAIN_RECEIPT_RETENTION_MS;
          const deliveriesWindowMs = DOMAIN_DELIVERY_RETENTION_MS;
          const cancelledWindowMs = DOMAIN_CANCELLED_RETENTION_MS;
          const rewritesWindowMs = DOMAIN_REWRITE_RETENTION_MS;
          // Use explicit windows slightly below real clock drift so `< cutoff` vs `>= cutoff` is deterministic
          const post = "Peal.PostAggregate/post_parity";
          const policy = "Peal.PostDispatchPolicy/post_parity";
          const snap = "Peal.PostMetricSnapshotAggregate/snap_parity";
          const busySnap = "Peal.PostMetricSnapshotAggregate/snap_busy";
          const analyticsView = "Peal.WorkspaceAnalyticsViewV1/ws_parity";
          const adsView = "Peal.WorkspaceAdsView/ws_parity";
          const postsView = "Peal.WorkspacePostsView/ws_parity";

          const seedRows: ReadonlyArray<{
            readonly at: number | null;
            readonly key: string;
            readonly object: string;
            readonly value: string;
          }> = [
            // Expired rows (MUST be deleted on run 1)
            {
              at: now - receiptsWindowMs - 60_000,
              key: "receipt:expired",
              object: post,
              value: '{"ok":true}',
            },
            {
              at: now - receiptsWindowMs - 60_000,
              key: "decided:expired",
              object: post,
              value: '{"ok":true}',
            },
            {
              at: now - deliveriesWindowMs - 60_000,
              key: "seen:expired",
              object: policy,
              value: "true",
            },
            {
              at: now - cancelledWindowMs - 60_000,
              key: "scheduled:cancelled_expired",
              object: post,
              value: JSON.stringify("cancelled"),
            },
            {
              at: now - rewritesWindowMs - 60_000,
              key: "rw:done_expired",
              object: snap,
              value: '{"status":{"done":true}}',
            },
            {
              at: now - rewritesWindowMs - 60_000,
              key: "revised:settled_expired|src_1",
              object: analyticsView,
              value: '{"at":1}',
            },
            // Legacy upgrade rows (MUST be deleted on run 1)
            {
              at: now - 60_000,
              key: "entry:000000000001",
              object: analyticsView,
              value: '{"state":{}}',
            },
            {
              at: now - 60_000,
              key: "in:000000000001",
              object: analyticsView,
              value: '{"delivery":{}}',
            },
            {
              at: now - 60_000,
              key: "in:000000000001",
              object: adsView,
              value: '{"delivery":{}}',
            },
            {
              at: now - 60_000,
              key: "rev:AdAccount/ad_1|000000000001",
              object: adsView,
              value: "{}",
            },

            // Fresh rows within retention window (MUST be preserved)
            {
              at: now - receiptsWindowMs + 60_000,
              key: "receipt:fresh",
              object: post,
              value: '{"ok":true}',
            },
            {
              at: now - receiptsWindowMs + 60_000,
              key: "decided:fresh",
              object: post,
              value: '{"ok":true}',
            },
            {
              at: now - deliveriesWindowMs + 60_000,
              key: "seen:fresh",
              object: policy,
              value: "true",
            },
            {
              at: now - cancelledWindowMs + 60_000,
              key: "scheduled:cancelled_fresh",
              object: post,
              value: JSON.stringify("cancelled"),
            },
            {
              at: now - rewritesWindowMs + 60_000,
              key: "rw:done_fresh",
              object: snap,
              value: '{"status":{"done":true}}',
            },
            {
              at: now - rewritesWindowMs + 60_000,
              key: "revised:fresh|src_1",
              object: analyticsView,
              value: '{"at":1}',
            },

            // NULL timestamp rows (MUST be backfilled, NOT deleted prematurely on run 1)
            { at: null, key: "receipt:null_at", object: post, value: '{"ok":true}' },
            {
              at: null,
              key: "scheduled:cancelled_null_at",
              object: post,
              value: JSON.stringify("cancelled"),
            },
            { at: null, key: "entry:null_at", object: analyticsView, value: '{"state":{}}' },

            // Guarded rows (MUST be preserved even though `at` is very old)
            {
              at: 1,
              key: "scheduled:active_old",
              object: post,
              value: JSON.stringify("job_token_active"),
            },
            {
              at: 1,
              key: "rw:incomplete_old",
              object: snap,
              value: '{"status":{"done":false}}',
            },
            { at: now, key: "rw-job", object: busySnap, value: '{"id":"in_flight"}' },
            {
              at: 1,
              key: "rw:blocked_old",
              object: busySnap,
              value: '{"status":{"done":true}}',
            },
            {
              at: now,
              key: "rev-wait:busy_old|src_busy",
              object: analyticsView,
              value: '{"at":1}',
            },
            {
              at: 1,
              key: "revised:busy_old|src_busy",
              object: analyticsView,
              value: '{"at":1}',
            },
            {
              at: 1,
              key: "in:000000000001",
              object: postsView,
              value: '{"delivery":{}}',
            },
            {
              at: 1,
              key: "rev:Post/p1|000000000001",
              object: postsView,
              value: "{}",
            },
            {
              at: 1,
              key: "entry:non_view_aggregate",
              object: post,
              value: '{"keep":true}',
            },

            // Non-expiring & adjacent-key rows (MUST NEVER be deleted)
            { at: 1, key: "snapshot", object: analyticsView, value: '{"state":{}}' },
            { at: 1, key: "state", object: post, value: '{"status":"draft"}' },
            { at: 1, key: "meta", object: post, value: '{"v":1}' },
            { at: 1, key: "event:000000000001", object: post, value: '{"_tag":"PostCreated"}' },
            { at: 1, key: "~alarm", object: post, value: "9999999999999" },
            { at: 1, key: "cb:0001", object: post, value: '{"due":1}' },
            { at: 1, key: "receipt", object: post, value: '{"no_colon":true}' },
            { at: 1, key: "receipt;semicolon", object: post, value: '{"past_range":true}' },
            { at: 1, key: "seen;semicolon", object: policy, value: '{"past_range":true}' },
          ];

          for (const row of seedRows) {
            yield* sql`
              INSERT INTO alchemy_domain_objects (object, key, value, at)
              VALUES (${row.object}, ${row.key}, ${row.value}, ${row.at})
            `;
          }

          const first = yield* prunePostgresDomainRetentionOnce(sql);
          expect(first.receiptsPruned).toBe(2);
          expect(first.deliveriesPruned).toBe(1);
          expect(first.cancelledPruned).toBe(1);
          expect(first.rewritesPruned).toBe(2);
          expect(first.viewEntriesPruned).toBe(4);
          expect(first.totalPruned).toBe(10);

          const remainingAfterFirst = yield* SqlSchema.findAll({
            Request: Schema.Void,
            Result: KeyRowSchema,
            execute: () => sql`
              SELECT object, key, at::text AS at
              FROM alchemy_domain_objects
              ORDER BY object, key
            `,
          })(undefined);

          const remainingKeys = new Set(
            remainingAfterFirst.map((row) => `${row.object}|${row.key}`),
          );

          // Deleted rows are gone
          for (const gone of [
            `${post}|receipt:expired`,
            `${post}|decided:expired`,
            `${policy}|seen:expired`,
            `${post}|scheduled:cancelled_expired`,
            `${snap}|rw:done_expired`,
            `${analyticsView}|revised:settled_expired|src_1`,
            `${analyticsView}|entry:000000000001`,
            `${analyticsView}|in:000000000001`,
            `${adsView}|in:000000000001`,
            `${adsView}|rev:AdAccount/ad_1|000000000001`,
          ]) {
            expect(remainingKeys.has(gone)).toBe(false);
          }

          // Preserved rows are still intact
          for (const kept of [
            `${post}|receipt:fresh`,
            `${post}|decided:fresh`,
            `${policy}|seen:fresh`,
            `${post}|scheduled:cancelled_fresh`,
            `${snap}|rw:done_fresh`,
            `${analyticsView}|revised:fresh|src_1`,
            `${post}|receipt:null_at`,
            `${post}|scheduled:cancelled_null_at`,
            `${analyticsView}|entry:null_at`,
            `${post}|scheduled:active_old`,
            `${snap}|rw:incomplete_old`,
            `${busySnap}|rw-job`,
            `${busySnap}|rw:blocked_old`,
            `${analyticsView}|rev-wait:busy_old|src_busy`,
            `${analyticsView}|revised:busy_old|src_busy`,
            `${postsView}|in:000000000001`,
            `${postsView}|rev:Post/p1|000000000001`,
            `${post}|entry:non_view_aggregate`,
            `${analyticsView}|snapshot`,
            `${post}|state`,
            `${post}|meta`,
            `${post}|event:000000000001`,
            `${post}|~alarm`,
            `${post}|cb:0001`,
            `${post}|receipt`,
            `${post}|receipt;semicolon`,
            `${policy}|seen;semicolon`,
          ]) {
            expect(remainingKeys.has(kept)).toBe(true);
          }

          // NULL timestamps were backfilled
          const backfilled = remainingAfterFirst.filter((row) =>
            ["receipt:null_at", "scheduled:cancelled_null_at", "entry:null_at"].includes(row.key),
          );
          expect(backfilled).toHaveLength(3);
          for (const row of backfilled) {
            expect(row.at).not.toBeNull();
          }

          // Simulate late/restored legacy rows + ensure backfilled `entry:null_at` is swept on next run
          yield* Effect.sleep("5 millis");
          const olderAt = (yield* Clock.currentTimeMillis) - 1_000;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            VALUES
              (${analyticsView}, 'entry:late_upgrade', '{"state":{}}', ${olderAt}),
              (${analyticsView}, 'in:late_upgrade', '{"delivery":{}}', ${olderAt}),
              (${adsView}, 'rev:AdAccount/ad_late|000000000001', '{}', ${olderAt})
          `;

          const second = yield* prunePostgresDomainRetentionOnce(sql);
          // 3 late legacy rows + the 1 previously NULL-backfilled `entry:null_at`
          expect(second.viewEntriesPruned).toBe(4);
          expect(second.totalPruned).toBe(4);
        }).pipe(Effect.provide(sqlLayer), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "uses alchemy_domain_objects_retention with zero Seq Scans across all 9 prefixes on boot and hourly sweeps",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 1);

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* ObjectHost.migrate(sql);

          const now = yield* Clock.currentTimeMillis;
          // Seed 45k realistic rows: events, WorkspacePostsView in:, snapshots, 8-29d receipts,
          // fresh seen:, and old active scheduled: rows.
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.PostAggregate/post_' || (i / 5),
              'event:' || lpad((i % 5)::text, 12, '0'),
              repeat('e', 300),
              ${now - 180 * 86_400_000} + i
            FROM generate_series(1, 30000) AS i
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.WorkspacePostsView/ws_' || (i % 40),
              'in:' || lpad(i::text, 12, '0'),
              repeat('i', 300),
              ${now - 180 * 86_400_000} + i
            FROM generate_series(1, 8000) AS i
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.PostAggregate/post_' || i,
              'receipt:' || md5(i::text),
              '{"ok":true}',
              ${now} - (8 + (i % 20)) * 86400000::bigint
            FROM generate_series(1, 5000) AS i
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.PostDispatchPolicy/p_' || i,
              'seen:' || md5(i::text),
              'true',
              ${now} - (1 + (i % 5)) * 86400000::bigint
            FROM generate_series(1, 1000) AS i
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.PostAggregate/post_sched_' || i,
              'scheduled:' || md5(i::text),
              '"active_job"',
              ${now - 20 * 86_400_000}
            FROM generate_series(1, 1000) AS i
          `;

          yield* ensurePostgresDomainRetentionIndex(sql);
          yield* sql`VACUUM ANALYZE alchemy_domain_objects`;

          const statsBefore = yield* readScanStats(sql);
          const bootSweep = yield* prunePostgresDomainRetentionOnce(sql);
          const hourlySweep = yield* prunePostgresDomainRetentionOnce(sql);
          const statsAfter = yield* readScanStats(sql);

          expect(bootSweep.totalPruned).toBe(0);
          expect(hourlySweep.totalPruned).toBe(0);
          // Zero sequential scans on alchemy_domain_objects across both sweeps
          expect(statsAfter.tableSeqScans).toBe(statsBefore.tableSeqScans);
          // Each sweep uses alchemy_domain_objects_retention for all 9 prefixes
          expect(
            statsAfter.retentionIdxScans - statsBefore.retentionIdxScans,
          ).toBeGreaterThanOrEqual(18);

          // Verify EXPLAIN (ANALYZE, BUFFERS) plans under forced generic plans for all 9 prefixes
          const cutoff30d = now - DOMAIN_RECEIPT_RETENTION_MS;
          const cutoff7d = now - DOMAIN_DELIVERY_RETENTION_MS;
          const queries: ReadonlyArray<{ readonly label: string; readonly sql: string }> = [
            {
              label: "receipt:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(cutoff30d)} AND split_part(key, ':', 1) = 'receipt' AND key >= 'receipt:' AND key < 'receipt;' LIMIT 1000`,
            },
            {
              label: "decided:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(cutoff30d)} AND split_part(key, ':', 1) = 'decided' AND key >= 'decided:' AND key < 'decided;' LIMIT 1000`,
            },
            {
              label: "seen:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(cutoff7d)} AND split_part(key, ':', 1) = 'seen' AND key >= 'seen:' AND key < 'seen;' LIMIT 1000`,
            },
            {
              label: "scheduled:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(cutoff7d)} AND split_part(key, ':', 1) = 'scheduled' AND key >= 'scheduled:' AND key < 'scheduled;' AND value = '"cancelled"' LIMIT 1000`,
            },
            {
              label: "rw:",
              sql: `SELECT o.object, o.key FROM alchemy_domain_objects AS o WHERE o.at < ${String(cutoff7d)} AND split_part(o.key, ':', 1) = 'rw' AND o.key >= 'rw:' AND o.key < 'rw;' AND o.value LIKE '%"done":true%' AND NOT EXISTS (SELECT 1 FROM alchemy_domain_objects AS j WHERE j.object = o.object AND j.key = 'rw-job') LIMIT 1000`,
            },
            {
              label: "revised:",
              sql: `SELECT o.object, o.key FROM alchemy_domain_objects AS o WHERE o.at < ${String(cutoff7d)} AND split_part(o.key, ':', 1) = 'revised' AND o.key >= 'revised:' AND o.key < 'revised;' AND NOT EXISTS (SELECT 1 FROM alchemy_domain_objects AS w WHERE w.object = o.object AND w.key = 'rev-wait:' || substring(o.key FROM 9)) LIMIT 1000`,
            },
            {
              label: "entry:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(now)} AND split_part(key, ':', 1) = 'entry' AND key >= 'entry:' AND key < 'entry;' AND object ~ '^Peal\\.\\w+View(V\\d+)?/' LIMIT 1000`,
            },
            {
              label: "in:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(now)} AND split_part(key, ':', 1) = 'in' AND key >= 'in:' AND key < 'in;' AND object ~ '^Peal\\.Workspace(Ads|(Organic)?Analytics)View(V\\d+)?/' LIMIT 1000`,
            },
            {
              label: "rev:",
              sql: `SELECT object, key FROM alchemy_domain_objects WHERE at < ${String(now)} AND split_part(key, ':', 1) = 'rev' AND key >= 'rev:' AND key < 'rev;' AND object ~ '^Peal\\.Workspace(Ads|(Organic)?Analytics)View(V\\d+)?/' LIMIT 1000`,
            },
          ];

          for (const query of queries) {
            const plan = yield* explainPlan(sql, query.sql);
            const nodes = collectPlanNodes(plan);
            const seqScans = nodes.filter((node) => node["Node Type"] === "Seq Scan");
            expect(seqScans, `${query.label} must not Seq Scan`).toHaveLength(0);
            const usesRetentionIndex = nodes.some(
              (node) => node["Index Name"] === "alchemy_domain_objects_retention",
            );
            expect(
              usesRetentionIndex,
              `${query.label} must use alchemy_domain_objects_retention`,
            ).toBe(true);
            const buffers = (plan["Shared Hit Blocks"] ?? 0) + (plan["Shared Read Blocks"] ?? 0);
            expect(buffers, `${query.label} empty sweep must stay in index pages`).toBeLessThan(20);
          }
        }).pipe(Effect.provide(sqlLayer), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "creates alchemy_domain_objects_retention concurrently alongside active writers and self-heals an invalid index left by an interrupted build",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 6);

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* ObjectHost.migrate(sql);

          const now = yield* Clock.currentTimeMillis;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            SELECT
              'Peal.PostAggregate/post_conc_' || (i / 4),
              'event:' || lpad((i % 4)::text, 12, '0'),
              repeat('c', 300),
              ${now} - i
            FROM generate_series(1, 30000) AS i
          `;

          // Drive continuous concurrent writers while CREATE INDEX CONCURRENTLY runs
          const stopWriters = yield* Ref.make(false);
          const writesCompleted = yield* Ref.make(0);
          const writerFiber = yield* Effect.forkChild(
            Effect.gen(function* () {
              let seq = 0;
              while (!(yield* Ref.get(stopWriters))) {
                seq += 1;
                yield* sql`
                  INSERT INTO alchemy_domain_objects (object, key, value, at)
                  VALUES (
                    ${`Peal.PostAggregate/concurrent_${String(seq % 32)}`},
                    ${`receipt:live_${String(seq)}`},
                    '{"ok":true}',
                    ${now}
                  )
                  ON CONFLICT (object, key) DO UPDATE
                  SET value = excluded.value, at = excluded.at
                `;
                yield* Ref.update(writesCompleted, (count) => count + 1);
              }
            }),
          );

          yield* ensurePostgresDomainRetentionIndex(sql);
          yield* Ref.set(stopWriters, true);
          yield* Fiber.join(writerFiber);

          const completedWrites = yield* Ref.get(writesCompleted);
          expect(completedWrites).toBeGreaterThan(0);

          const readIndexState = SqlSchema.findOneOption({
            Request: Schema.Void,
            Result: IndexStateRowSchema,
            execute: () => sql`
              SELECT
                i.indisvalid AS indisvalid,
                pg_get_indexdef(i.indexrelid) AS indexdef
              FROM pg_index AS i
              WHERE i.indexrelid = to_regclass('alchemy_domain_objects_retention')
            `,
          });

          const created = yield* readIndexState(undefined);
          expect(created._tag).toBe("Some");
          if (created._tag === "Some") {
            expect(created.value.indisvalid).toBe(true);
            expect(created.value.indexdef).toContain("split_part(key, ':'::text, 1), at");
          }

          // Simulate a crashed/interrupted concurrent index build leaving an INVALID index:
          // creating a UNIQUE index concurrently over a constant expression fails on >1 row
          // and leaves `alchemy_domain_objects_retention` in pg_index with indisvalid = false.
          yield* sql`DROP INDEX CONCURRENTLY alchemy_domain_objects_retention`;
          const failedUniqueBuild = yield* Effect.exit(
            sql`CREATE UNIQUE INDEX CONCURRENTLY alchemy_domain_objects_retention ON alchemy_domain_objects ((1))`,
          );
          expect(failedUniqueBuild._tag).toBe("Failure");

          const broken = yield* readIndexState(undefined);
          expect(broken._tag).toBe("Some");
          if (broken._tag === "Some") {
            expect(broken.value.indisvalid).toBe(false);
          }

          // Calling ensurePostgresDomainRetentionIndex must drop the invalid index and rebuild it validly
          yield* ensurePostgresDomainRetentionIndex(sql);

          const healed = yield* readIndexState(undefined);
          expect(healed._tag).toBe("Some");
          if (healed._tag === "Some") {
            expect(healed.value.indisvalid).toBe(true);
            expect(healed.value.indexdef).toContain("split_part(key, ':'::text, 1), at");
          }
        }).pipe(Effect.provide(sqlLayer), Effect.scoped);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "boots PostgresDomainPlatformLayer without waiting for an open snapshot transaction, skips duplicate concurrent builds via advisory lock, and finishes building once the snapshot closes",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const appSqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 4);
        const blockerSqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 1);

        // Pre-migrate an existing table + alarm/callback indexes (matching an upgraded server)
        // so only `alchemy_domain_objects_retention` is missing at boot.
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* ObjectHost.migrate(sql);
          yield* sql`
            CREATE INDEX IF NOT EXISTS alchemy_domain_objects_alarms
            ON alchemy_domain_objects (object)
            WHERE key = '~alarm'
          `;
          yield* sql`
            CREATE INDEX IF NOT EXISTS alchemy_domain_objects_callbacks
            ON alchemy_domain_objects (object)
            WHERE key >= 'cb:' AND key < 'cb;'
          `;
          yield* sql`
            INSERT INTO alchemy_domain_objects (object, key, value, at)
            VALUES ('Peal.PostAggregate/post_snap', 'receipt:r1', '{"ok":true}', 1)
          `;
        }).pipe(Effect.provide(appSqlLayer), Effect.scoped);

        const snapshotOpened = yield* Deferred.make<void, SqlError.SqlError>();
        const releaseSnapshot = yield* Deferred.make<void>();

        // Verify advisory-lock serialization directly: when another session holds the
        // retention-index session lock, ensurePostgresDomainRetentionIndex skips cleanly.
        yield* Effect.gen(function* () {
          const blockerSql = yield* SqlClient;
          const blockerConn = yield* blockerSql.reserve;
          const onBlocker = <A, E>(query: Effect.Effect<A, E>) =>
            query.pipe(Effect.provideService(blockerSql.transactionService, [blockerConn, 0]));
          yield* Effect.acquireUseRelease(
            onBlocker(
              blockerSql`SELECT pg_advisory_lock(hashtextextended('alchemy_domain_objects_retention', 0))`,
            ),
            () =>
              Effect.gen(function* () {
                const sql = yield* SqlClient;
                yield* ensurePostgresDomainRetentionIndex(sql);
                const existsRow = yield* SqlSchema.findOne({
                  Request: Schema.Void,
                  Result: Schema.Struct({ present: Schema.Boolean }),
                  execute: () =>
                    sql`SELECT (to_regclass('alchemy_domain_objects_retention') IS NOT NULL) AS present`,
                })(undefined);
                expect(existsRow.present).toBe(false);
              }).pipe(Effect.scoped, Effect.provide(appSqlLayer)),
            () =>
              onBlocker(
                blockerSql`SELECT pg_advisory_unlock(hashtextextended('alchemy_domain_objects_retention', 0))`,
              ).pipe(Effect.ignore),
          );
        }).pipe(Effect.scoped, Effect.provide(blockerSqlLayer));

        // Hold an open REPEATABLE READ snapshot (like a concurrent pg_dump) that blocks
        // CREATE INDEX CONCURRENTLY until the transaction finishes.
        const blockerFiber = yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
              yield* sql`SELECT count(*) FROM alchemy_domain_objects`;
              yield* Deferred.succeed(snapshotOpened, undefined);
              yield* Deferred.await(releaseSnapshot);
            }),
          );
        }).pipe(
          Effect.scoped,
          Effect.provide(blockerSqlLayer),
          Effect.onError((cause) => Deferred.failCause(snapshotOpened, cause)),
          Effect.forkChild,
        );

        yield* Deferred.await(snapshotOpened);

        const platformLayer = PostgresDomainPlatformLayer.pipe(Layer.provideMerge(appSqlLayer));

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;

          // Wait briefly for the background index fiber forked during boot to start
          // CREATE INDEX CONCURRENTLY (blocked behind the open snapshot).
          const readProgress = SqlSchema.findOneOption({
            Request: Schema.Void,
            Result: Schema.Struct({ building: Schema.Boolean }),
            execute: () => sql`
              SELECT EXISTS (
                SELECT 1
                FROM pg_stat_progress_create_index AS p
                WHERE p.relid = to_regclass('alchemy_domain_objects')
              ) AS building
            `,
          });
          let building = false;
          for (let attempt = 0; attempt < 100 && !building; attempt += 1) {
            const progress = yield* readProgress(undefined);
            building = progress._tag === "Some" && progress.value.building;
            if (!building) {
              yield* Effect.sleep("25 millis");
            }
          }
          expect(building).toBe(true);

          // A second concurrent call (e.g. a second booting instance) returns cleanly without
          // blocking or deadlocking because the index is already building / lock is held.
          yield* ensurePostgresDomainRetentionIndex(sql);

          // Release the snapshot so the background CREATE INDEX CONCURRENTLY can finish.
          yield* Deferred.succeed(releaseSnapshot, undefined);
          yield* Fiber.join(blockerFiber);

          const readIndexState = SqlSchema.findOneOption({
            Request: Schema.Void,
            Result: IndexStateRowSchema,
            execute: () => sql`
              SELECT
                i.indisvalid AS indisvalid,
                pg_get_indexdef(i.indexrelid) AS indexdef
              FROM pg_index AS i
              WHERE i.indexrelid = to_regclass('alchemy_domain_objects_retention')
            `,
          });
          let valid = false;
          for (let attempt = 0; attempt < 200 && !valid; attempt += 1) {
            const state = yield* readIndexState(undefined);
            valid = state._tag === "Some" && state.value.indisvalid;
            if (!valid) {
              yield* Effect.sleep("25 millis");
            }
          }
          expect(valid).toBe(true);
        }).pipe(
          Effect.scoped,
          Effect.provide(platformLayer),
          Effect.ensuring(Deferred.succeed(releaseSnapshot, undefined)),
        );
      }).pipe(Effect.scoped),
    60_000,
  );
});
