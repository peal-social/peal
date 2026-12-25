import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { PgSafeInt } from "../src/db/PlatformStoreDdl.ts";
import { listLostErasures } from "../src/runtime/DomainObjectOwnership.ts";
import {
  PostgresDomainPlatformLayer,
  makePostgresSqlLayer,
} from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const LegacyAllowanceRowSchema = Schema.Struct({
  active_accounts: PgSafeInt,
  free_allowance_taken: Schema.Boolean,
  paused_accounts: PgSafeInt,
  tier: Schema.Literals(["agency", "free", "pro", "scale", "selfHosted"]),
  workspace_id: Schema.String,
});

const LegacyLostErasureRowSchema = Schema.Struct({
  workspace_id: Schema.String,
});

const PlanRowsSchema = Schema.Array(Schema.Struct({ "QUERY PLAN": Schema.String }));

describe.skipIf(postgresUrl.length === 0)(
  "PostgreSQL 18 live integration: hot scan query rewrites",
  () => {
    test("listAccountAllowances matches legacy correlated subquery across billing, ownership, and token edge cases", async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const databaseUrl = yield* ownDatabase;
            const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

            yield* Effect.gen(function* () {
              const sql = yield* SqlClient;
              const store = yield* OperationalStore;

              // Empty database must return no allowances.
              const emptyAllowances = yield* store.listAccountAllowances;
              expect(emptyAllowances).toEqual([]);

              const insertMembership = (
                workspaceId: string,
                userId: string,
                role: "owner" | "editor",
                createdAtIso: string,
              ) => sql`
                INSERT INTO peal_workspace_memberships (
                  workspace_id, user_id, role, email, name, created_at
                ) VALUES (
                  ${workspaceId}, ${userId}, ${role}, ${`${userId}@peal.example`}, ${userId}, ${createdAtIso}::timestamptz
                )
              `;

              const insertBilling = (
                workspaceId: string,
                tier: "free" | "pro" | "agency" | "scale",
                billingEnabled: boolean,
                stripeSubscriptionId: string | null = null,
              ) => sql`
                INSERT INTO peal_workspace_billing (
                  workspace_id, tier, billing_enabled, byo_x_app_configured, stripe_subscription_id
                ) VALUES (
                  ${workspaceId}, ${tier}, ${billingEnabled}, false, ${stripeSubscriptionId}
                )
              `;

              const insertToken = (
                accountRefId: string,
                workspaceId: string,
                accountKind: "social" | "ad",
                paused: boolean,
              ) => sql`
                INSERT INTO peal_oauth_tokens (
                  account_ref_id, workspace_id, account_kind, platform, external_account_id,
                  handle, access_token_ciphertext, scopes, paused
                ) VALUES (
                  ${accountRefId}, ${workspaceId}, ${accountKind},
                  ${accountKind === "ad" ? "meta" : "linkedin"},
                  ${`ext_${accountRefId}`}, ${`@${accountRefId}`}, 'v1:synthetic', '', ${paused}
                )
              `;

              // Founder A:
              // - ws_a_free_empty: oldest free workspace (t=01), ZERO social tokens (still consumes free allowance!)
              // - ws_a_free_second: second free workspace (t=02), active + paused social tokens -> freeAllowanceTaken = true
              // - ws_a_pro_active: paid pro workspace (t=03), active subscription -> freeAllowanceTaken = true
              // - ws_a_cancelled_free: downgraded/cancelled workspace back on free (t=04) -> freeAllowanceTaken = true
              yield* insertBilling("ws_a_free_empty", "free", true, null);
              yield* insertMembership("ws_a_free_empty", "usr_a", "owner", "2026-01-01T00:00:00Z");

              yield* insertBilling("ws_a_free_second", "free", true, null);
              yield* insertMembership("ws_a_free_second", "usr_a", "owner", "2026-01-02T00:00:00Z");
              yield* insertToken("tok_a2_1", "ws_a_free_second", "social", false);
              yield* insertToken("tok_a2_2", "ws_a_free_second", "social", true);
              yield* insertToken("tok_a2_ad", "ws_a_free_second", "ad", false);

              yield* insertBilling("ws_a_pro_active", "pro", true, "sub_a_pro");
              yield* insertMembership("ws_a_pro_active", "usr_a", "owner", "2026-01-03T00:00:00Z");
              yield* insertToken("tok_a3_1", "ws_a_pro_active", "social", false);

              yield* insertBilling("ws_a_cancelled_free", "free", true, null);
              yield* insertMembership(
                "ws_a_cancelled_free",
                "usr_a",
                "owner",
                "2026-01-04T00:00:00Z",
              );
              yield* insertToken("tok_a4_1", "ws_a_cancelled_free", "social", false);
              yield* insertToken("tok_a4_2", "ws_a_cancelled_free", "social", false);

              // Founder B: oldest workspace is paid (pro), second is free -> NEITHER has freeAllowanceTaken.
              yield* insertBilling("ws_b_pro_oldest", "pro", true, "sub_b_pro");
              yield* insertMembership("ws_b_pro_oldest", "usr_b", "owner", "2026-01-01T00:00:00Z");
              yield* insertToken("tok_b1_1", "ws_b_pro_oldest", "social", false);

              yield* insertBilling("ws_b_free_second", "free", true, null);
              yield* insertMembership("ws_b_free_second", "usr_b", "owner", "2026-01-02T00:00:00Z");
              yield* insertToken("tok_b2_1", "ws_b_free_second", "social", false);

              // Founder C invited A as co-owner later; A's older free workspace must NOT affect C's workspace.
              yield* insertBilling("ws_c_coowned", "free", true, null);
              yield* insertMembership("ws_c_coowned", "usr_c", "owner", "2026-01-05T00:00:00Z");
              yield* insertMembership("ws_c_coowned", "usr_a", "owner", "2026-01-06T00:00:00Z");
              yield* insertToken("tok_c1_1", "ws_c_coowned", "social", false);

              // Same-timestamp tie-breaking: usr_tie_1 < usr_tie_2 is founder; ws_tie_1 < ws_tie_2 keeps free allowance.
              yield* insertBilling("ws_tie_1", "free", true, null);
              yield* insertMembership("ws_tie_1", "usr_tie_2", "owner", "2026-02-01T00:00:00Z");
              yield* insertMembership("ws_tie_1", "usr_tie_1", "owner", "2026-02-01T00:00:00Z");
              yield* insertToken("tok_t1_1", "ws_tie_1", "social", false);

              yield* insertBilling("ws_tie_2", "free", true, null);
              yield* insertMembership("ws_tie_2", "usr_tie_1", "owner", "2026-02-01T00:00:00Z");
              yield* insertToken("tok_t2_1", "ws_tie_2", "social", false);

              // Workspace with no owner membership (editor only) and workspace with no memberships at all.
              yield* insertBilling("ws_no_owner", "free", true, null);
              yield* insertMembership("ws_no_owner", "usr_a", "editor", "2026-01-01T00:00:00Z");
              yield* insertToken("tok_no_owner", "ws_no_owner", "social", false);

              yield* insertBilling("ws_orphan", "scale", true, "sub_orphan");
              yield* insertToken("tok_orphan", "ws_orphan", "social", true);

              // Excluded rows: billing_enabled = false, and ad-only workspace.
              yield* insertBilling("ws_disabled", "free", false, null);
              yield* insertMembership("ws_disabled", "usr_a", "owner", "2026-01-01T00:00:00Z");
              yield* insertToken("tok_disabled", "ws_disabled", "social", false);

              yield* insertBilling("ws_ads_only", "agency", true, "sub_ads");
              yield* insertMembership("ws_ads_only", "usr_a", "owner", "2026-01-01T00:00:00Z");
              yield* insertToken("tok_ads_only", "ws_ads_only", "ad", false);

              const actual = (yield* store.listAccountAllowances).toSorted((left, right) =>
                left.workspaceId.localeCompare(right.workspaceId),
              );

              const legacyRows = yield* SqlSchema.findAll({
                Request: Schema.Void,
                Result: LegacyAllowanceRowSchema,
                execute: () => sql`
                  SELECT b.workspace_id, b.tier,
                    COUNT(*) FILTER (WHERE NOT t.paused)::int AS active_accounts,
                    COUNT(*) FILTER (WHERE t.paused)::int AS paused_accounts,
                    EXISTS (
                      SELECT 1
                      FROM peal_workspace_memberships mine
                      INNER JOIN peal_workspace_memberships older
                        ON older.user_id = mine.user_id
                        AND older.role = 'owner'
                        AND (older.created_at, older.workspace_id) < (mine.created_at, mine.workspace_id)
                      INNER JOIN peal_workspace_billing older_billing
                        ON older_billing.workspace_id = older.workspace_id
                        AND older_billing.billing_enabled
                        AND older_billing.tier = 'free'
                      WHERE mine.workspace_id = b.workspace_id
                        AND mine.user_id = (
                          SELECT f.user_id FROM peal_workspace_memberships f
                          WHERE f.workspace_id = b.workspace_id AND f.role = 'owner'
                          ORDER BY f.created_at ASC, f.user_id ASC
                          LIMIT 1
                        )
                        AND older.user_id = (
                          SELECT f.user_id FROM peal_workspace_memberships f
                          WHERE f.workspace_id = older.workspace_id AND f.role = 'owner'
                          ORDER BY f.created_at ASC, f.user_id ASC
                          LIMIT 1
                        )
                    ) AS free_allowance_taken
                  FROM peal_workspace_billing b
                  INNER JOIN peal_oauth_tokens t
                    ON t.workspace_id = b.workspace_id AND t.account_kind = 'social'
                  WHERE b.billing_enabled
                  GROUP BY b.workspace_id, b.tier
                  ORDER BY b.workspace_id ASC
                `,
              })(undefined);

              const expected = legacyRows.map((row) => ({
                activeAccounts: Number(row.active_accounts),
                freeAllowanceTaken: row.free_allowance_taken,
                pausedAccounts: Number(row.paused_accounts),
                tier: row.tier,
                workspaceId: row.workspace_id,
              }));

              expect(actual).toEqual(expected);
              expect(
                Object.fromEntries(actual.map((row) => [row.workspaceId, row.freeAllowanceTaken])),
              ).toEqual({
                ws_a_cancelled_free: true,
                ws_a_free_second: true,
                ws_a_pro_active: true,
                ws_b_free_second: false,
                ws_b_pro_oldest: false,
                ws_c_coowned: false,
                ws_no_owner: false,
                ws_orphan: false,
                ws_tie_1: false,
                ws_tie_2: true,
              });
            }).pipe(
              Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))]),
            );
          }),
        ),
      );
    });

    test("listLostErasures matches legacy semantics and uses indexes on both alchemy_domain_objects and peal_scheduled_jobs", async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const databaseUrl = yield* ownDatabase;
            const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

            yield* Effect.gen(function* () {
              const sql = yield* SqlClient;
              yield* OperationalStore;

              const putObject = (object: string, key: string, value: string) => sql`
                INSERT INTO alchemy_domain_objects (object, key, value, at)
                VALUES (${object}, ${key}, ${value}, 1766000000000)
              `;

              // 1. Active workspace with operational rows (must NOT be returned).
              yield* putObject(
                "Peal.WorkspaceAggregate/ws_active",
                "meta",
                '{"state":{"_tag":"Active","name":"Active"},"version":2}',
              );
              yield* sql`
                INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                VALUES ('ws_active', 'free', true, false)
              `;

              // 2. Active workspace whose name embeds escaped "_tag":"Erased" and \u0000 (must NOT match or crash jsonb).
              yield* putObject(
                "Peal.WorkspaceAggregate/ws_tricky_name",
                "meta",
                '{"state":{"_tag":"Active","name":"Literal \\"_tag\\":\\"Erased\\" \\u0000"},"version":2}',
              );
              yield* sql`
                INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                VALUES ('ws_tricky_name', 'free', true, false)
              `;

              // 3. Erased workspace with NO leftover operational rows (must NOT be returned).
              yield* putObject(
                "Peal.WorkspaceAggregate/ws_erased_clean",
                "meta",
                '{"state":{"_tag":"Erased"},"version":5}',
              );

              // 4-7. Erased workspaces with leftover rows in each of the 4 operational tables (all MUST be returned).
              for (const ws of [
                "ws_lost_member",
                "ws_lost_token",
                "ws_lost_apikey",
                "ws_lost_billing",
              ]) {
                yield* putObject(
                  `Peal.WorkspaceAggregate/${ws}`,
                  "meta",
                  '{"state":{"_tag":"Erased"},"version":5}',
                );
              }
              yield* sql`
                INSERT INTO peal_workspace_memberships (workspace_id, user_id, role, email, name)
                VALUES ('ws_lost_member', 'usr_1', 'owner', 'u@peal.example', 'Owner')
              `;
              yield* sql`
                INSERT INTO peal_oauth_tokens (
                  account_ref_id, workspace_id, account_kind, platform, external_account_id,
                  handle, access_token_ciphertext, scopes
                ) VALUES (
                  'tok_lost', 'ws_lost_token', 'social', 'linkedin', 'ext_1', '@lost', 'v1:synthetic', ''
                )
              `;
              yield* sql`
                INSERT INTO peal_api_keys (
                  id, workspace_id, user_id, role, name, prefix, secret_hash, scopes_json
                ) VALUES (
                  'key_lost', 'ws_lost_apikey', 'usr_1', 'owner', 'Key', 'peal_sk_1', 'hash_lost', '[]'
                )
              `;
              yield* sql`
                INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                VALUES ('ws_lost_billing', 'free', true, false)
              `;

              // 8-9. Erased workspaces with pending or running erasure jobs (must NOT be returned).
              for (const [ws, status] of [
                ["ws_erasing_pending", "pending"],
                ["ws_erasing_running", "running"],
              ] as const) {
                yield* putObject(
                  `Peal.WorkspaceAggregate/${ws}`,
                  "meta",
                  '{"state":{"_tag":"Erased"},"version":5}',
                );
                yield* sql`
                  INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                  VALUES (${ws}, 'free', true, false)
                `;
                yield* sql`
                  INSERT INTO peal_scheduled_jobs (
                    id, workspace_id, kind, target_ref, payload_json, run_at, status
                  ) VALUES (
                    ${`job_${ws}`}, ${ws}, 'erasure', ${ws}, '{}', now(), ${status}
                  )
                `;
              }

              // 10. Erased workspace with completed erasure job + pending publishPost job (MUST be returned).
              yield* putObject(
                "Peal.WorkspaceAggregate/ws_lost_completed_job",
                "meta",
                '{"state":{"_tag":"Erased"},"version":5}',
              );
              yield* sql`
                INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                VALUES ('ws_lost_completed_job', 'free', true, false)
              `;
              yield* sql`
                INSERT INTO peal_scheduled_jobs (
                  id, workspace_id, kind, target_ref, payload_json, run_at, status
                ) VALUES
                  ('job_done_erasure', 'ws_lost_completed_job', 'erasure', 'ws_lost_completed_job', '{}', now(), 'completed'),
                  ('job_other_kind', 'ws_lost_completed_job', 'publishPost', 'post_1', '{}', now(), 'pending')
              `;

              // Populate large non-workspace domain rows and scheduled jobs to prove collation-matched index scans.
              yield* sql`
                INSERT INTO alchemy_domain_objects (object, key, value, at)
                SELECT
                  'Peal.PostAggregate/post_' || g,
                  'event:000000000001',
                  '{"event":{"_tag":"PostCreated","workspaceId":"ws_active"}}',
                  1766000000000
                FROM generate_series(1, 5000) AS g
              `;
              yield* sql`
                INSERT INTO peal_scheduled_jobs (
                  id, workspace_id, kind, target_ref, payload_json, run_at, status
                )
                SELECT
                  'job_bulk_' || g,
                  'ws_bulk_' || (g % 500),
                  'publishPost',
                  'post_' || g,
                  '{}',
                  now(),
                  'completed'
                FROM generate_series(1, 10000) AS g
              `;
              yield* putObject(
                "Peal.PostAggregate/ws_fake_post",
                "meta",
                '{"state":{"_tag":"Erased"},"version":1}',
              );
              yield* sql`
                INSERT INTO peal_workspace_billing (workspace_id, tier, billing_enabled, byo_x_app_configured)
                VALUES ('ws_fake_post', 'free', true, false)
              `;
              yield* sql`ANALYZE alchemy_domain_objects, peal_workspace_memberships, peal_oauth_tokens, peal_api_keys, peal_workspace_billing, peal_scheduled_jobs`;

              const actual = (yield* listLostErasures(sql)).toSorted();
              const legacyRows = yield* SqlSchema.findAll({
                Request: Schema.Void,
                Result: LegacyLostErasureRowSchema,
                execute: () => sql`
                  SELECT held.workspace_id FROM (
                    SELECT workspace_id FROM peal_workspace_memberships
                    UNION SELECT workspace_id FROM peal_oauth_tokens
                    UNION SELECT workspace_id FROM peal_api_keys
                    UNION SELECT workspace_id FROM peal_workspace_billing
                  ) AS held
                  WHERE EXISTS (
                    SELECT 1 FROM alchemy_domain_objects AS erased
                    WHERE erased.object = 'Peal.WorkspaceAggregate/' || held.workspace_id
                      AND erased.key = 'meta'
                      AND (
                        CASE WHEN erased.value LIKE '%"_tag":"Erased"%' ESCAPE '\\' THEN
                          regexp_replace(erased.value, '\\\\(u[0-9a-fA-F]{4}|.)', '?', 'g')::jsonb #>> '{state,_tag}'::text[]
                        END
                      ) IS NOT DISTINCT FROM 'Erased'
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM peal_scheduled_jobs AS job
                    WHERE job.workspace_id = held.workspace_id
                      AND job.kind = 'erasure'
                      AND job.status IN ('pending', 'running')
                  )
                `,
              })(undefined);
              const expected = legacyRows.map((row) => row.workspace_id).toSorted();

              expect(actual).toEqual(expected);
              expect(actual).toEqual([
                "ws_lost_apikey",
                "ws_lost_billing",
                "ws_lost_completed_job",
                "ws_lost_member",
                "ws_lost_token",
              ]);

              // Verify PostgreSQL uses indexes on both alchemy_domain_objects and peal_scheduled_jobs (no collation-induced Seq Scan).
              const explainRows = yield* sql`
                EXPLAIN (ANALYZE, BUFFERS)
                WITH erased_workspaces AS (
                  SELECT substr(object, ${"Peal.WorkspaceAggregate/".length + 1}::int) COLLATE "default" AS workspace_id
                  FROM alchemy_domain_objects
                  WHERE object >= ${"Peal.WorkspaceAggregate/"}
                    AND object < ${"Peal.WorkspaceAggregate0"}
                    AND key = 'meta'
                    AND (
                      CASE WHEN value LIKE '%"_tag":"Erased"%' ESCAPE '\\' THEN
                        regexp_replace(value, '\\\\(u[0-9a-fA-F]{4}|.)', '?', 'g')::jsonb #>> '{state,_tag}'::text[]
                      END
                    ) IS NOT DISTINCT FROM 'Erased'
                )
                SELECT erased.workspace_id
                FROM erased_workspaces AS erased
                WHERE (
                  EXISTS (SELECT 1 FROM peal_workspace_memberships AS row WHERE row.workspace_id = erased.workspace_id)
                  OR EXISTS (SELECT 1 FROM peal_oauth_tokens AS row WHERE row.workspace_id = erased.workspace_id)
                  OR EXISTS (SELECT 1 FROM peal_api_keys AS row WHERE row.workspace_id = erased.workspace_id)
                  OR EXISTS (SELECT 1 FROM peal_workspace_billing AS row WHERE row.workspace_id = erased.workspace_id)
                )
                AND NOT EXISTS (
                  SELECT 1 FROM peal_scheduled_jobs AS job
                  WHERE job.workspace_id = erased.workspace_id
                    AND job.kind = 'erasure'
                    AND job.status IN ('pending', 'running')
                )
              `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PlanRowsSchema)));

              const planText = explainRows.map((row) => row["QUERY PLAN"]).join("\n");
              expect(planText).not.toContain("Seq Scan on alchemy_domain_objects");
              expect(planText).not.toContain("Seq Scan on peal_scheduled_jobs");
              expect(planText).toContain("alchemy_domain_objects_pkey");
              expect(planText).toContain("idx_peal_scheduled_jobs_ws");
            }).pipe(
              Effect.provide([
                sqlLayer,
                OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
                PostgresDomainPlatformLayer.pipe(Layer.provide(sqlLayer)),
              ]),
            );
          }),
        ),
      );
    });
  },
);
