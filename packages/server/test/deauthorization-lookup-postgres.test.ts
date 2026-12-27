import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import {
  OperationalStore,
  OperationalStorePostgres,
  ensureOperationalTables,
} from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const WANTED = "a".repeat(64);
const INDEX = "idx_peal_audit_events_deauthorized";
const PlanRows = Schema.Array(Schema.Struct({ "QUERY PLAN": Schema.String }));

describe.skipIf(postgresUrl.length === 0)("deauthorizations in PostgreSQL", () => {
  it.live("are found behind any number of audit events, through an index an update adds", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const store = yield* OperationalStore;
          const record = (
            id: string,
            {
              action,
              asidHash,
              workspaceId,
            }: { readonly action: string; readonly asidHash: string; readonly workspaceId: string },
          ) =>
            store.recordAuditEvent({
              action,
              actorId: "system:facebook-compliance",
              actorKind: "system",
              actorLabel: "Meta Compliance Callback",
              category: "connections",
              createdAtIso: "2026-01-01T00:00:00.000Z",
              id,
              ipAddress: "facebook-callback",
              metadataJson: JSON.stringify({
                accountKind: "social",
                action: "deauthorize",
                asidHash,
                platform: "facebook",
                provider: "facebook",
              }),
              targetId: `soc_${id}`,
              workspaceId,
            });

          // What an install holds before it is updated: no index, and metadata of any kind.
          yield* sql.unsafe(`DROP INDEX ${INDEX}`);
          yield* record("one", {
            action: "compliance.meta.deauthorized",
            asidHash: WANTED,
            workspaceId: "ws_one",
          });
          yield* record("two", {
            action: "compliance.meta.deauthorized",
            asidHash: WANTED,
            workspaceId: "ws_two",
          });
          yield* record("other_person", {
            action: "compliance.meta.deauthorized",
            asidHash: "b".repeat(64),
            workspaceId: "ws_one",
          });
          yield* record("other_app", {
            action: "compliance.threads.deauthorized",
            asidHash: WANTED,
            workspaceId: "ws_one",
          });
          yield* record("other_action", {
            action: "compliance.meta.data_deletion",
            asidHash: WANTED,
            workspaceId: "ws_one",
          });
          yield* sql`
            INSERT INTO peal_audit_events (id, workspace_id, actor_id, action, target_id, metadata_json)
            SELECT 'later_' || n, 'ws_one', 'system', 'webhook.post.published', 'post', 'not json'
            FROM generate_series(1, 5000) AS n
          `;
          yield* ensureOperationalTables(sql);
          yield* sql`ANALYZE peal_audit_events`;

          const found = yield* store.listDeauthorizations("compliance.meta.deauthorized", WANTED);
          expect(found.map(({ targetId }) => targetId).toSorted()).toEqual(["soc_one", "soc_two"]);
          expect(found.map(({ workspaceId }) => workspaceId).toSorted()).toEqual([
            "ws_one",
            "ws_two",
          ]);

          const plan = yield* sql`
            EXPLAIN SELECT * FROM peal_audit_events
            WHERE action IN ('compliance.meta.deauthorized', 'compliance.threads.deauthorized')
              AND substring(metadata_json FROM '"asidHash":"([^"]+)"') = ${WANTED}
              AND action = ${"compliance.meta.deauthorized"}
          `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PlanRows)));
          expect(plan.map((row) => row["QUERY PLAN"]).join("\n")).toContain(INDEX);
        }).pipe(Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))]));
      }),
    ),
  );
});
