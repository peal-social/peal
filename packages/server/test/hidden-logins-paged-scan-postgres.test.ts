import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type {
  EncryptedOAuthTokenRecord,
  TokenRefCursor,
  TokenRefRecord,
} from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const ExplainRowSchema = Schema.Array(Schema.Struct({ "QUERY PLAN": Schema.String }));

const makeToken = (
  workspaceId: string,
  accountKind: "ad" | "social",
  accountRefId: string,
): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: `cipher_${accountRefId}`,
  accountKind,
  accountRefId,
  expiresAtMs: null,
  externalAccountId: `ext_${accountRefId}`,
  handle: `@${accountRefId}`,
  loginCustomerId: null,
  platform: accountKind === "ad" ? "meta" : "x",
  refreshTokenCiphertext: null,
  scopes: "tweet.read",
  serviceUrl: null,
  workspaceId,
  xAnalyticsOptIn: false,
});

describe.skipIf(postgresUrl.length === 0)("listTokenRefsPage in PostgreSQL 18", () => {
  it.live(
    "paginates in (workspace_id, account_kind, account_ref_id) keyset order, projects 4 columns, and uses idx_peal_oauth_tokens_ws_kind",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl), 2);
        const storeLayer = OperationalStorePostgres.pipe(Layer.provide(sqlLayer));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const sql = yield* SqlClient;

          // Seed out of sorted order so keyset ordering is genuinely exercised.
          const seeded: readonly EncryptedOAuthTokenRecord[] = [
            makeToken("ws_c", "social", "soc_c_2"),
            makeToken("ws_a", "social", "soc_a_2"),
            makeToken("ws_b", "ad", "ad_b_1"),
            makeToken("ws_a", "ad", "ad_a_1"),
            makeToken("ws_a", "social", "soc_a_1"),
            makeToken("ws_c", "social", "soc_c_1"),
            makeToken("ws_b", "social", "soc_b_1"),
          ];
          for (const token of seeded) {
            yield* store.saveEncryptedToken(token);
          }

          // Paginate with limit = 2 across 4 pages (2 + 2 + 2 + 1).
          const collected: TokenRefRecord[] = [];
          let cursor: TokenRefCursor | undefined;
          let pageCount = 0;

          for (;;) {
            const page = yield* store.listTokenRefsPage(cursor, 2);
            pageCount += 1;
            collected.push(...page);
            if (page.length < 2) {
              break;
            }
            const last = page[page.length - 1];
            if (last === undefined) {
              break;
            }
            cursor = {
              accountKind: last.accountKind,
              accountRefId: last.accountRefId,
              workspaceId: last.workspaceId,
            };
          }

          expect(pageCount).toBe(4);
          expect(collected).toEqual([
            {
              accessTokenCiphertext: "cipher_ad_a_1",
              accountKind: "ad",
              accountRefId: "ad_a_1",
              workspaceId: "ws_a",
            },
            {
              accessTokenCiphertext: "cipher_soc_a_1",
              accountKind: "social",
              accountRefId: "soc_a_1",
              workspaceId: "ws_a",
            },
            {
              accessTokenCiphertext: "cipher_soc_a_2",
              accountKind: "social",
              accountRefId: "soc_a_2",
              workspaceId: "ws_a",
            },
            {
              accessTokenCiphertext: "cipher_ad_b_1",
              accountKind: "ad",
              accountRefId: "ad_b_1",
              workspaceId: "ws_b",
            },
            {
              accessTokenCiphertext: "cipher_soc_b_1",
              accountKind: "social",
              accountRefId: "soc_b_1",
              workspaceId: "ws_b",
            },
            {
              accessTokenCiphertext: "cipher_soc_c_1",
              accountKind: "social",
              accountRefId: "soc_c_1",
              workspaceId: "ws_c",
            },
            {
              accessTokenCiphertext: "cipher_soc_c_2",
              accountKind: "social",
              accountRefId: "soc_c_2",
              workspaceId: "ws_c",
            },
          ]);

          // Verify exact 4 projected keys on every returned object.
          for (const row of collected) {
            expect(Object.keys(row).toSorted()).toEqual([
              "accessTokenCiphertext",
              "accountKind",
              "accountRefId",
              "workspaceId",
            ]);
          }

          // Verify EXPLAIN uses idx_peal_oauth_tokens_ws_kind (disable seqscan for small test table).
          const explainPlans = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* sql`SET LOCAL enable_seqscan = off`;
              const firstPageRaw = yield* sql`
                EXPLAIN (FORMAT TEXT)
                SELECT workspace_id, account_ref_id, account_kind, access_token_ciphertext
                FROM peal_oauth_tokens
                ORDER BY workspace_id ASC, account_kind ASC, account_ref_id ASC
                LIMIT 1000
              `;
              const nextPageRaw = yield* sql`
                EXPLAIN (FORMAT TEXT)
                SELECT workspace_id, account_ref_id, account_kind, access_token_ciphertext
                FROM peal_oauth_tokens
                WHERE (workspace_id, account_kind, account_ref_id) > ('ws_a', 'social', 'soc_a_1')
                ORDER BY workspace_id ASC, account_kind ASC, account_ref_id ASC
                LIMIT 1000
              `;

              return {
                firstPage: Schema.decodeUnknownSync(ExplainRowSchema)(firstPageRaw)
                  .map((r) => r["QUERY PLAN"])
                  .join("\n"),
                nextPage: Schema.decodeUnknownSync(ExplainRowSchema)(nextPageRaw)
                  .map((r) => r["QUERY PLAN"])
                  .join("\n"),
              };
            }),
          );

          expect(explainPlans.firstPage).toContain("idx_peal_oauth_tokens_ws_kind");
          expect(explainPlans.firstPage).toContain("Incremental Sort");
          expect(explainPlans.nextPage).toContain("idx_peal_oauth_tokens_ws_kind");
          expect(explainPlans.nextPage).toContain("Index Cond:");
        }).pipe(Effect.provide([sqlLayer, storeLayer]));
      }).pipe(Effect.scoped),
    30_000,
  );
});
