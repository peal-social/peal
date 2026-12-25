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

const INDEX = "idx_peal_workspace_billing_scale";
const PlanRows = Schema.Array(Schema.Struct({ "QUERY PLAN": Schema.String }));
const RegclassRows = Schema.Array(Schema.Struct({ rel: Schema.NullOr(Schema.String) }));

describe.skipIf(postgresUrl.length === 0)("Scale billing subscriptions index in PostgreSQL", () => {
  it.live("scans peal_workspace_billing via idx_peal_workspace_billing_scale", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const store = yield* OperationalStore;

          // Seed 2,000 non-Scale rows (free, agency, and ineligible scale rows) plus 2 eligible Scale rows.
          yield* sql`
            INSERT INTO peal_workspace_billing (
              workspace_id,
              tier,
              billing_enabled,
              stripe_subscription_id
            )
            SELECT
              'ws_non_scale_' || n,
              CASE
                WHEN n = 1 THEN 'scale'
                WHEN n = 2 THEN 'scale'
                WHEN n % 3 = 0 THEN 'agency'
                ELSE 'free'
              END,
              CASE WHEN n = 1 THEN false ELSE true END,
              CASE
                WHEN n = 1 THEN 'sub_disabled_scale'
                WHEN n = 2 THEN NULL
                WHEN n % 3 = 0 THEN 'sub_agency_' || n
                ELSE NULL
              END
            FROM generate_series(1, 2000) AS n
          `;
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: "cus_scale_1",
            stripeSubscriptionId: "sub_scale_1",
            tier: "scale",
            workspaceId: "ws_scale_1",
          });
          yield* store.upsertWorkspaceBilling({
            billingEnabled: true,
            byoXAppConfigured: false,
            stripeCustomerId: "cus_scale_2",
            stripeSubscriptionId: "sub_scale_2",
            tier: "scale",
            workspaceId: "ws_scale_2",
          });
          yield* sql`
            INSERT INTO peal_oauth_tokens (
              account_ref_id,
              workspace_id,
              account_kind,
              platform,
              external_account_id,
              handle,
              access_token_ciphertext,
              scopes,
              paused
            )
            VALUES
              ('soc_1', 'ws_scale_1', 'social', 'bluesky', 'did:plc:1', '@one.example', 'ct', 'atproto', false),
              ('soc_2', 'ws_scale_1', 'social', 'bluesky', 'did:plc:2', '@two.example', 'ct', 'atproto', false),
              ('soc_3', 'ws_scale_1', 'social', 'bluesky', 'did:plc:3', '@three.example', 'ct', 'atproto', true),
              ('ad_1', 'ws_scale_1', 'ad', 'meta', 'act_1', 'Ads 1', 'ct', 'ads_read', false)
          `;

          yield* sql.unsafe("VACUUM ANALYZE peal_workspace_billing");
          yield* sql.unsafe("VACUUM ANALYZE peal_oauth_tokens");

          const subscriptions = yield* store.listScaleSubscriptions;
          expect(
            subscriptions.toSorted((a, b) => a.workspaceId.localeCompare(b.workspaceId)),
          ).toEqual([
            {
              connectedAccounts: 2,
              stripeSubscriptionId: "sub_scale_1",
              workspaceId: "ws_scale_1",
            },
            {
              connectedAccounts: 0,
              stripeSubscriptionId: "sub_scale_2",
              workspaceId: "ws_scale_2",
            },
          ]);

          const plan = yield* sql`
            EXPLAIN (ANALYZE, BUFFERS)
            SELECT b.workspace_id, b.stripe_subscription_id,
              COUNT(t.account_ref_id)::int AS connected_accounts
            FROM peal_workspace_billing b
            LEFT JOIN peal_oauth_tokens t
              ON t.workspace_id = b.workspace_id AND t.account_kind = 'social' AND NOT t.paused
            WHERE b.tier = 'scale' AND b.billing_enabled AND b.stripe_subscription_id IS NOT NULL
            GROUP BY b.workspace_id, b.stripe_subscription_id
          `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PlanRows)));
          const planText = plan.map((row) => row["QUERY PLAN"]).join("\n");

          expect(planText).toContain(INDEX);
          expect(planText).not.toContain("Seq Scan on peal_workspace_billing");
        }).pipe(Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))]));
      }),
    ),
  );

  it.live(
    "creates idx_peal_workspace_billing_scale on boot when upgrading an existing database",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient;

            // Bootstrap a migrated database, then drop the new index to simulate an existing install.
            yield* ensureOperationalTables(sql);
            yield* sql.unsafe(`DROP INDEX IF EXISTS ${INDEX}`);

            const before = yield* sql`SELECT to_regclass(${INDEX})::text AS rel`.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(RegclassRows)),
            );
            expect(before[0]?.rel).toBeNull();

            // Re-running boot DDL must detect the missing index and recreate it.
            yield* ensureOperationalTables(sql);

            const after = yield* sql`SELECT to_regclass(${INDEX})::text AS rel`.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(RegclassRows)),
            );
            expect(after[0]?.rel).toBe(INDEX);

            // A subsequent boot check stays idempotent and keeps the index intact.
            yield* ensureOperationalTables(sql);

            const steady = yield* sql`SELECT to_regclass(${INDEX})::text AS rel`.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(RegclassRows)),
            );
            expect(steady[0]?.rel).toBe(INDEX);
          }).pipe(Effect.provide(sqlLayer));
        }),
      ),
  );
});
