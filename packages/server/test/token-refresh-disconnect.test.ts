import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import { repairTikTokSiblingTokens } from "../src/http/oauth/tiktokAdvertisers.ts";
import { Mailer } from "../src/mail/Mailer.ts";
import { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { AccountRefreshLockStore, runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
} from "./connection-harness.ts";

const config = {
  googleAdsClientId: Option.some("gads_client"),
  googleAdsClientSecret: Option.some(Redacted.make("gads_secret_1234")),
  xClientId: Option.some("x_peal_client"),
  xClientSecret: Option.some(Redacted.make("x_peal_secret_1234")),
};

/** Deletes the account right after the refresh worker's last look at it, before it writes. */
const disconnectBeforeWrite = (refreshed: () => boolean) => {
  let reads = 0;

  return (base: OperationalStoreShape): OperationalStoreShape => ({
    ...base,
    getEncryptedToken: (accountRefId) =>
      base.getEncryptedToken(accountRefId).pipe(
        Effect.tap((row) => {
          if (!refreshed() || row === null) {
            return Effect.void;
          }
          reads += 1;

          return reads === 2
            ? base.deleteEncryptedToken({ workspaceId: row.workspaceId, accountRefId })
            : Effect.void;
        }),
      ),
  });
};

describe("refreshing a token while its account is disconnected", () => {
  it.live("does not bring back a social credential", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_social");
        let refreshes = 0;
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () => {
            refreshes += 1;

            return jsonReply({ access_token: "rotated", expires_in: 7200, refresh_token: "next" });
          },
          wrapStore: disconnectBeforeWrite(() => refreshes > 0),
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "refreshsocial", workspaceId });
          const accountId = yield* seedXAccount({
            accountId: "soc_x_refresh_race",
            expiresInMs: 60_000,
            oauthClientId: "x_peal_client",
            prefix: "refreshsocial",
            workspaceId,
          });
          yield* runtime.control.drain;

          const summary = yield* runTokenHealthOnce().pipe(
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );

          expect(refreshes).toBe(1);
          const store = yield* OperationalStore;
          const row = yield* store.getEncryptedToken(accountId);
          expect(row).toBeNull();
          expect(summary.refreshedCount).toBe(0);
          expect(summary.refreshFailedCount).toBe(0);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("counts a write that landed although its answer was lost", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_lost_answer");
        let writes = 0;
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () =>
            jsonReply({ access_token: "rotated", expires_in: 7200, refresh_token: "next" }),
          wrapStore: (base) => ({
            ...base,
            replaceEncryptedToken: (record, expected) =>
              base.replaceEncryptedToken(record, expected).pipe(
                Effect.flatMap((replaced) => {
                  writes += 1;

                  return writes === 1
                    ? Effect.fail(new OperationalStoreError({ reason: "connection reset" }))
                    : Effect.succeed(replaced);
                }),
              ),
          }),
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "refreshlost", workspaceId });
          const accountId = yield* seedXAccount({
            accountId: "soc_x_refresh_lost",
            expiresInMs: 60_000,
            oauthClientId: "x_peal_client",
            prefix: "refreshlost",
            workspaceId,
          });
          yield* runtime.control.drain;

          const summary = yield* runTokenHealthOnce().pipe(
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );

          expect(writes).toBe(2);
          expect(summary.refreshedCount).toBe(1);
          const vault = yield* TokenVault;
          const stored = yield* vault.getSocialCredential(accountId);
          expect(Redacted.value(stored.credentials.accessToken)).toBe("rotated");
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("does not bring back an ad credential", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_ads");
        let refreshes = 0;
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () => {
            refreshes += 1;

            return jsonReply({ access_token: "rotated", expires_in: 3600 });
          },
          wrapStore: disconnectBeforeWrite(() => refreshes > 0),
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "refreshads", workspaceId });
          yield* runtime.control.drain;
          const vault = yield* TokenVault;
          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeAdCredential({
            accountRefId: "ad_google_refresh_race",
            credentials: { accessToken: Redacted.make("old"), externalAccountId: "1234567890" },
            expiresAtMs: nowMs + 60_000,
            network: "google",
            refreshToken: Redacted.make("refresh"),
            workspaceId,
          });

          yield* runTokenHealthOnce().pipe(
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );

          expect(refreshes).toBe(1);
          const store = yield* OperationalStore;
          const row = yield* store.getEncryptedToken("ad_google_refresh_race");
          expect(row).toBeNull();
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("does not bring back a TikTok ad account that shares the new authorization", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_repair_tiktok");
        const accountRefId = "ad_tiktok_sibling_race";
        let disconnect: Effect.Effect<void> = Effect.void;
        const { sharedLayer } = yield* makeConnectionHarness({
          config,
          // TikTok answers 40105 for a token it no longer accepts.
          onOutbound: () =>
            Effect.suspend(() => disconnect).pipe(
              Effect.as(jsonReply({ code: 40_105, message: "Access token is invalid" })),
            ),
        });

        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const store = yield* OperationalStore;
          const publicHttp = yield* PublicHttp;
          disconnect = store.deleteEncryptedToken({ workspaceId, accountRefId }).pipe(Effect.orDie);
          yield* vault.storeAdCredential({
            accountRefId,
            credentials: { accessToken: Redacted.make("old"), externalAccountId: "7001" },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId,
          });

          const repaired = yield* repairTikTokSiblingTokens({
            accessToken: "new",
            advertiserIds: ["7001", "7002"],
            connectedAccountRefId: "ad_tiktok_just_connected",
            publicHttp,
            vault,
            workspaceId,
          });

          expect(repaired).toBe(0);
          const row = yield* store.getEncryptedToken(accountRefId);
          expect(row).toBeNull();
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});

/** What X answers once the person connects the same profile again somewhere else. */
const X_REVOKED_REPLY = jsonReply(
  { error: "invalid_request", error_description: "Value passed for the token was invalid." },
  400,
);

const scanOnce = runTokenHealthOnce().pipe(
  Effect.provideService(AccountRefreshLockStore, new Map()),
);

describe("a login the provider refused to renew", () => {
  it.live("is asked about once a day after it ended, and again once reconnected", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_refused");
        const windows: number[] = [];
        let isDayOver = false;
        let refreshes = 0;
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () => {
            refreshes += 1;

            return X_REVOKED_REPLY;
          },
          wrapStore: (base) => ({
            ...base,
            hasRecentTokenAlert: (request) => {
              windows.push(request.withinMs);

              return isDayOver ? Effect.succeed(false) : base.hasRecentTokenAlert(request);
            },
          }),
        });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const vault = yield* TokenVault;
          yield* seedConnectionWorkspace({ prefix: "refused", workspaceId });
          const accountId = yield* seedXAccount({
            accountId: "soc_x_refused",
            expiresInMs: -60_000,
            oauthClientId: "x_peal_client",
            prefix: "refused",
            workspaceId,
          });
          yield* runtime.control.drain;

          const first = yield* scanOnce;
          const second = yield* scanOnce;
          expect(refreshes).toBe(1);
          expect(first).toMatchObject({ expiredCount: 1, refreshFailedCount: 1 });
          expect(second).toMatchObject({ expiredCount: 1, refreshFailedCount: 0 });
          expect(new Set(windows)).toStrictEqual(new Set([24 * 60 * 60 * 1000]));

          yield* runtime.control.drain;
          const connections = yield* peal.WorkspaceConnections.get(workspaceId, {
            headers: { authorization: "Bearer refused_owner" },
          });
          expect(connections?.connections[accountId]?.status).toBe("needsReconnect");

          isDayOver = true;
          yield* scanOnce;
          expect(refreshes).toBe(2);
          isDayOver = false;

          const stored = yield* vault.getSocialCredential(accountId);
          yield* vault.storeSocialCredential({
            ...stored,
            expiresAtMs: (stored.expiresAtMs ?? 0) + 1000,
          });
          yield* scanOnce;
          expect(refreshes).toBe(3);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("is one failed refresh for an ad account, which still counts as expired", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_refused_ad");
        let refreshes = 0;
        const { sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () => {
            refreshes += 1;

            return jsonReply({ error: "invalid_grant" }, 400);
          },
        });

        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const mailer = yield* Mailer;
          yield* seedConnectionWorkspace({ prefix: "refusedad", workspaceId });
          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeAdCredential({
            accountRefId: "ad_google_refused",
            credentials: {
              accessToken: Redacted.make("synthetic_access"),
              externalAccountId: "4445556666",
            },
            expiresAtMs: nowMs - 60_000,
            network: "google",
            refreshToken: Redacted.make("synthetic_refresh"),
            workspaceId,
          });

          const first = yield* scanOnce;
          const second = yield* scanOnce;

          expect(refreshes).toBe(1);
          expect(first).toMatchObject({
            adAccountsAlerted: 1,
            expiredCount: 1,
            refreshFailedCount: 1,
          });
          expect(second).toMatchObject({
            adAccountsAlerted: 0,
            expiredCount: 1,
            refreshFailedCount: 0,
          });
          const emails = yield* mailer.getSentEmails;
          expect(emails).toHaveLength(1);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("is tried on every scan while it still works, or while Peal's own app is at fault", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_refresh_not_refused");
        let reply = X_REVOKED_REPLY;
        let refreshes = 0;
        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config,
          onOutbound: () => {
            refreshes += 1;

            return reply;
          },
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "notrefused", workspaceId });
          const seed = (accountId: string, expiresInMs: number) =>
            seedXAccount({
              accountId,
              expiresInMs,
              oauthClientId: "x_peal_client",
              prefix: "notrefused",
              workspaceId,
            });
          const working = yield* seed("soc_x_still_works", 600_000);
          yield* runtime.control.drain;
          yield* scanOnce;
          yield* scanOnce;
          expect(refreshes).toBe(2);

          const store = yield* OperationalStore;
          yield* store.deleteEncryptedToken({ accountRefId: working, workspaceId });
          reply = jsonReply({ error: "invalid_client" }, 400);
          yield* seed("soc_x_app_at_fault", -60_000);
          yield* runtime.control.drain;
          yield* scanOnce;
          yield* scanOnce;
          expect(refreshes).toBe(4);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});
