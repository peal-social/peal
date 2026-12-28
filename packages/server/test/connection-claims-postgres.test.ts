import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type { EncryptedOAuthTokenRecord } from "../src/db/OperationalStore.ts";
import {
  CONNECT_SESSION_CLAIM_MS,
  OperationalStore,
  OperationalStorePostgres,
  ensureOperationalTables,
} from "../src/db/OperationalStore.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const uniqueId = (prefix: string): string =>
  `${prefix}_${globalThis.crypto.randomUUID().replaceAll("-", "")}`;

const tokenRecord = (
  workspaceId: string,
  {
    externalAccountId,
    overrides = {},
  }: {
    readonly externalAccountId: string;
    readonly overrides?: Partial<EncryptedOAuthTokenRecord>;
  },
): EncryptedOAuthTokenRecord => ({
  accessTokenCiphertext: uniqueId("access"),
  accountKind: "social",
  accountRefId: uniqueId("soc"),
  expiresAtMs: null,
  externalAccountId,
  handle: `@${externalAccountId}`,
  loginCustomerId: null,
  platform: "x",
  refreshTokenCiphertext: null,
  scopes: "tweet.read",
  serviceUrl: null,
  workspaceId,
  xAnalyticsOptIn: false,
  ...overrides,
});

const PARALLEL = 8;

const inParallel = <A, E, R>(run: (index: number) => Effect.Effect<A, E, R>) =>
  Effect.forEach(
    Array.from({ length: PARALLEL }, (_, index) => index),
    run,
    { concurrency: "unbounded" },
  );

const withStore = <A, E>(
  effect: Effect.Effect<A, E, OperationalStore | SqlClient>,
): Effect.Effect<A, unknown> =>
  Effect.suspend(() => {
    const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl), PARALLEL);

    return effect.pipe(
      Effect.provide([sqlLayer, OperationalStorePostgres.pipe(Layer.provide(sqlLayer))]),
    );
  });

const ColumnRows = Schema.Array(Schema.Struct({ column_name: Schema.String }));

describe.skipIf(postgresUrl.length === 0)("connection claims in PostgreSQL", () => {
  it.live("remembers a token alert only for as long as it is asked about", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const alertKey = uniqueId("refresh-refused");
        const isRecent = (withinMs: number) => store.hasRecentTokenAlert({ alertKey, withinMs });

        const beforeRecording = yield* isRecent(60_000);
        expect(beforeRecording).toBe(false);
        yield* store.recordTokenAlertIfNew({
          accountRefId: uniqueId("soc"),
          alertKey,
          cooldownMs: 60_000,
          workspaceId: uniqueId("ws_alert"),
        });
        const afterRecording = yield* isRecent(60_000);
        const outsideWindow = yield* isRecent(0);
        expect(afterRecording).toBe(true);
        expect(outsideWindow).toBe(false);
      }),
    ),
  );

  it.live("lets only as many new accounts in as the limit allows", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_claim_limit");
        const outcomes = yield* inParallel((index) =>
          store.connectEncryptedToken(
            tokenRecord(workspaceId, { externalAccountId: `ext_${String(index)}` }),
            3,
          ),
        );

        expect(outcomes.filter(({ _tag }) => _tag === "Connected")).toHaveLength(3);
        const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
        expect(connected).toBe(3);

        // A full workspace still reconnects an account it already has, and ads have no limit.
        const [kept] = yield* store.listWorkspaceTokens(workspaceId, "social");
        const reconnected = yield* store.connectEncryptedToken(
          tokenRecord(workspaceId, { externalAccountId: kept?.externalAccountId ?? "none" }),
          3,
        );
        expect(reconnected).toMatchObject({
          _tag: "Connected",
          previous: { accountRefId: kept?.accountRefId },
          record: { accountRefId: kept?.accountRefId },
        });
        const ad = yield* store.connectEncryptedToken(
          tokenRecord(workspaceId, {
            externalAccountId: "act_1",
            overrides: { accountKind: "ad", platform: "meta" },
          }),
          null,
        );
        expect(ad._tag).toBe("Connected");
      }),
    ),
  );

  it.live("keeps one row per account when it is connected several times at once", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_claim_same");
        const outcomes = yield* inParallel(() =>
          store.connectEncryptedToken(
            tokenRecord(workspaceId, { externalAccountId: "same" }),
            null,
          ),
        );
        const ids = new Set(
          outcomes.map((outcome) =>
            outcome._tag === "Connected" ? outcome.record.accountRefId : "limit",
          ),
        );

        expect(ids.size).toBe(1);
        const connected = yield* store.countWorkspaceTokens(workspaceId, "social");
        expect(connected).toBe(1);
      }),
    ),
  );

  it.live("keeps the X analytics choice when an account reconnects or refreshes", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_claim_opt_in");
        const first = tokenRecord(workspaceId, {
          externalAccountId: "ext",
          overrides: { oauthClientId: "app_a" },
        });
        yield* store.connectEncryptedToken(first, null);
        yield* store.updateTokenXAnalyticsOptIn({
          workspaceId,
          accountRefId: first.accountRefId,
          enabled: true,
        });
        yield* store.connectEncryptedToken(
          tokenRecord(workspaceId, { externalAccountId: "ext" }),
          null,
        );
        const reconnected = yield* store.getEncryptedToken(first.accountRefId);
        expect(reconnected).toMatchObject({ oauthClientId: "app_a", xAnalyticsOptIn: true });

        const replaced = yield* store.replaceEncryptedToken({
          ...first,
          accessTokenCiphertext: "rotated",
          expiresAtMs: 1_800_000_000_000,
        });
        expect(replaced).toBe(true);
        const after = yield* store.getEncryptedToken(first.accountRefId);
        expect(after).toMatchObject({
          accessTokenCiphertext: "rotated",
          expiresAtMs: 1_800_000_000_000,
          xAnalyticsOptIn: true,
        });
      }),
    ),
  );

  it.live("never writes a token over a deleted, changed or foreign row", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const workspaceId = uniqueId("ws_replace");
        const row = tokenRecord(workspaceId, { externalAccountId: "ext" });
        yield* store.saveEncryptedToken(row);
        const next = { ...row, accessTokenCiphertext: "next" };

        const staleWrite = yield* store.replaceEncryptedToken(next, "stale");
        expect(staleWrite).toBe(false);
        const foreignWrite = yield* store.replaceEncryptedToken({
          ...next,
          workspaceId: uniqueId("ws_other"),
        });
        expect(foreignWrite).toBe(false);
        const currentWrite = yield* store.replaceEncryptedToken(next, row.accessTokenCiphertext);
        expect(currentWrite).toBe(true);

        yield* store.deleteEncryptedToken({
          workspaceId,
          accountRefId: row.accountRefId,
          expectedAccessTokenCiphertext: row.accessTokenCiphertext,
        });
        const afterStaleDelete = yield* store.getEncryptedToken(row.accountRefId);
        expect(afterStaleDelete?.accessTokenCiphertext).toBe("next");
        yield* store.deleteEncryptedToken({
          workspaceId,
          accountRefId: row.accountRefId,
          expectedAccessTokenCiphertext: "next",
        });
        const lateWrite = yield* store.replaceEncryptedToken(next);
        expect(lateWrite).toBe(false);
        const afterDelete = yield* store.getEncryptedToken(row.accountRefId);
        expect(afterDelete).toBeNull();
      }),
    ),
  );

  it.live("gives a connect session and an OAuth state to one caller", () =>
    withStore(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const workspaceId = uniqueId("ws_session");
        const saveSession = (expiresAtMs: number) => {
          const tokenHash = uniqueId("hash");

          return store
            .saveVisitorToken({
              expiresAtMs,
              kind: "connect",
              metadataJson: "{}",
              resourceId: tokenHash,
              revoked: false,
              tokenHash,
              workspaceId,
            })
            .pipe(Effect.as(tokenHash));
        };
        const live = yield* saveSession(nowMs + 60_000);
        const claims = yield* inParallel(() => store.claimConnectSession(live));
        const taken = claims.filter((claim) => claim !== null);
        expect(taken).toHaveLength(1);

        yield* store.releaseConnectSession(live, taken[0] ?? 0);
        const claimedAgain = yield* store.claimConnectSession(live);
        expect(claimedAgain).not.toBeNull();
        yield* store.releaseConnectSession(live, claimedAgain ?? 0);
        yield* store.revokeVisitorTokenByResource(workspaceId, "connect", live);
        const claimedAfterRevoke = yield* store.claimConnectSession(live);
        expect(claimedAfterRevoke).toBeNull();
        const claimedExpired = yield* saveSession(nowMs - 1000).pipe(
          Effect.flatMap(store.claimConnectSession),
        );
        expect(claimedExpired).toBeNull();

        const state = uniqueId("ost");
        yield* store.saveOAuthState({
          codeVerifier: "verifier",
          connectTokenHash: null,
          expiresAtMs: nowMs + 60_000,
          initiatedByUserId: "usr_initiator",
          kind: "social",
          provider: "x",
          redirectAfter: "https://app.peal.example",
          state,
          workspaceId,
        });
        const consumed = yield* inParallel(() =>
          store.consumeOAuthState(state, { kind: "social", provider: "x" }),
        );
        expect(consumed.filter((row) => row !== null)).toMatchObject([
          { initiatedByUserId: "usr_initiator", state },
        ]);
      }),
    ),
  );

  it.live("hands a session over once its claim has lapsed, and only then", () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        const store = yield* OperationalStore;
        const nowMs = yield* Clock.currentTimeMillis;
        const tokenHash = uniqueId("hash");
        const claimedAgo = (ageMs: number) =>
          sql`
            UPDATE peal_visitor_tokens
            SET claimed_at = ${DateTime.formatIso(DateTime.makeUnsafe(nowMs - ageMs))}::timestamptz
            WHERE token_hash = ${tokenHash}
          `;
        yield* store.saveVisitorToken({
          expiresAtMs: nowMs + 60_000,
          kind: "connect",
          metadataJson: "{}",
          resourceId: tokenHash,
          revoked: false,
          tokenHash,
          workspaceId: uniqueId("ws_session"),
        });

        yield* claimedAgo(CONNECT_SESSION_CLAIM_MS - 30_000);
        const whileHeld = yield* store.claimConnectSession(tokenHash);
        expect(whileHeld).toBeNull();

        yield* claimedAgo(CONNECT_SESSION_CLAIM_MS);
        const takeovers = yield* inParallel(() => store.claimConnectSession(tokenHash));
        expect(takeovers.filter((claim) => claim !== null)).toHaveLength(1);

        // The caller whose claim lapsed cannot give away the new one.
        yield* store.releaseConnectSession(tokenHash, nowMs - CONNECT_SESSION_CLAIM_MS);
        const afterStaleRelease = yield* store.claimConnectSession(tokenHash);
        expect(afterStaleRelease).toBeNull();
      }),
    ),
  );

  it.live("adds the new columns to an existing install and reads its old rows", () =>
    withStore(
      Effect.gen(function* () {
        const sql = yield* SqlClient;
        const store = yield* OperationalStore;
        const schemaName = uniqueId("upgrade");
        const state = uniqueId("ost_old");

        // One connection, so the older schema is only visible here.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`CREATE SCHEMA ${sql(schemaName)}`;
            yield* sql`SELECT set_config('search_path', ${schemaName}, true)`;
            yield* ensureOperationalTables(sql);
            yield* sql`ALTER TABLE peal_oauth_states DROP COLUMN initiated_by_user_id`;
            yield* sql`ALTER TABLE peal_visitor_tokens DROP COLUMN claimed_at`;
            yield* sql`
              INSERT INTO peal_oauth_states (
                state, workspace_id, kind, provider, code_verifier, redirect_after, expires_at
              )
              VALUES (
                ${state}, 'ws_old', 'social', 'x', 'verifier', 'https://app.peal.example',
                now() + interval '10 minutes'
              )
            `;

            yield* ensureOperationalTables(sql);

            const columns = yield* sql`
              SELECT column_name FROM information_schema.columns
              WHERE table_schema = ${schemaName}
                AND column_name IN ('initiated_by_user_id', 'claimed_at')
            `;
            expect(
              Schema.decodeUnknownSync(ColumnRows)(columns)
                .map((row) => row.column_name)
                .toSorted(),
            ).toEqual(["claimed_at", "initiated_by_user_id"]);
            const oldState = yield* store.peekOAuthState(state);
            expect(oldState).toMatchObject({
              initiatedByUserId: null,
              workspaceId: "ws_old",
            });
            yield* sql`DROP SCHEMA ${sql(schemaName)} CASCADE`;
          }),
        );
      }),
    ),
  );
});
