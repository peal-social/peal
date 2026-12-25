import { describe, expect, test } from "bun:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { EncryptedOAuthTokenRecord } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

describe.skipIf(!postgresUrl)(
  "PostgreSQL 18 live integration: listExpiringTokens server-group SQL parity",
  () => {
    test("matches OperationalStoreMemory for all, platforms (including NULL service_url), and independent servers", async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const dbUrl = yield* ownDatabase;
            const pgLayer = OperationalStorePostgres.pipe(
              Layer.provide(makePostgresSqlLayer(Redacted.make(dbUrl), 2)),
            );

            const nowMs = yield* Clock.currentTimeMillis;
            const withinMs = 7 * 24 * 60 * 60 * 1000;
            const fixtures: readonly EncryptedOAuthTokenRecord[] = [
              {
                accessTokenCiphertext: "v1:pg.null",
                accountKind: "social",
                accountRefId: "pg_tok_null_url",
                expiresAtMs: nowMs + 60_000,
                externalAccountId: "ext_null",
                handle: "@null_url",
                loginCustomerId: null,
                platform: "youtube",
                refreshTokenCiphertext: "v1:pg.null.ref",
                scopes: "https://www.googleapis.com/auth/youtube.upload",
                serviceUrl: null,
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.entryway",
                accountKind: "social",
                accountRefId: "pg_tok_bsky_entryway",
                expiresAtMs: nowMs + 60_000,
                externalAccountId: "did:plc:entryway",
                handle: "@entryway.bsky.social",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: "v1:pg.entryway.ref",
                scopes: "atproto.app-password",
                serviceUrl: "https://bsky.social",
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.hosted",
                accountKind: "social",
                accountRefId: "pg_tok_bsky_hosted",
                expiresAtMs: nowMs + 60_000,
                externalAccountId: "did:plc:hosted",
                handle: "@hosted.bsky.social",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: "v1:pg.hosted.ref",
                scopes: "atproto.app-password",
                serviceUrl: "https://morel.us-east.host.bsky.network",
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.custom",
                accountKind: "social",
                accountRefId: "pg_tok_custom_pds",
                expiresAtMs: nowMs + 60_000,
                externalAccountId: "did:plc:custom",
                handle: "@custom.northstar.example",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: "v1:pg.custom.ref",
                scopes: "atproto.app-password",
                serviceUrl: "https://pds.northstar.example",
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.http",
                accountKind: "social",
                accountRefId: "pg_tok_http_fake_hosted",
                expiresAtMs: nowMs + 60_000,
                externalAccountId: "did:plc:http",
                handle: "@http.northstar.example",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: "v1:pg.http.ref",
                scopes: "atproto.app-password",
                serviceUrl: "http://fake.host.bsky.network",
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.never",
                accountKind: "social",
                accountRefId: "pg_tok_never_expires",
                expiresAtMs: null,
                externalAccountId: "ext_never",
                handle: "@never",
                loginCustomerId: null,
                platform: "youtube",
                refreshTokenCiphertext: null,
                scopes: "",
                serviceUrl: null,
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
              {
                accessTokenCiphertext: "v1:pg.future",
                accountKind: "social",
                accountRefId: "pg_tok_far_future",
                expiresAtMs: nowMs + 30 * 24 * 60 * 60 * 1000,
                externalAccountId: "did:plc:future",
                handle: "@future.northstar.example",
                loginCustomerId: null,
                platform: "bluesky",
                refreshTokenCiphertext: "v1:pg.future.ref",
                scopes: "atproto.app-password",
                serviceUrl: "https://pds.northstar.example",
                workspaceId: "ws_pg_servers",
                xAnalyticsOptIn: false,
              },
            ];

            const sortIds = (rows: readonly EncryptedOAuthTokenRecord[]) =>
              rows.map((r) => r.accountRefId).toSorted();

            const queryStore = Effect.gen(function* () {
              const store = yield* OperationalStore;
              for (const row of fixtures) {
                yield* store.saveEncryptedToken(row);
              }

              const allRows = yield* store.listExpiringTokens(withinMs, "all");
              const defaultRows = yield* store.listExpiringTokens(withinMs);
              const independentRows = yield* store.listExpiringTokens(withinMs, "independent");
              const platformRows = yield* store.listExpiringTokens(withinMs, "platforms");

              return {
                all: sortIds(allRows),
                defaultAll: sortIds(defaultRows),
                independent: sortIds(independentRows),
                platforms: sortIds(platformRows),
              };
            });

            const pgResult = yield* queryStore.pipe(Effect.provide(pgLayer));
            const memResult = yield* queryStore.pipe(Effect.provide(OperationalStoreMemory));

            expect(pgResult).toEqual(memResult);
            expect(pgResult.platforms).toEqual([
              "pg_tok_bsky_entryway",
              "pg_tok_bsky_hosted",
              "pg_tok_null_url",
            ]);
            expect(pgResult.independent).toEqual(["pg_tok_custom_pds", "pg_tok_http_fake_hosted"]);
          }),
        ),
      );
    });
  },
);
