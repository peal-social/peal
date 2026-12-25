import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type { EncryptedOAuthTokenRecord } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const TARGET_USER = "meta_asid_target_1";
const INDEX = "idx_peal_oauth_tokens_provider_user";
const PlanRows = Schema.Array(Schema.Struct({ "QUERY PLAN": Schema.String }));

const makeToken = (
  overrides: Partial<EncryptedOAuthTokenRecord> &
    Pick<
      EncryptedOAuthTokenRecord,
      "accountKind" | "accountRefId" | "externalAccountId" | "platform" | "workspaceId"
    >,
): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: "synthetic_ciphertext",
  expiresAtMs: null,
  handle: "@northstar",
  loginCustomerId: null,
  providerUserId: null,
  refreshTokenCiphertext: null,
  scopes: "",
  serviceUrl: null,
  xAnalyticsOptIn: false,
  ...overrides,
});

describe.skipIf(postgresUrl.length === 0)(
  "Meta and Threads compliance lookup in PostgreSQL",
  () => {
    it.live(
      "uses idx_peal_oauth_tokens_provider_user and enforces Facebook, Meta Ads, and legacy Threads safeguards",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const databaseUrl = yield* ownDatabase;
            const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);

            yield* Effect.gen(function* () {
              const sql = yield* SqlClient;
              const store = yield* OperationalStore;

              // Populate 500 filler workspaces so the planner sees a realistic multi-tenant table.
              yield* sql`
              INSERT INTO peal_oauth_tokens (
                account_ref_id,
                workspace_id,
                account_kind,
                platform,
                external_account_id,
                provider_user_id,
                handle,
                access_token_ciphertext,
                scopes
              )
              SELECT
                'soc_filler_' || n,
                'ws_filler_' || n,
                'social',
                CASE WHEN n % 3 = 0 THEN 'threads' WHEN n % 2 = 0 THEN 'instagram' ELSE 'facebook' END,
                'ext_filler_' || n,
                'other_asid_' || n,
                '@filler_' || n,
                'synthetic_ciphertext',
                ''
              FROM generate_series(1, 500) AS n
            `;

              const fixtures: readonly EncryptedOAuthTokenRecord[] = [
                // Must match "facebook"
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_fb_match",
                  externalAccountId: "page_9001",
                  platform: "facebook",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_target_1",
                }),
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_ig_match",
                  externalAccountId: "ig_9002",
                  platform: "instagram",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_target_2",
                }),
                makeToken({
                  accountKind: "ad",
                  accountRefId: "ad_meta_match",
                  externalAccountId: "act_9003",
                  platform: "meta",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_target_3",
                }),
                // Must NOT match "facebook": Page/IG/Ad Account IDs are never App-Scoped User IDs
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_fb_null_provider_uid",
                  externalAccountId: TARGET_USER,
                  platform: "facebook",
                  providerUserId: null,
                  workspaceId: "ws_neg_1",
                }),
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_ig_blank_provider_uid",
                  externalAccountId: TARGET_USER,
                  platform: "instagram",
                  providerUserId: "",
                  workspaceId: "ws_neg_2",
                }),
                makeToken({
                  accountKind: "ad",
                  accountRefId: "ad_meta_null_provider_uid",
                  externalAccountId: TARGET_USER,
                  platform: "meta",
                  providerUserId: null,
                  workspaceId: "ws_neg_3",
                }),
                // Must NOT match either provider: non-Meta platforms
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_x_same_uid",
                  externalAccountId: TARGET_USER,
                  platform: "x",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_neg_4",
                }),
                makeToken({
                  accountKind: "ad",
                  accountRefId: "ad_google_same_uid",
                  externalAccountId: TARGET_USER,
                  platform: "google",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_neg_5",
                }),
                // Must match "threads"
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_threads_provider_uid",
                  externalAccountId: "th_ext_other",
                  platform: "threads",
                  providerUserId: TARGET_USER,
                  workspaceId: "ws_th_1",
                }),
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_threads_legacy_null",
                  externalAccountId: TARGET_USER,
                  platform: "threads",
                  providerUserId: null,
                  workspaceId: "ws_th_2",
                }),
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_threads_legacy_empty",
                  externalAccountId: TARGET_USER,
                  platform: "threads",
                  providerUserId: "",
                  workspaceId: "ws_th_3",
                }),
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_threads_legacy_spaces",
                  externalAccountId: TARGET_USER,
                  platform: "threads",
                  providerUserId: "   ",
                  workspaceId: "ws_th_4",
                }),
                // Must NOT match "threads": belongs to a different provider_user_id
                makeToken({
                  accountKind: "social",
                  accountRefId: "soc_threads_other_provider_uid",
                  externalAccountId: TARGET_USER,
                  platform: "threads",
                  providerUserId: "other_threads_user",
                  workspaceId: "ws_th_neg",
                }),
              ];

              for (const record of fixtures) {
                yield* store.saveEncryptedToken(record);
              }

              yield* sql.unsafe("VACUUM ANALYZE peal_oauth_tokens");

              const facebookMatches = yield* store.listMetaComplianceTokens(
                "facebook",
                TARGET_USER,
              );
              expect(facebookMatches.map((row) => row.accountRefId).toSorted()).toEqual([
                "ad_meta_match",
                "soc_fb_match",
                "soc_ig_match",
              ]);

              const threadsMatches = yield* store.listMetaComplianceTokens("threads", TARGET_USER);
              expect(threadsMatches.map((row) => row.accountRefId).toSorted()).toEqual([
                "soc_threads_legacy_empty",
                "soc_threads_legacy_null",
                "soc_threads_legacy_spaces",
                "soc_threads_provider_uid",
              ]);

              const emptyFacebook = yield* store.listMetaComplianceTokens("facebook", "");
              expect(emptyFacebook).toEqual([]);
              const emptyThreads = yield* store.listMetaComplianceTokens("threads", "   ");
              expect(emptyThreads).toEqual([]);

              const fbPlan = yield* sql`
              EXPLAIN (ANALYZE, BUFFERS)
              SELECT * FROM peal_oauth_tokens
              WHERE provider_user_id = ${TARGET_USER}
                AND (
                  (account_kind = 'social' AND platform IN ('facebook', 'instagram'))
                  OR (account_kind = 'ad' AND platform = 'meta')
                )
            `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PlanRows)));
              const fbPlanText = fbPlan.map((row) => row["QUERY PLAN"]).join("\n");
              expect(fbPlanText).toContain(INDEX);
              expect(fbPlanText).toMatch(/Index Scan|Bitmap Index Scan/u);

              const threadsPlan = yield* sql`
              EXPLAIN (ANALYZE, BUFFERS)
              SELECT * FROM peal_oauth_tokens
              WHERE provider_user_id = ${TARGET_USER}
                AND account_kind = 'social'
                AND platform = 'threads'
              UNION
              SELECT * FROM peal_oauth_tokens
              WHERE account_kind = 'social'
                AND platform = 'threads'
                AND (provider_user_id IS NULL OR btrim(provider_user_id) = '')
                AND external_account_id = ${TARGET_USER}
            `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(PlanRows)));
              const threadsPlanText = threadsPlan.map((row) => row["QUERY PLAN"]).join("\n");
              expect(threadsPlanText).toContain(INDEX);
              expect(threadsPlanText).toMatch(/Index Scan|Bitmap Index Scan/u);
            }).pipe(
              Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))]),
            );
          }),
        ),
    );
  },
);
