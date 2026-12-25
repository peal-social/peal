import * as PgClient from "@effect/sql-pg/PgClient";
import { describe, expect, it } from "@effect/vitest";
import { ConnectSocialAccount, PealApi } from "@peal/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type {
  EncryptedOAuthTokenRecord,
  OperationalStoreShape,
} from "../src/db/OperationalStore.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { AccountRefreshLockStore, runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
} from "./connection-harness.ts";

const fullConfig = {
  googleAdsClientId: Option.some("gads_budget_client"),
  googleAdsClientSecret: Option.some(Redacted.make("gads_budget_secret")),
  linkedinClientId: Option.some("li_profile_budget_client"),
  linkedinClientSecret: Option.some(Redacted.make("li_profile_budget_secret")),
  tiktokClientKey: Option.some("tt_budget_client"),
  tiktokClientSecret: Option.some(Redacted.make("tt_budget_secret")),
  xClientId: Option.some("x_peal_client"),
  xClientSecret: Option.some(Redacted.make("x_peal_secret_1234")),
  youtubeClientId: Option.some("yt_budget_client"),
  youtubeClientSecret: Option.some(Redacted.make("yt_budget_secret")),
};

const makeCountingAdvisorySqlLayer = () => {
  const statements: string[] = [];
  let lockCount = 0;
  let unlockCount = 0;

  const unsupportedError = new SqlError.SqlError({
    reason: new SqlError.UnknownError({
      cause: new Error("Unsupported"),
      message: "Unsupported",
    }),
  });
  const unsupported = Effect.fail(unsupportedError);

  const connection: Connection = {
    execute: (query) =>
      Effect.sync(() => {
        statements.push(query);
        if (query.includes("pg_try_advisory_lock")) {
          lockCount += 1;

          return [{ locked: true }];
        }
        if (query.includes("pg_advisory_unlock")) {
          unlockCount += 1;

          return [{ pg_advisory_unlock: true }];
        }

        return [];
      }),
    executeRaw: (query) =>
      Effect.sync(() => {
        statements.push(query);

        return [];
      }),
    executeStream: () => Stream.fail(unsupportedError),
    executeUnprepared: () => unsupported,
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  const clientEffect = SqlClient.make({
    acquirer: Effect.succeed(connection),
    compiler: PgClient.makeCompiler(),
    driver: "pg",
    spanAttributes: [],
  }).pipe(Effect.provide(Reactivity.layer));

  return {
    getCounts: () => ({ lockCount, statements: [...statements], unlockCount }),
    layer: Layer.effect(SqlClient.SqlClient, clientEffect),
    reset: () => {
      lockCount = 0;
      unlockCount = 0;
      statements.length = 0;
    },
  };
};

const makeReadCounter = () => {
  const readsByAccount = new Map<string, number>();

  const wrapStore = (base: OperationalStoreShape): OperationalStoreShape => ({
    ...base,
    getEncryptedToken: (accountRefId) =>
      Effect.sync(() => {
        readsByAccount.set(accountRefId, (readsByAccount.get(accountRefId) ?? 0) + 1);
      }).pipe(Effect.andThen(base.getEncryptedToken(accountRefId))),
  });

  return {
    countFor: (accountRefId: string) => readsByAccount.get(accountRefId) ?? 0,
    reset: () => {
      readsByAccount.clear();
    },
    total: () => Array.from(readsByAccount.values()).reduce((sum, n) => sum + n, 0),
    wrapStore,
  };
};

const seedSocialAccount = (input: {
  readonly accountId: string;
  readonly expiresInMs: number;
  readonly externalAccountId?: string;
  readonly oauthClientId?: string | null;
  readonly platform: SocialPlatform;
  readonly prefix: string;
  readonly refreshToken: string | null;
  readonly scopes: string;
  readonly serviceUrl?: string;
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const nowMs = yield* Clock.currentTimeMillis;
    const expiresAtMs = nowMs + input.expiresInMs;
    const headers = Headers.fromInput({ authorization: `Bearer ${input.prefix}_owner` });
    const socialAccountId = SocialAccountId.make(input.accountId);
    const externalAccountId = input.externalAccountId ?? `ext_${input.accountId}`;

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: input.accountId,
        externalAccountId,
        handle: `@${input.accountId}`,
        loginKind: null,
        platform: input.platform,
        socialAccountId,
        tokenExpiresAt: DateTime.makeUnsafe(expiresAtMs),
        vaultRef: `vault:${input.workspaceId}:${input.accountId}`,
        workspaceId: input.workspaceId,
      }),
      { headers },
    );

    yield* vault.storeSocialCredential({
      accountRefId: input.accountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.accountId}`),
        externalAccountId,
        handle: `@${input.accountId}`,
        ...(input.serviceUrl !== undefined ? { serviceUrl: input.serviceUrl } : {}),
      },
      expiresAtMs,
      oauthClientId: input.oauthClientId ?? null,
      platform: input.platform,
      refreshToken: input.refreshToken !== null ? Redacted.make(input.refreshToken) : null,
      scopes: input.scopes,
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: false,
    });

    return socialAccountId;
  });

describe("TokenHealthWorker read budget and fast-skip safeguards", () => {
  it.live("skips advisory locks and getEncryptedToken reads for healthy short-lived tokens", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_budget_healthy");
        const readCounter = makeReadCounter();
        const sqlSpy = makeCountingAdvisorySqlLayer();

        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: { ...fullConfig, billingEnabled: false },
          wrapStore: readCounter.wrapStore,
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "budgethealthy", tier: "agency", workspaceId });

          // YouTube with 50m left (> 30m lead)
          yield* seedSocialAccount({
            accountId: "soc_yt_healthy_50m",
            expiresInMs: 50 * 60 * 1000,
            platform: "youtube",
            prefix: "budgethealthy",
            refreshToken: "yt_ref_50m",
            scopes: "https://www.googleapis.com/auth/youtube.upload",
            workspaceId,
          });
          // Platform-issued X with 90m left (> 45m lead)
          yield* seedXAccount({
            accountId: "soc_x_plat_healthy_90m",
            expiresInMs: 90 * 60 * 1000,
            oauthClientId: "x_peal_client",
            prefix: "budgethealthy",
            workspaceId,
          });
          // Bluesky app-password with 90m left (> 45m lead), without blueskyOAuthClientId configured
          yield* seedSocialAccount({
            accountId: "soc_bsky_app_healthy_90m",
            expiresInMs: 90 * 60 * 1000,
            platform: "bluesky",
            prefix: "budgethealthy",
            refreshToken: "bsky_ref_90m",
            scopes: "atproto.app-password",
            serviceUrl: "https://bsky.social",
            workspaceId,
          });
          // TikTok with 12h left (> 6h lead)
          yield* seedSocialAccount({
            accountId: "soc_tt_healthy_12h",
            expiresInMs: 12 * 60 * 60 * 1000,
            platform: "tiktok",
            prefix: "budgethealthy",
            refreshToken: "tt_ref_12h",
            scopes: "user.info.basic,video.publish",
            workspaceId,
          });
          // Google Ads with 50m left (> 30m lead)
          const vault = yield* TokenVault;
          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeAdCredential({
            accountRefId: "ad_google_healthy_50m",
            credentials: {
              accessToken: Redacted.make("gads_tok"),
              externalAccountId: "1234567890",
            },
            expiresAtMs: nowMs + 50 * 60 * 1000,
            network: "google",
            refreshToken: Redacted.make("gads_ref_50m"),
            workspaceId,
          });

          yield* runtime.control.drain;
          readCounter.reset();
          sqlSpy.reset();

          const summary = yield* runTokenHealthOnce().pipe(
            Effect.provide(sqlSpy.layer),
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );

          expect(summary.scannedCount).toBe(5);
          expect(summary.refreshedCount).toBe(0);
          expect(summary.expiringSoonCount).toBe(0);
          expect(summary.expiredCount).toBe(0);
          expect({
            adGoogleReads: readCounter.countFor("ad_google_healthy_50m"),
            bskyReads: readCounter.countFor("soc_bsky_app_healthy_90m"),
            lockCount: sqlSpy.getCounts().lockCount,
            tiktokReads: readCounter.countFor("soc_tt_healthy_12h"),
            totalReads: readCounter.total(),
            unlockCount: sqlSpy.getCounts().unlockCount,
            xReads: readCounter.countFor("soc_x_plat_healthy_90m"),
            ytReads: readCounter.countFor("soc_yt_healthy_50m"),
          }).toEqual({
            adGoogleReads: 0,
            bskyReads: 0,
            lockCount: 0,
            tiktokReads: 0,
            totalReads: 0,
            unlockCount: 0,
            xReads: 0,
            ytReads: 0,
          });
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live("limits getEncryptedToken reads during actual social and ad token refreshes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_budget_refresh");
        const readCounter = makeReadCounter();
        const sqlSpy = makeCountingAdvisorySqlLayer();

        const { runtime, sharedLayer } = yield* makeConnectionHarness({
          config: fullConfig,
          onOutbound: () =>
            jsonReply({ access_token: "rotated_tok", expires_in: 7200, refresh_token: "next_ref" }),
          wrapStore: readCounter.wrapStore,
        });

        yield* Effect.gen(function* () {
          yield* seedConnectionWorkspace({ prefix: "budgetrefresh", workspaceId });
          yield* seedXAccount({
            accountId: "soc_x_due_refresh",
            expiresInMs: 60_000,
            oauthClientId: "x_peal_client",
            prefix: "budgetrefresh",
            workspaceId,
          });
          const vault = yield* TokenVault;
          const nowMs = yield* Clock.currentTimeMillis;
          yield* vault.storeAdCredential({
            accountRefId: "ad_google_due_refresh",
            credentials: {
              accessToken: Redacted.make("old_gads"),
              externalAccountId: "9988776655",
            },
            expiresAtMs: nowMs + 60_000,
            network: "google",
            refreshToken: Redacted.make("old_gads_ref"),
            workspaceId,
          });

          yield* runtime.control.drain;
          readCounter.reset();
          sqlSpy.reset();

          const summary = yield* runTokenHealthOnce().pipe(
            Effect.provide(sqlSpy.layer),
            Effect.provideService(AccountRefreshLockStore, new Map()),
          );

          expect(summary.refreshedCount).toBe(2);
          // Social refresh: beforeRow + postReadRow + preEncryptGuard + afterDomainRow = 4
          // Ad refresh: beforeRow + postReadRow + preEncryptGuard = 3
          expect({
            adRefreshReads: readCounter.countFor("ad_google_due_refresh"),
            lockCount: sqlSpy.getCounts().lockCount,
            socialRefreshReads: readCounter.countFor("soc_x_due_refresh"),
            unlockCount: sqlSpy.getCounts().unlockCount,
          }).toEqual({
            adRefreshReads: 3,
            lockCount: 2,
            socialRefreshReads: 4,
            unlockCount: 2,
          });
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );

  it.live(
    "does NOT fast-skip a BYO X token whose BYO app was deleted or swapped while platform X is configured",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_budget_byo_x");
          const readCounter = makeReadCounter();
          const sqlSpy = makeCountingAdvisorySqlLayer();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: { ...fullConfig, billingEnabled: false },
            wrapStore: readCounter.wrapStore,
          });

          yield* Effect.gen(function* () {
            yield* seedConnectionWorkspace({ prefix: "budgetbyox", workspaceId });

            // BYO X token issued by a BYO app that has since been deleted, with 90m left (> 45m lead)
            yield* seedXAccount({
              accountId: "soc_x_byo_deleted",
              expiresInMs: 90 * 60 * 1000,
              oauthClientId: "byo_x_deleted_cid",
              prefix: "budgetbyox",
              workspaceId,
            });
            // BYO X token issued by a previous BYO app after workspace swapped to a different BYO app
            const vault = yield* TokenVault;
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_x_new_cid",
              clientSecret: Redacted.make("byo_x_new_secret"),
              workspaceId,
            });
            yield* seedXAccount({
              accountId: "soc_x_byo_swapped",
              expiresInMs: 90 * 60 * 1000,
              oauthClientId: "byo_x_old_cid",
              prefix: "budgetbyox",
              workspaceId,
            });
            // Legacy X token with oauthClientId: null must also fall through to check peal_byo_x_apps
            yield* seedXAccount({
              accountId: "soc_x_legacy_null",
              expiresInMs: 90 * 60 * 1000,
              oauthClientId: null,
              prefix: "budgetbyox",
              workspaceId,
            });

            yield* runtime.control.drain;
            readCounter.reset();
            sqlSpy.reset();

            const summary = yield* runTokenHealthOnce().pipe(
              Effect.provide(sqlSpy.layer),
              Effect.provideService(AccountRefreshLockStore, new Map()),
            );

            // All 3 X tokens fell through the fast-skip and acquired their locks
            expect(sqlSpy.getCounts().lockCount).toBe(3);
            expect(readCounter.countFor("soc_x_byo_deleted")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_x_byo_swapped")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_x_legacy_null")).toBeGreaterThan(0);
            // Both deleted & swapped BYO tokens cannot auto-refresh and are marked expiringSoon
            expect(summary.expiringSoonCount).toBe(2);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "does NOT fast-skip when refreshToken is missing or platform credentials are unconfigured (Bluesky OAuth, LinkedIn page, YouTube, Google Ads, X)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_budget_unconfigured");
          const readCounter = makeReadCounter();
          const sqlSpy = makeCountingAdvisorySqlLayer();

          // Only personal LinkedIn + partial X (missing secret); YouTube, Google Ads, Bluesky OAuth, LinkedIn Pages unconfigured
          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: {
              billingEnabled: false,
              linkedinClientId: Option.some("li_profile_only_cid"),
              linkedinClientSecret: Option.some(Redacted.make("li_profile_only_sec")),
              xClientId: Option.some("x_peal_client"),
            },
            wrapStore: readCounter.wrapStore,
          });

          yield* Effect.gen(function* () {
            yield* seedConnectionWorkspace({
              prefix: "budgetunconf",
              tier: "agency",
              workspaceId,
            });

            // 1. YouTube with 50m left, unconfigured credentials
            yield* seedSocialAccount({
              accountId: "soc_yt_unconf",
              expiresInMs: 50 * 60 * 1000,
              platform: "youtube",
              prefix: "budgetunconf",
              refreshToken: "yt_ref",
              scopes: "https://www.googleapis.com/auth/youtube.upload",
              workspaceId,
            });
            // 2. Bluesky OAuth (not app-password) with 90m left, blueskyOAuthClientId unconfigured
            yield* seedSocialAccount({
              accountId: "soc_bsky_oauth_unconf",
              expiresInMs: 90 * 60 * 1000,
              platform: "bluesky",
              prefix: "budgetunconf",
              refreshToken: "bsky_oauth_ref",
              scopes: "atproto transition:generic",
              serviceUrl: "https://bsky.social",
              workspaceId,
            });
            // 3. LinkedIn company page with 10d left on 14d window, pages app unconfigured
            yield* seedSocialAccount({
              accountId: "soc_li_page_unconf",
              expiresInMs: 10 * 24 * 60 * 60 * 1000,
              externalAccountId: "urn:li:organization:424242",
              platform: "linkedin",
              prefix: "budgetunconf",
              refreshToken: "li_page_ref",
              scopes: "rw_organization_admin w_organization_social",
              workspaceId,
            });
            // 4. X token matching xClientId, but xClientSecret is missing
            yield* seedXAccount({
              accountId: "soc_x_no_secret",
              expiresInMs: 90 * 60 * 1000,
              oauthClientId: "x_peal_client",
              prefix: "budgetunconf",
              workspaceId,
            });
            // 5. Google Ads with 50m left, unconfigured credentials
            const vault = yield* TokenVault;
            const nowMs = yield* Clock.currentTimeMillis;
            yield* vault.storeAdCredential({
              accountRefId: "ad_google_unconf",
              credentials: { accessToken: Redacted.make("gads_tok"), externalAccountId: "111" },
              expiresAtMs: nowMs + 50 * 60 * 1000,
              network: "google",
              refreshToken: Redacted.make("gads_ref"),
              workspaceId,
            });
            // 6. Bluesky app-password with 90m left, missing refresh token
            yield* seedSocialAccount({
              accountId: "soc_bsky_no_refresh",
              expiresInMs: 90 * 60 * 1000,
              platform: "bluesky",
              prefix: "budgetunconf",
              refreshToken: null,
              scopes: "atproto.app-password",
              serviceUrl: "https://bsky.social",
              workspaceId,
            });

            yield* runtime.control.drain;
            readCounter.reset();
            sqlSpy.reset();

            const summary = yield* runTokenHealthOnce({
              windowMs: 14 * 24 * 60 * 60 * 1000,
            }).pipe(
              Effect.provide(sqlSpy.layer),
              Effect.provideService(AccountRefreshLockStore, new Map()),
            );

            expect(summary.scannedCount).toBe(6);
            expect(summary.expiringSoonCount).toBe(6);
            expect(sqlSpy.getCounts().lockCount).toBe(6);
            expect(readCounter.countFor("soc_yt_unconf")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_bsky_oauth_unconf")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_li_page_unconf")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_x_no_secret")).toBeGreaterThan(0);
            expect(readCounter.countFor("ad_google_unconf")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_bsky_no_refresh")).toBeGreaterThan(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "fast-skips healthy Bluesky OAuth and LinkedIn Page tokens when their credentials ARE configured, and alerts on missing ad refresh token or corrupt due ciphertext",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_budget_configured_edges");
          const readCounter = makeReadCounter();
          const sqlSpy = makeCountingAdvisorySqlLayer();

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: {
              ...fullConfig,
              billingEnabled: false,
              blueskyOAuthClientId: Option.some("https://peal.social/oauth-client.json"),
              linkedinPagesClientId: Option.some("li_pages_cid"),
              linkedinPagesClientSecret: Option.some(Redacted.make("li_pages_sec")),
            },
            wrapStore: readCounter.wrapStore,
          });

          yield* Effect.gen(function* () {
            yield* seedConnectionWorkspace({
              prefix: "budgetedges",
              tier: "agency",
              workspaceId,
            });

            yield* seedSocialAccount({
              accountId: "soc_bsky_oauth_ok",
              expiresInMs: 90 * 60 * 1000,
              platform: "bluesky",
              prefix: "budgetedges",
              refreshToken: "bsky_oauth_ref",
              scopes: "atproto transition:generic",
              serviceUrl: "https://bsky.social",
              workspaceId,
            });
            yield* seedSocialAccount({
              accountId: "soc_li_page_ok",
              expiresInMs: 10 * 24 * 60 * 60 * 1000,
              externalAccountId: "urn:li:organization:999000",
              platform: "linkedin",
              prefix: "budgetedges",
              refreshToken: "li_page_ref",
              scopes: "rw_organization_admin w_organization_social",
              workspaceId,
            });

            // Healthy Google Ads with missing refresh token -> MUST NOT fast-skip
            const vault = yield* TokenVault;
            const store = yield* OperationalStore;
            const nowMs = yield* Clock.currentTimeMillis;
            yield* vault.storeAdCredential({
              accountRefId: "ad_google_no_refresh",
              credentials: { accessToken: Redacted.make("gads_tok"), externalAccountId: "222" },
              expiresAtMs: nowMs + 50 * 60 * 1000,
              network: "google",
              refreshToken: null,
              workspaceId,
            });
            // Corrupt ciphertext on a due social token -> decodeSocialRow fails -> recheckRow preserves alerting
            yield* seedSocialAccount({
              accountId: "soc_yt_corrupt_due",
              expiresInMs: 10 * 60 * 1000,
              platform: "youtube",
              prefix: "budgetedges",
              refreshToken: "yt_ref",
              scopes: "https://www.googleapis.com/auth/youtube.upload",
              workspaceId,
            });
            const existingYt = yield* store.getEncryptedToken("soc_yt_corrupt_due");
            expect(existingYt).not.toBeNull();
            if (existingYt !== null) {
              yield* store.saveEncryptedToken({
                ...existingYt,
                accessTokenCiphertext: "v1:bad.corrupted",
              });
            }

            yield* runtime.control.drain;
            readCounter.reset();
            sqlSpy.reset();

            const summary = yield* runTokenHealthOnce({
              windowMs: 14 * 24 * 60 * 60 * 1000,
            }).pipe(
              Effect.provide(sqlSpy.layer),
              Effect.provideService(AccountRefreshLockStore, new Map()),
            );

            expect(summary.scannedCount).toBe(4);
            expect(summary.expiringSoonCount).toBe(2);
            expect(sqlSpy.getCounts().lockCount).toBe(2);
            expect(readCounter.countFor("soc_bsky_oauth_ok")).toBe(0);
            expect(readCounter.countFor("soc_li_page_ok")).toBe(0);
            expect(readCounter.countFor("ad_google_no_refresh")).toBeGreaterThan(0);
            expect(readCounter.countFor("soc_yt_corrupt_due")).toBeGreaterThan(0);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "filters listExpiringTokens by server group (all, platforms, independent) in Memory store",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { sharedLayer } = yield* makeConnectionHarness({ config: fullConfig });

          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const nowMs = yield* Clock.currentTimeMillis;
            const withinMs = 7 * 24 * 60 * 60 * 1000;

            const makeRow = (
              accountRefId: string,
              serviceUrl: string | null,
              expiresAtMs: number | null,
            ): EncryptedOAuthTokenRecord => ({
              accessTokenCiphertext: "v1:synthetic.ct",
              accountKind: "social",
              accountRefId,
              expiresAtMs,
              externalAccountId: `ext_${accountRefId}`,
              handle: `@${accountRefId}`,
              loginCustomerId: null,
              platform: "bluesky",
              refreshTokenCiphertext: "v1:synthetic.ref",
              scopes: "atproto.app-password",
              serviceUrl,
              workspaceId: "ws_server_filter",
              xAnalyticsOptIn: false,
            });

            yield* store.saveEncryptedToken(makeRow("tok_null_url", null, nowMs + 60_000));
            yield* store.saveEncryptedToken(
              makeRow("tok_bsky_entryway", "https://bsky.social", nowMs + 60_000),
            );
            yield* store.saveEncryptedToken(
              makeRow(
                "tok_bsky_hosted_pds",
                "https://morel.us-east.host.bsky.network",
                nowMs + 60_000,
              ),
            );
            yield* store.saveEncryptedToken(
              makeRow("tok_custom_pds", "https://pds.northstar.example", nowMs + 60_000),
            );
            yield* store.saveEncryptedToken(
              makeRow("tok_http_fake_hosted", "http://fake.host.bsky.network", nowMs + 60_000),
            );
            yield* store.saveEncryptedToken(makeRow("tok_never_expires", null, null));
            yield* store.saveEncryptedToken(
              makeRow(
                "tok_far_future",
                "https://pds.northstar.example",
                nowMs + 30 * 24 * 60 * 60 * 1000,
              ),
            );

            const sortIds = (rows: readonly EncryptedOAuthTokenRecord[]) =>
              rows.map((r) => r.accountRefId).toSorted();

            const defaultRows = yield* store.listExpiringTokens(withinMs);
            const allRows = yield* store.listExpiringTokens(withinMs, "all");
            const platformRows = yield* store.listExpiringTokens(withinMs, "platforms");
            const independentRows = yield* store.listExpiringTokens(withinMs, "independent");

            expect(sortIds(defaultRows)).toEqual([
              "tok_bsky_entryway",
              "tok_bsky_hosted_pds",
              "tok_custom_pds",
              "tok_http_fake_hosted",
              "tok_null_url",
            ]);
            expect(sortIds(allRows)).toEqual(sortIds(defaultRows));
            expect(sortIds(platformRows)).toEqual([
              "tok_bsky_entryway",
              "tok_bsky_hosted_pds",
              "tok_null_url",
            ]);
            expect(sortIds(independentRows)).toEqual(["tok_custom_pds", "tok_http_fake_hosted"]);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );

  it.live(
    "carries forward oauthClientId from postReadRow if stampMissingXClientId lands during decrypt",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const workspaceId = WorkspaceId.make("ws_budget_stamp_race");
          const usedClientIds: string[] = [];
          let getReads = 0;

          const { runtime, sharedLayer } = yield* makeConnectionHarness({
            config: fullConfig,
            onOutbound: (req) => {
              const body =
                req.body._tag === "Uint8Array" ? new TextDecoder().decode(req.body.body) : "";
              const params = new URLSearchParams(body);
              usedClientIds.push(params.get("client_id") ?? "");

              return jsonReply({
                access_token: "rotated_plat_tok",
                expires_in: 7200,
                refresh_token: "rotated_plat_ref",
              });
            },
            wrapStore: (base) => ({
              ...base,
              getEncryptedToken: (accountRefId) =>
                Effect.gen(function* () {
                  const row = yield* base.getEncryptedToken(accountRefId);
                  if (accountRefId === "soc_x_stamp_race" && row !== null) {
                    getReads += 1;
                    // On the 1st read (beforeRow), simulate a concurrent setByoX stamping the legacy NULL row
                    // and writing a new BYO X app while decodeSocialRow is decrypting.
                    if (getReads === 1) {
                      yield* base.stampMissingXClientId(workspaceId, "x_peal_client");
                    }
                  }

                  return row;
                }),
            }),
          });

          yield* Effect.gen(function* () {
            yield* seedConnectionWorkspace({ prefix: "budgetstamprace", workspaceId });
            yield* seedXAccount({
              accountId: "soc_x_stamp_race",
              expiresInMs: 60_000,
              oauthClientId: null,
              prefix: "budgetstamprace",
              workspaceId,
            });
            // Pre-populate BYO X app so a stale `oauthClientId: null` would mistakenly pick BYO instead of platform
            const vault = yield* TokenVault;
            yield* vault.storeByoXAppCredentials({
              clientId: "byo_wrong_cid",
              clientSecret: Redacted.make("byo_wrong_secret"),
              workspaceId,
            });
            yield* runtime.control.drain;
            getReads = 0;

            const summary = yield* runTokenHealthOnce().pipe(
              Effect.provideService(AccountRefreshLockStore, new Map()),
            );

            expect(summary.refreshedCount).toBe(1);
            expect(usedClientIds).toEqual(["x_peal_client"]);
          }).pipe(Effect.provide(sharedLayer));
        }),
      ),
  );
});
