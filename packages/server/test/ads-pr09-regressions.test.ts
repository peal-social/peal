import { describe, expect, test } from "bun:test";
import { ConnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { resolveAdAccountProfiles } from "../src/http/oauth/profiles.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttp, PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import { syncIdleAdAccount, waitForCurrentBudget } from "./support/adBudget.ts";

const makeStubHttpClient = (
  handler: (
    url: string,
    method: string,
    bodyText: string,
  ) => {
    readonly body: unknown;
    readonly status?: number;
  },
): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      let bodyText = "";
      if (request.body._tag === "Uint8Array") {
        bodyText = new TextDecoder().decode(request.body.body);
      }
      const response = handler(request.url, request.method, bodyText);

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(response.body), {
          headers: { "content-type": "application/json" },
          status: response.status ?? 200,
        }),
      );
    }),
  );

const activeXCampaign = (id: string) => ({
  activity_end_time: "2026-12-21T15:00:00Z",
  activity_start_time: "2026-12-01T00:00:00Z",
  entity_id: id,
  placements: ["ALL_ON_TWITTER"],
});

const ChangeSheetEnvelope = Schema.Struct({
  data: Schema.Struct({
    adAccountId: Schema.String,
    approvedBy: Schema.NullOr(Schema.String),
    currency: Schema.String,
    id: Schema.String,
    status: Schema.String,
  }),
});

const ErrorEnvelope = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    message: Schema.String,
  }),
});

describe("PR-09 regressions — native ad currency, Meta HUF/COP/IDR scaling, MTD pagination, resume guards & REST change-sheet sync", () => {
  test("D4/D12: TokenVault persists & decodes AdCredentials.currency and OAuth profile lookup resolves Meta & Google native currency", async () => {
    const sharedStoreLayer = OperationalStoreMemory;
    const vaultTestLayer = Layer.mergeAll(
      sharedStoreLayer,
      TokenVaultLive.pipe(Layer.provide(Layer.mergeAll(sharedStoreLayer, ServerConfigTest({})))),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const vault = yield* TokenVault;
        const store = yield* OperationalStore;
        const workspace = "ws_currency_vault";

        for (const [id, currency] of [
          ["ad_jpy", "JPY"],
          ["ad_eur", "EUR"],
          ["ad_usd", "USD"],
        ] as const) {
          yield* vault.storeAdCredential({
            accountRefId: id,
            credentials: {
              accessToken: Redacted.make(`tok_${id}`),
              currency,
              externalAccountId: `ext_${id}`,
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: workspace,
          });

          const loaded = yield* vault.getAdCredential(id, {
            network: "meta",
            workspaceId: workspace,
          });
          expect(loaded.credentials.currency).toBe(currency);
        }

        // Legacy ad credential stored without currency must persist currency: null and decode with currency === undefined (NOT "USD")
        yield* vault.storeAdCredential({
          accountRefId: "ad_legacy_unknown",
          credentials: {
            accessToken: Redacted.make("tok_legacy"),
            externalAccountId: "ext_legacy",
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId: workspace,
        });
        const rawLegacy = yield* store.getEncryptedToken("ad_legacy_unknown");
        expect(rawLegacy?.currency).toBeNull();
        // Scopes the network never reported are stored as empty: the column takes no null.
        expect(rawLegacy?.scopes).toBe("");
        const legacy = yield* vault.getAdCredential("ad_legacy_unknown", {
          network: "meta",
          workspaceId: workspace,
        });
        expect(legacy.credentials.currency).toBeUndefined();

        // Backfilling currency updates the stored credential
        yield* vault.updateAdAccountCurrency({
          workspaceId: workspace,
          adAccountId: "ad_legacy_unknown",
          currency: "JPY",
        });
        const backfilled = yield* vault.getAdCredential("ad_legacy_unknown", {
          network: "meta",
          workspaceId: workspace,
        });
        expect(backfilled.credentials.currency).toBe("JPY");
      }).pipe(Effect.provide(vaultTestLayer)),
    );

    // OAuth profile lookup resolves currency from Meta & Google Ads
    const seenUrls: string[] = [];
    const fakePublicHttp = PublicHttpFake((request) => {
      seenUrls.push(request.url);
      if (request.url.includes("/me/adaccounts")) {
        return {
          body: JSON.stringify({
            data: [{ account_id: "998877", currency: "JPY", id: "act_998877", name: "Tokyo Meta" }],
          }),
          status: 200,
        };
      }
      if (request.url.includes("/me?fields=id")) {
        return { body: JSON.stringify({ id: "asid_tokyo_1" }), status: 200 };
      }
      if (request.url.includes("customers:listAccessibleCustomers")) {
        return { body: JSON.stringify({ resourceNames: ["customers/1234567890"] }), status: 200 };
      }
      if (request.url.includes("/v26/customers/1234567890/googleAds:search")) {
        return {
          body: JSON.stringify({
            results: [{ customer: { currencyCode: "EUR", descriptiveName: "Berlin Google Ads" } }],
          }),
          status: 200,
        };
      }
      return { body: "{}", status: 404 };
    });

    const resolved = await Effect.runPromise(
      Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;
        const [metaProfile] = yield* resolveAdAccountProfiles(
          publicHttp,
          "meta",
          "tok_meta",
          Option.none(),
        );
        const [googleProfile] = yield* resolveAdAccountProfiles(
          publicHttp,
          "google",
          "tok_google",
          Option.none(),
        );

        return { googleProfile, metaProfile };
      }).pipe(Effect.provide(fakePublicHttp)),
    );

    expect(seenUrls.some((url) => url.includes("fields=account_id,id,name,currency"))).toBe(true);
    expect(resolved.metaProfile.currency).toBe("JPY");
    expect(resolved.googleProfile.currency).toBe("EUR");
    expect(resolved.googleProfile.displayName).toBe("Berlin Google Ads");
  });

  test("D4/D12: MetricsSyncWorker backfills legacy unknown-currency JPY account into TokenVault and AdAccount, and adapters fail closed when currency is unknown", async () => {
    const wsId = WorkspaceId.make("ws_jpy_backfill");
    const adAccountId = AdAccountId.make("ad_meta_jpy_legacy");

    // Adapters must refuse budget updates and snapshot fetches while currency is unknown
    const noopClient = makeStubHttpClient(() => ({ body: {} }));
    for (const [name, result] of await Effect.runPromise(
      Effect.all(
        [
          makeMetaAdsAdapter(noopClient)
            .fetchCampaignSnapshots({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: { accessToken: Redacted.make("t"), externalAccountId: "act_1" },
            })
            .pipe(
              Effect.result,
              Effect.map((outcome) => ["meta", outcome] as const),
            ),
          makeGoogleAdsAdapter(noopClient)
            .fetchCampaignSnapshots({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: { accessToken: Redacted.make("t"), externalAccountId: "123456" },
            })
            .pipe(
              Effect.result,
              Effect.map((outcome) => ["google", outcome] as const),
            ),
          makeTikTokAdsAdapter(noopClient)
            .fetchCampaignSnapshots({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: { accessToken: Redacted.make("t"), externalAccountId: "7001" },
            })
            .pipe(
              Effect.result,
              Effect.map((outcome) => ["tiktok", outcome] as const),
            ),
          makeXAdsAdapter(noopClient, {
            consumerKey: "ck",
            consumerSecret: "cs",
            enabled: true,
          })
            .fetchCampaignSnapshots({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: { accessToken: Redacted.make("t:s"), externalAccountId: "18ce54" },
            })
            .pipe(
              Effect.result,
              Effect.map((outcome) => ["x", outcome] as const),
            ),
        ],
        { concurrency: 4 },
      ),
    )) {
      expect(Result.isFailure(result), `Expected ${name} to fail closed on missing currency`).toBe(
        true,
      );
    }

    // Now test MetricsSyncWorker backfilling a legacy unknown-currency Meta JPY account,
    // falling back to domain currency when vault lacks it, and skipping spend sync on lookup failure/unknown currency.
    const domainEurAccountId = AdAccountId.make("ad_meta_domain_eur");
    const ccyErrAccountId = AdAccountId.make("ad_meta_ccy_err");
    const ccyMissingAccountId = AdAccountId.make("ad_meta_ccy_missing");
    const insightsCalledFor: string[] = [];

    const fakeHttp = PublicHttpFake((request) => {
      if (request.url.includes("/insights")) {
        insightsCalledFor.push(request.url);
      }
      if (request.url.includes("/act_jpy_legacy/insights")) {
        return {
          body: JSON.stringify({
            data: [
              {
                campaign_id: "cmp_tokyo_1",
                campaign_name: "Tokyo Search",
                clicks: "100",
                impressions: "5000",
                spend: "5000",
              },
            ],
          }),
          status: 200,
        };
      }
      if (request.url.includes("/act_jpy_legacy")) {
        return {
          body: JSON.stringify({ currency: "JPY", id: "act_jpy_legacy" }),
          status: 200,
        };
      }
      if (request.url.includes("/act_domain_eur/insights")) {
        return {
          body: JSON.stringify({
            data: [
              {
                campaign_id: "cmp_berlin_1",
                campaign_name: "Berlin Search",
                clicks: "50",
                impressions: "2500",
                spend: "12.50",
              },
            ],
          }),
          status: 200,
        };
      }
      if (request.url.includes("/act_domain_eur")) {
        // Must NOT be needed because domain already has currency: "EUR"
        return { body: JSON.stringify({ error: { message: "unexpected lookup" } }), status: 500 };
      }
      if (request.url.includes("/act_ccy_err")) {
        return { body: JSON.stringify({ error: { message: "upstream 500" } }), status: 500 };
      }
      if (request.url.includes("/act_ccy_missing")) {
        return { body: JSON.stringify({ id: "act_ccy_missing" }), status: 200 };
      }
      return { body: "{}", status: 200 };
    });

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const runtime = makePealRuntimeInMemory();

    const baseInfra = Layer.mergeAll(
      AuthServiceMemory,
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      fakeHttp,
      ServerConfigTest({}),
    );
    const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const adaptersLayer = Layer.mergeAll(SocialAdapterRegistryLive, AdAdapterRegistryLive).pipe(
      Layer.provide(baseInfra),
    );
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureNotifierLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    ).pipe(Layer.provide(baseInfra));
    const fullLayer = Layer.mergeAll(
      baseInfra,
      vaultLayer,
      adaptersLayer,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;

        yield* auth.registerSession({
          email: "tokyo-owner@peal.example",
          emailVerified: true,
          role: "owner",
          secondFactor: true,
          token: "sess_tokyo_owner",
          userId: UserId.make("usr_tokyo_owner"),
          workspaceId: wsId,
        });
        const ownerHeaders = { authorization: "Bearer sess_tokyo_owner" };

        // Legacy account connected WITHOUT currency
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId,
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Legacy Tokyo Meta",
            externalAccountId: "act_jpy_legacy",
            network: "meta",
            vaultRef: `vault:${wsId}:${adAccountId}`,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* vault.storeAdCredential({
          accountRefId: adAccountId,
          credentials: {
            accessToken: Redacted.make("tok_jpy_legacy"),
            externalAccountId: "act_jpy_legacy",
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId: wsId,
        });

        // Account where domain already knows currency="EUR" while vault lacks it
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: domainEurAccountId,
            currency: "EUR",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Berlin Domain EUR",
            externalAccountId: "act_domain_eur",
            network: "meta",
            vaultRef: `vault:${wsId}:${domainEurAccountId}`,
            workspaceId: wsId,
          }),
          { headers: ownerHeaders },
        );
        yield* vault.storeAdCredential({
          accountRefId: domainEurAccountId,
          credentials: {
            accessToken: Redacted.make("tok_domain_eur"),
            externalAccountId: "act_domain_eur",
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId: wsId,
        });

        // Accounts with unknown currency where upstream lookup fails or omits currency
        for (const [id, extId] of [
          [ccyErrAccountId, "act_ccy_err"],
          [ccyMissingAccountId, "act_ccy_missing"],
        ] as const) {
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: id,
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: `Unknown ${extId}`,
              externalAccountId: extId,
              network: "meta",
              vaultRef: `vault:${wsId}:${id}`,
              workspaceId: wsId,
            }),
            { headers: ownerHeaders },
          );
          yield* vault.storeAdCredential({
            accountRefId: id,
            credentials: {
              accessToken: Redacted.make(`tok_${extId}`),
              externalAccountId: extId,
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });
        }
        yield* runtime.control.drain;

        // MetricsSyncWorker resolves currency=JPY from Meta, falls back to domain EUR for domainEurAccountId,
        // skips both unknown-currency accounts without calling insights, and records ¥5,000 + €12.50.
        const summary = yield* syncWorkspaceMetricsOnce({ workspaceId: wsId });
        expect(summary.adAccountsSpendSynced).toBe(2);
        expect(summary.paidCampaignRowsSynced).toBe(2);
        yield* runtime.control.drain;

        const updatedCred = yield* vault.getAdCredential(adAccountId, {
          network: "meta",
          workspaceId: wsId,
        });
        expect(updatedCred.credentials.currency).toBe("JPY");

        const updatedEurCred = yield* vault.getAdCredential(domainEurAccountId, {
          network: "meta",
          workspaceId: wsId,
        });
        expect(updatedEurCred.credentials.currency).toBe("EUR");

        expect(insightsCalledFor.some((url) => url.includes("act_ccy_err"))).toBe(false);
        expect(insightsCalledFor.some((url) => url.includes("act_ccy_missing"))).toBe(false);

        const adsView = yield* peal.WorkspaceAds.get(wsId, { headers: ownerHeaders });
        expect(adsView?.accounts[adAccountId]?.currency).toBe("JPY");
        expect(adsView?.accounts[adAccountId]?.ceiling.currency).toBe("JPY");
        // JPY has offset=1: ¥5,000 spend MUST be stored as 5000 (NOT 500000!)
        expect(adsView?.accounts[adAccountId]?.currentMonthSpendCents).toBe(5_000);
        expect(adsView?.accounts[domainEurAccountId]?.currentMonthSpendCents).toBe(1_250);
        expect(adsView?.accounts[ccyErrAccountId]?.currency).toBeUndefined();
        expect(adsView?.accounts[ccyMissingAccountId]?.currency).toBeUndefined();
      }).pipe(Effect.provide(fullLayer)),
    );
  });

  test("D5: Meta HUF, COP, and IDR insights spend use canonical ISO-4217 minor units and resume guard converts Meta offset-1 daily_budget", async () => {
    for (const currency of ["HUF", "COP", "IDR"] as const) {
      let updateCalled = false;
      const client = makeStubHttpClient((url, method) => {
        if (url.includes("/insights")) {
          return {
            body: {
              data: [
                {
                  action_values: [{ action_type: "purchase", value: "100000.00" }],
                  actions: [{ action_type: "purchase", value: "4" }],
                  campaign_id: `cmp_${currency}`,
                  campaign_name: `${currency} Campaign`,
                  clicks: "50",
                  impressions: "1000",
                  spend: "50000.00",
                },
              ],
            },
          };
        }
        if (method === "GET" && url.includes(`/cmp_${currency}`)) {
          return {
            body: {
              account_id: "555001",
              // Meta returns daily_budget in offset-1 integer units: "50000" = 50,000 HUF = 5,000,000 canonical minor units!
              daily_budget: "50000",
              id: `cmp_${currency}`,
              status: "PAUSED",
            },
          };
        }
        if (method === "POST" && url.includes(`/cmp_${currency}`)) {
          updateCalled = true;
          return { body: { success: true } };
        }
        return { body: {} };
      });

      const adapter = makeMetaAdsAdapter(client);
      const credentials = {
        accessToken: Redacted.make("tok_meta_fx"),
        currency,
        externalAccountId: "act_555001",
      };

      const rows = await Effect.runPromise(
        adapter.fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: credentials,
        }),
      );
      expect(rows).toHaveLength(1);
      // 50,000 major units * 100 canonical ISO minor units = 5,000,000 (NOT 50,000!)
      expect(rows[0]?.spendUsdCents).toBe(5_000_000);
      expect(rows[0]?.conversionValueUsdCents).toBe(10_000_000);
      expect(rows[0]?.currency).toBe(currency);

      // Resume guard: live Meta daily_budget="50000" (5,000,000 canonical minor) MUST be blocked
      // against approved budget of 100,000 canonical minor (1,000 major)!
      const resumeBlocked = await Effect.runPromise(
        adapter
          .applyAndVerify({
            credentials: credentials,
            field: "status",
            kind: "resumeCampaign",
            proposedDailyBudgetCents: 100_000,
            proposedValue: "ACTIVE",
            targetRef: `cmp_${currency}`,
          })
          .pipe(Effect.result),
      );
      expect(Result.isFailure(resumeBlocked)).toBe(true);
      expect(updateCalled).toBe(false);
    }
  });

  test("D6: Meta paginates all insights pages, TikTok sends MTD start_date/end_date/page_size and paginates, and X Ads paginates >20 campaigns across MTD chunks without swallowing stats errors", async () => {
    // 1. Meta Ads multi-page insights pagination
    const metaClient = makeStubHttpClient((url) => {
      const parsed = new URL(url);
      const after = parsed.searchParams.get("after");
      if (after === "cursor_p2") {
        return {
          body: {
            data: [
              {
                campaign_id: "m2",
                campaign_name: "Meta Page 2",
                clicks: "20",
                impressions: "200",
                spend: "30.00",
              },
            ],
            paging: { cursors: { after: "cursor_p2" } },
          },
        };
      }
      return {
        body: {
          data: [
            {
              campaign_id: "m1",
              campaign_name: "Meta Page 1",
              clicks: "10",
              impressions: "100",
              spend: "20.00",
            },
          ],
          paging: {
            cursors: { after: "cursor_p2" },
            next: "https://graph.facebook.com/v27.0/act_1/insights?after=cursor_p2",
          },
        },
      };
    });
    const metaRows = await Effect.runPromise(
      makeMetaAdsAdapter(metaClient).fetchCampaignSnapshots({
        attributionWindow: "7d_click",
        conversionAction: "purchase",
        credentials: {
          accessToken: Redacted.make("tok_m"),
          currency: "USD",
          externalAccountId: "act_1",
        },
      }),
    );
    expect(metaRows.map((row) => row.externalCampaignId)).toEqual(["m1", "m2"]);
    expect(metaRows.reduce((sum, row) => sum + row.spendUsdCents, 0)).toBe(5_000);

    // 2. TikTok Ads MTD bounds (start_date, end_date, page_size) + multi-page report pagination
    const seenTikTokUrls: string[] = [];
    const ttClient = makeStubHttpClient((url) => {
      seenTikTokUrls.push(url);
      const parsed = new URL(url);
      const page = Number(parsed.searchParams.get("page") ?? "1");
      if (page === 1) {
        return {
          body: {
            code: 0,
            data: {
              list: [
                {
                  dimensions: { campaign_id: "tt_1" },
                  metrics: {
                    campaign_name: "TT P1",
                    clicks: "10",
                    conversion: "1",
                    impressions: "100",
                    spend: "40.00",
                  },
                },
              ],
              page_info: { page: 1, page_size: 1000, total_number: 2, total_page: 2 },
            },
            message: "OK",
          },
        };
      }
      return {
        body: {
          code: 0,
          data: {
            list: [
              {
                dimensions: { campaign_id: "tt_2" },
                metrics: {
                  campaign_name: "TT P2",
                  clicks: "15",
                  conversion: "2",
                  impressions: "200",
                  spend: "60.00",
                },
              },
            ],
            page_info: { page: 2, page_size: 1000, total_number: 2, total_page: 2 },
          },
          message: "OK",
        },
      };
    });
    const ttRows = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 11, 21, 15, 30, 0));
        return yield* makeTikTokAdsAdapter(ttClient).fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_tt"),
            currency: "EUR",
            externalAccountId: "70001",
          },
        });
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(ttRows.map((row) => row.externalCampaignId)).toEqual(["tt_1", "tt_2"]);
    expect(ttRows.reduce((sum, row) => sum + row.spendUsdCents, 0)).toBe(10_000);
    expect(seenTikTokUrls).toHaveLength(2);
    const firstTtUrl = new URL(seenTikTokUrls[0] ?? "https://x.test");
    expect(firstTtUrl.searchParams.get("start_date")).toBe("2026-12-01");
    expect(firstTtUrl.searchParams.get("end_date")).toBe("2026-12-21");
    expect(firstTtUrl.searchParams.get("page_size")).toBe("1000");

    // 3. X Ads paginates 25 campaigns (>20), splits Dec 1..21 into 3 x <=7d chunks, batches 20+5, and sums all
    const seenStatsWindows = new Set<string>();
    const seenEntityBatches: string[][] = [];
    let failXStats = false;
    const xClient = makeStubHttpClient((url) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/campaigns")) {
        const cursor = parsed.searchParams.get("cursor");
        if (cursor === "x_page_2") {
          return {
            body: {
              data: Array.from({ length: 5 }, (_, index) => ({
                entity_status: "ACTIVE",
                id: `xc_${String(index + 21)}`,
                name: `Camp ${String(index + 21)}`,
              })),
              next_cursor: null,
            },
          };
        }
        return {
          body: {
            data: Array.from({ length: 20 }, (_, index) => ({
              entity_status: "ACTIVE",
              id: `xc_${String(index + 1)}`,
              name: `Camp ${String(index + 1)}`,
            })),
            next_cursor: "x_page_2",
          },
        };
      }
      if (parsed.pathname.endsWith("/active_entities")) {
        return {
          body: {
            data: Array.from({ length: 25 }, (_, index) =>
              activeXCampaign(`xc_${String(index + 1)}`),
            ),
          },
        };
      }
      if (parsed.pathname.includes("/stats/accounts/")) {
        if (failXStats) {
          return { body: { errors: [{ message: "Internal error" }] }, status: 500 };
        }
        const startTime = parsed.searchParams.get("start_time") ?? "";
        const endTime = parsed.searchParams.get("end_time") ?? "";
        seenStatsWindows.add(`${startTime}..${endTime}`);
        const ids = (parsed.searchParams.get("entity_ids") ?? "").split(",").filter(Boolean);
        seenEntityBatches.push(ids);
        return {
          body: {
            data: ids.map((id) => ({
              id,
              id_data: [
                {
                  metrics: {
                    billing: { billed_charge_local_micro: [1_000_000] }, // $1.00 per campaign per 7d chunk
                    engagement: { clicks: [1], impressions: [10] },
                  },
                },
              ],
            })),
          },
        };
      }
      return { body: {} };
    });

    const xAdapter = makeXAdsAdapter(xClient, {
      consumerKey: "ck_x",
      consumerSecret: "cs_x",
      enabled: true,
    });
    const xCreds = {
      accessToken: Redacted.make("tok_x:sec_x"),
      currency: "USD",
      externalAccountId: "18ce54d4x5t",
    };

    const xRows = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 11, 21, 15, 30, 0));
        return yield* xAdapter.fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: xCreds,
        });
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(xRows).toHaveLength(25);
    // Dec 1 00:00Z -> Dec 8 00:00Z -> Dec 15 00:00Z -> Dec 21 16:00Z = 3 chunks
    expect(seenStatsWindows.size).toBe(3);
    expect(seenStatsWindows.has("2026-12-01T00:00:00Z..2026-12-08T00:00:00Z")).toBe(true);
    expect(seenStatsWindows.has("2026-12-08T00:00:00Z..2026-12-15T00:00:00Z")).toBe(true);
    expect(seenStatsWindows.has("2026-12-15T00:00:00Z..2026-12-21T16:00:00Z")).toBe(true);
    // 3 chunks * 2 batches (20 + 5) = 6 stats requests
    expect(seenEntityBatches).toHaveLength(6);
    // Each of 25 campaigns spent $1.00 across 3 chunks = $3.00 (300 cents) -> total $75.00 (7500 cents)
    expect(xRows.every((row) => row.spendUsdCents === 300)).toBe(true);
    expect(xRows.reduce((sum, row) => sum + row.spendUsdCents, 0)).toBe(7_500);

    // X Ads stats error MUST propagate instead of silently writing 0 spend!
    failXStats = true;
    const xStatsErr = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 11, 21, 15, 30, 0));
        return yield* xAdapter
          .fetchCampaignSnapshots({
            attributionWindow: "7d_click",
            conversionAction: "purchase",
            credentials: xCreds,
          })
          .pipe(Effect.result);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(Result.isFailure(xStatsErr)).toBe(true);
  });

  test("X Ads counts what a deleted campaign spent this month, and leaves out deleted ones that spent nothing", async () => {
    const campaigns = [
      { deleted: false, id: "xc_live", name: "Live" },
      { deleted: true, id: "xc_deleted", name: "Deleted" },
      { deleted: true, id: "xc_deleted_last_year", name: "Old" },
    ];
    const client = makeStubHttpClient((url) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith("/campaigns")) {
        const withDeleted = searchParams.get("with_deleted") === "true";

        return {
          body: {
            data: campaigns.filter((camp) => withDeleted || !camp.deleted),
            next_cursor: null,
          },
        };
      }
      if (pathname.endsWith("/active_entities")) {
        return { body: { data: campaigns.map((camp) => activeXCampaign(camp.id)) } };
      }

      return {
        body: {
          data: (searchParams.get("entity_ids") ?? "").split(",").map((id) => ({
            id,
            id_data: [
              {
                metrics: {
                  billing: {
                    billed_charge_local_micro: id === "xc_deleted_last_year" ? null : [7_000_000],
                  },
                  engagement: { clicks: null, impressions: null },
                },
              },
            ],
          })),
        },
      };
    });
    const rows = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 11, 3, 12));

        return yield* makeXAdsAdapter(client, {
          consumerKey: "ck_x",
          consumerSecret: "cs_x",
          enabled: true,
        }).fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_x:sec_x"),
            currency: "USD",
            externalAccountId: "18ce54d4x5t",
          },
        });
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(rows.map((row) => [row.externalCampaignId, row.spendUsdCents])).toEqual([
      ["xc_live", 700],
      ["xc_deleted", 700],
    ]);
  });

  test("D14: TikTok Ads and X Ads refuse resuming a paused campaign whose live daily budget exceeds the approved cap", async () => {
    // 1. TikTok Ads resume guard
    let ttStatusUpdateCalls = 0;
    let ttLiveBudget = 120; // $120.00/day = 12,000 minor units
    let ttLiveStatus = "DISABLE";
    const ttClient = makeStubHttpClient((url) => {
      if (url.includes("/campaign/get/")) {
        return {
          body: {
            code: 0,
            data: {
              list: [
                {
                  budget: ttLiveBudget,
                  budget_mode: "BUDGET_MODE_DAY",
                  campaign_id: "tt_resume_1",
                  operation_status: ttLiveStatus,
                },
              ],
            },
            message: "OK",
          },
        };
      }
      if (url.includes("/campaign/status/update/")) {
        ttStatusUpdateCalls += 1;
        ttLiveStatus = "ENABLE";
        return { body: { code: 0, data: {}, message: "OK" } };
      }
      return { body: { code: 0, data: {}, message: "OK" } };
    });

    const ttAdapter = makeTikTokAdsAdapter(ttClient);
    const ttBlocked = await Effect.runPromise(
      ttAdapter
        .applyAndVerify({
          credentials: {
            accessToken: Redacted.make("tok_tt"),
            currency: "USD",
            externalAccountId: "70001",
          },
          field: "status",
          kind: "resumeCampaign",
          proposedDailyBudgetCents: 5_000, // $50 approved cap < $120 live budget!
          proposedValue: "ENABLE",
          targetRef: "tt_resume_1",
        })
        .pipe(Effect.result),
    );
    expect(Result.isFailure(ttBlocked)).toBe(true);
    expect(ttStatusUpdateCalls).toBe(0);

    // Lower live budget within approved cap -> resume succeeds
    ttLiveBudget = 40;
    const ttAllowed = await Effect.runPromise(
      ttAdapter.applyAndVerify({
        credentials: {
          accessToken: Redacted.make("tok_tt"),
          currency: "USD",
          externalAccountId: "70001",
        },
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 5_000,
        proposedValue: "ENABLE",
        targetRef: "tt_resume_1",
      }),
    );
    expect(ttAllowed.liveVerifiedValue).toBe("ENABLE");
    expect(ttStatusUpdateCalls).toBe(1);

    // 2. X Ads resume guard
    let xStatusUpdateCalls = 0;
    let xLiveBudgetMicros = 120_000_000; // $120.00/day = 12,000 minor units
    let xLiveStatus = "PAUSED";
    const xClient = makeStubHttpClient((url, method) => {
      if (method === "GET" && url.includes("/campaigns/xc_resume_1")) {
        return {
          body: {
            data: {
              daily_budget_amount_local_micro: xLiveBudgetMicros,
              entity_status: xLiveStatus,
              id: "xc_resume_1",
            },
          },
        };
      }
      if (method === "PUT" && url.includes("/campaigns/xc_resume_1")) {
        xStatusUpdateCalls += 1;
        xLiveStatus = "ACTIVE";
        return {
          body: {
            data: {
              daily_budget_amount_local_micro: xLiveBudgetMicros,
              entity_status: xLiveStatus,
              id: "xc_resume_1",
            },
          },
        };
      }
      return { body: { data: {} } };
    });

    const xAdapter = makeXAdsAdapter(xClient, {
      consumerKey: "ck_x",
      consumerSecret: "cs_x",
      enabled: true,
    });
    const xBlocked = await Effect.runPromise(
      xAdapter
        .applyAndVerify({
          credentials: {
            accessToken: Redacted.make("tok_x:sec_x"),
            currency: "USD",
            externalAccountId: "18ce54d4x5t",
          },
          field: "status",
          kind: "resumeCampaign",
          proposedDailyBudgetCents: 5_000, // $50 approved cap < $120 live budget!
          proposedValue: "ACTIVE",
          targetRef: "xc_resume_1",
        })
        .pipe(Effect.result),
    );
    expect(Result.isFailure(xBlocked)).toBe(true);
    expect(xStatusUpdateCalls).toBe(0);

    // Lower live budget within approved cap -> resume succeeds
    xLiveBudgetMicros = 40_000_000;
    const xAllowed = await Effect.runPromise(
      xAdapter.applyAndVerify({
        credentials: {
          accessToken: Redacted.make("tok_x:sec_x"),
          currency: "USD",
          externalAccountId: "18ce54d4x5t",
        },
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 5_000,
        proposedValue: "ACTIVE",
        targetRef: "xc_resume_1",
      }),
    );
    expect(xAllowed.liveVerifiedValue).toBe("ACTIVE");
    expect(xStatusUpdateCalls).toBe(1);
  });

  test("R3-F4: Meta, TikTok, and Google Ads fail closed on resume when live daily budget is absent, zero, or infinite with zero write calls", async () => {
    // 1. Meta Ads: missing daily_budget (lifetime / ad-set budget campaign) or zero daily_budget must refuse with 0 writes
    let metaWrites = 0;
    let metaLiveDailyBudget: string | undefined;
    let metaLiveStatus = "PAUSED";
    const metaClient = makeStubHttpClient((url, method) => {
      if (method === "GET" && url.includes("/cmp_meta_guard")) {
        return {
          body: {
            account_id: "555002",
            ...(metaLiveDailyBudget !== undefined ? { daily_budget: metaLiveDailyBudget } : {}),
            id: "cmp_meta_guard",
            status: metaLiveStatus,
          },
        };
      }
      if (method === "POST" && url.includes("/cmp_meta_guard")) {
        metaWrites += 1;
        metaLiveStatus = "ACTIVE";
        return { body: { success: true } };
      }
      return { body: {} };
    });

    const metaAdapter = makeMetaAdsAdapter(metaClient);
    const metaCreds = {
      accessToken: Redacted.make("tok_meta_guard"),
      currency: "USD",
      externalAccountId: "act_555002",
    };

    for (const badBudget of [undefined, "0", "not-a-number"] as const) {
      metaLiveDailyBudget = badBudget;
      const refused = await Effect.runPromise(
        metaAdapter
          .applyAndVerify({
            credentials: metaCreds,
            field: "status",
            kind: "resumeCampaign",
            proposedDailyBudgetCents: 100, // $1.00/day approved cap
            proposedValue: "ACTIVE",
            targetRef: "cmp_meta_guard",
          })
          .pipe(Effect.result),
      );
      expect(Result.isFailure(refused)).toBe(true);
      expect(metaWrites).toBe(0);
    }

    // Positive live daily_budget within approved cap succeeds
    metaLiveDailyBudget = "100";
    const metaAllowed = await Effect.runPromise(
      metaAdapter.applyAndVerify({
        credentials: metaCreds,
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 100,
        proposedValue: "ACTIVE",
        targetRef: "cmp_meta_guard",
      }),
    );
    expect(metaAllowed.liveVerifiedValue).toBe("ACTIVE");
    expect(metaWrites).toBe(1);

    // 2. TikTok Ads: BUDGET_MODE_INFINITE + budget: 0, BUDGET_MODE_TOTAL, missing budget_mode, or budget: 0 must refuse with 0 writes
    let ttWrites = 0;
    let ttBudget: number | undefined = 0;
    let ttBudgetMode: string | undefined = "BUDGET_MODE_INFINITE";
    let ttStatus = "DISABLE";
    const ttClient = makeStubHttpClient((url) => {
      if (url.includes("/campaign/get/")) {
        return {
          body: {
            code: 0,
            data: {
              list: [
                {
                  ...(ttBudget !== undefined ? { budget: ttBudget } : {}),
                  ...(ttBudgetMode !== undefined ? { budget_mode: ttBudgetMode } : {}),
                  campaign_id: "tt_guard_1",
                  operation_status: ttStatus,
                },
              ],
            },
            message: "OK",
          },
        };
      }
      if (url.includes("/campaign/status/update/")) {
        ttWrites += 1;
        ttStatus = "ENABLE";
        return { body: { code: 0, data: {}, message: "OK" } };
      }
      return { body: { code: 0, data: {}, message: "OK" } };
    });

    const ttAdapter = makeTikTokAdsAdapter(ttClient);
    const ttCreds = {
      accessToken: Redacted.make("tok_tt_guard"),
      currency: "USD",
      externalAccountId: "70002",
    };

    for (const badCase of [
      { budget: 0, budgetMode: "BUDGET_MODE_INFINITE" },
      { budget: 40, budgetMode: "BUDGET_MODE_TOTAL" },
      { budget: 40, budgetMode: undefined },
      { budget: 0, budgetMode: "BUDGET_MODE_DAY" },
      { budget: undefined, budgetMode: "BUDGET_MODE_DAY" },
    ] as const) {
      ttBudget = badCase.budget;
      ttBudgetMode = badCase.budgetMode;
      const refused = await Effect.runPromise(
        ttAdapter
          .applyAndVerify({
            credentials: ttCreds,
            field: "status",
            kind: "resumeCampaign",
            proposedDailyBudgetCents: 5_000,
            proposedValue: "ENABLE",
            targetRef: "tt_guard_1",
          })
          .pipe(Effect.result),
      );
      expect(Result.isFailure(refused)).toBe(true);
      expect(ttWrites).toBe(0);
    }

    // Dynamic daily budget mode with positive live budget within cap succeeds
    ttBudget = 45;
    ttBudgetMode = "BUDGET_MODE_DYNAMIC_DAILY_BUDGET";
    const ttAllowed = await Effect.runPromise(
      ttAdapter.applyAndVerify({
        credentials: ttCreds,
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 5_000,
        proposedValue: "ENABLE",
        targetRef: "tt_guard_1",
      }),
    );
    expect(ttAllowed.liveVerifiedValue).toBe("ENABLE");
    expect(ttWrites).toBe(1);

    // 3. Google Ads: missing amountMicros, zero amountMicros, or over-cap amountMicros must refuse with 0 writes
    let googleWrites = 0;
    let googleAmountMicros: string | undefined;
    let googleStatus = "PAUSED";
    const googleClient = makeStubHttpClient((url) => {
      if (url.includes("/googleAds:search")) {
        return {
          body: {
            results: [
              {
                campaign: {
                  resourceName: "customers/1234567890/campaigns/9001",
                  status: googleStatus,
                },
                ...(googleAmountMicros !== undefined
                  ? {
                      campaignBudget: {
                        amountMicros: googleAmountMicros,
                        resourceName: "customers/1234567890/campaignBudgets/8001",
                      },
                    }
                  : {}),
              },
            ],
          },
        };
      }
      if (url.includes("/campaigns:mutate")) {
        googleWrites += 1;
        googleStatus = "ENABLED";
        return {
          body: {
            results: [{ resourceName: "customers/1234567890/campaigns/9001" }],
          },
        };
      }
      return { body: {} };
    });

    const googleAdapter = makeGoogleAdsAdapter(googleClient);
    const googleCreds = {
      accessToken: Redacted.make("tok_g_guard"),
      currency: "USD",
      externalAccountId: "123-456-7890",
    };

    for (const badMicros of [undefined, "0", "abc", "120000000"] as const) {
      googleAmountMicros = badMicros;
      const refused = await Effect.runPromise(
        googleAdapter
          .applyAndVerify({
            credentials: googleCreds,
            field: "status",
            kind: "resumeCampaign",
            proposedDailyBudgetCents: 5_000, // $50.00 approved cap
            proposedValue: "ENABLED",
            targetRef: "customers/1234567890/campaigns/9001",
          })
          .pipe(Effect.result),
      );
      expect(Result.isFailure(refused)).toBe(true);
      expect(googleWrites).toBe(0);
    }

    // Positive amountMicros within cap ($40.00 = 40,000,000 micros <= $50.00) succeeds
    googleAmountMicros = "40000000";
    const googleAllowed = await Effect.runPromise(
      googleAdapter.applyAndVerify({
        credentials: googleCreds,
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 5_000,
        proposedValue: "ENABLED",
        targetRef: "customers/1234567890/campaigns/9001",
      }),
    );
    expect(googleAllowed.liveVerifiedValue).toBe("ENABLED");
    expect(googleWrites).toBe(1);
  });

  test("a2 D5: REST /v1/ads/change-sheets runs domain first, stays in sync with web-app ApproveAdChange, blocks non-owner approver reject/rollback, and sends owner approval emails", async () => {
    const wsId = WorkspaceId.make("ws_rest_sync");
    const ownerId = UserId.make("usr_rest_owner");

    const { dispose, handler, mailer, runtime, runtimeWithAuth } = await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const platformStore = yield* PlatformStore;
        const opStore = yield* OperationalStore;
        const mailerSvc = yield* Mailer;

        yield* opStore.upsertMembership({
          email: "owner-sync@peal.example",
          mfaEnabled: true,
          name: "Sync Owner",
          role: "owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* auth.registerSession({
          email: "owner-sync@peal.example",
          emailVerified: true,
          role: "owner",
          secondFactor: true,
          token: "sess_sync_owner",
          userId: ownerId,
          workspaceId: wsId,
        });
        yield* auth.registerSession({
          email: "approver-sync@peal.example",
          emailVerified: true,
          role: "approver",
          secondFactor: true,
          token: "sess_sync_approver",
          userId: UserId.make("usr_rest_approver"),
          workspaceId: wsId,
        });
        yield* auth.registerApiKey({
          apiKeyId: ApiKeyId.make("key_sync_agent"),
          revoked: false,
          role: "editor",
          scopes: ["workspace:read", "ads:read", "ads:propose"],
          secret: "peal_sk_sync_agent",
          userId: UserId.make("usr_rest_agent"),
          workspaceId: wsId,
        });

        const payments = makePaymentProviderMemory();
        const dispatcher = makePublishDispatcherMemory();
        const executor = makeAdExecutorMemory({ currentDailyBudgetCents: 1_000 });
        const runtimeObj = makePealRuntimeInMemory();

        const infra = Layer.mergeAll(
          Layer.succeed(AuthService, auth),
          Layer.succeed(PlatformStore, platformStore),
          Layer.succeed(OperationalStore, opStore),
          Layer.succeed(Mailer, mailerSvc),
          PostHogServiceMemory,
          ServerConfigTest({
            apiUrl: "https://api.peal.example",
            appUrl: "https://app.peal.example",
          }),
        );
        const externals = Layer.mergeAll(
          SessionLive,
          ErasureNotifierLive,
          ReconnectAlertsLive,
          payments.layer,
          dispatcher.layer,
          executor.layer,
        ).pipe(Layer.provide(infra));
        const runtimeWithAuth = Layer.mergeAll(
          infra,
          externals,
          runtimeObj.layer.pipe(Layer.provide(externals)),
        );
        const routesLayer = PealServerRoutes.pipe(Layer.provide(runtimeWithAuth));
        const web = HttpRouter.toWebHandler(routesLayer);

        return {
          dispose: web.dispose,
          handler: web.handler,
          mailer: mailerSvc,
          runtime: runtimeObj,
          runtimeWithAuth,
        };
      }).pipe(
        Effect.provide([
          AuthServiceMemory,
          PlatformStoreMemory,
          OperationalStoreMemory,
          MailerMemory,
          ServerConfigTest({}),
        ]),
      ),
    );

    try {
      // 1. Configuring safety on an unconnected ad account fails with 404 (domain is authoritative!)
      const unconnectedSafety = await handler(
        new Request("https://api.peal.example/v1/ads/accounts/ad_not_connected", {
          body: JSON.stringify({
            currency: "EUR",
            dailyBudgetCapMinorUnits: 5_000,
            enableWrites: true,
            monthlySpendCeilingMinorUnits: 500_000,
          }),
          headers: {
            authorization: "Bearer sess_sync_owner",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(unconnectedSafety.status).toBe(404);

      // 2. Connect ad_sync_1 with EUR via domain & configure writes via domain (web app path)
      const connRes = await handler(
        new Request("https://api.peal.example/v1/ConnectAdAccount", {
          body: JSON.stringify({
            input: {
              adAccountId: "ad_sync_1",
              currency: "EUR",
              defaultAttributionWindow: "1d_view_7d_click",
              displayName: "EU Sync Ads",
              externalAccountId: "act_eu_sync",
              network: "meta",
              vaultRef: "vault:eu:sync",
              workspaceId: wsId,
            },
          }),
          headers: {
            authorization: "Bearer sess_sync_owner",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(connRes.status).toBe(200);
      await Effect.runPromise(
        syncIdleAdAccount(wsId, AdAccountId.make("ad_sync_1")).pipe(
          Effect.provide(runtimeWithAuth),
        ),
      );

      // Mismatched currency in PATCH /v1/ads/accounts/ad_sync_1 must be rejected with 400
      const wrongCurrencySafety = await handler(
        new Request("https://api.peal.example/v1/ads/accounts/ad_sync_1", {
          body: JSON.stringify({
            currency: "USD",
            dailyBudgetCapMinorUnits: 5_000,
            enableWrites: true,
            monthlySpendCeilingMinorUnits: 500_000,
          }),
          headers: {
            authorization: "Bearer sess_sync_owner",
            "content-type": "application/json",
          },
          method: "PATCH",
        }),
      );
      expect(wrongCurrencySafety.status).toBe(400);

      // Enable writes via domain ConfigureAdAccountWrites (app path, NOT PATCH REST!)
      const cfgRes = await handler(
        new Request("https://api.peal.example/v1/ConfigureAdAccountWrites", {
          body: JSON.stringify({
            input: {
              adAccountId: "ad_sync_1",
              dailyBudgetCapCents: 5_000,
              enableWrites: true,
              monthlySpendCeilingCents: 500_000,
              workspaceId: wsId,
            },
          }),
          headers: {
            authorization: "Bearer sess_sync_owner",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(cfgRes.status).toBe(200);

      // 3. Agent proposes Change Sheet via REST -> creates domain proposal AND sends owner approval email!
      const propRes = await handler(
        new Request("https://api.peal.example/v1/ads/change-sheets", {
          body: JSON.stringify({
            adAccountId: "ad_sync_1",
            currency: "EUR",
            currentDailyBudgetMinorUnits: 1_000,
            currentValue: "1000",
            field: "daily_budget",
            kind: "updateBudget",
            network: "meta",
            proposedDailyBudgetMinorUnits: 1_100,
            proposedValue: "1100",
            rationale: "Scale top EU adset",
            targetRef: "adset_eu_1",
          }),
          headers: {
            authorization: "Bearer peal_sk_sync_agent",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(propRes.status).toBe(200);
      const sheetId = Schema.decodeUnknownSync(ChangeSheetEnvelope)(await propRes.json()).data.id;

      const sentEmails = await Effect.runPromise(mailer.getSentEmails);
      expect(
        sentEmails.some(
          (sent) =>
            sent.to === "owner-sync@peal.example" &&
            sent.email.kind === "adChangePendingApproval" &&
            sent.email.reviewUrl.includes(sheetId),
        ),
      ).toBe(true);

      // 4. Non-owner approver MUST be forbidden (403) from approving, rejecting, or rolling back in REST
      const approverReject = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/reject`, {
          body: JSON.stringify({ reason: "Approver trying to reject" }),
          headers: {
            authorization: "Bearer sess_sync_approver",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approverReject.status).toBe(403);

      const approverApprove = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 1_100 }),
          headers: {
            authorization: "Bearer sess_sync_approver",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(approverApprove.status).toBe(403);

      // Peal reads the campaign's live budget before an owner can approve a change to it
      await waitForCurrentBudget(handler, {
        changeSheetUrl: `https://api.peal.example/v1/ads/change-sheets/${sheetId}`,
        token: "peal_sk_sync_agent",
      });

      // 5. Owner approves in the web app (/v1/ApproveAdChange) -> REST GET reflects live domain status!
      const appApproveRes = await handler(
        new Request("https://api.peal.example/v1/ApproveAdChange", {
          body: JSON.stringify({
            input: {
              adAccountId: "ad_sync_1",
              expectedDailyBudgetCents: 1_100,
              proposalId: sheetId,
              workspaceId: wsId,
            },
          }),
          headers: {
            authorization: "Bearer sess_sync_owner",
            "content-type": "application/json",
          },
          method: "POST",
        }),
      );
      expect(appApproveRes.status).toBe(200);

      let polled = { approvedBy: null as string | null, status: "pendingApproval" };
      for (let index = 0; index < 20 && polled.status !== "verified"; index += 1) {
        await Effect.runPromise(runtime.control.drain);
        const getRes = await handler(
          new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}`, {
            headers: { authorization: "Bearer peal_sk_sync_agent" },
            method: "GET",
          }),
        );
        expect(getRes.status).toBe(200);
        const body = Schema.decodeUnknownSync(ChangeSheetEnvelope)(await getRes.json());
        polled = { approvedBy: body.data.approvedBy, status: body.data.status };
        if (polled.status !== "verified") {
          await Bun.sleep(10);
        }
      }
      expect(polled.status).toBe("verified");
      expect(polled.approvedBy).toBe(ownerId);

      // Subsequent REST approve MUST fail with 409 CONFLICT (no double approval / state drift!)
      const dupApprove = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/approve`, {
          body: JSON.stringify({ expectedDailyBudgetMinorUnits: 1_100 }),
          headers: { authorization: "Bearer sess_sync_owner", "content-type": "application/json" },
          method: "POST",
        }),
      );
      expect(dupApprove.status).toBe(409);
      expect(Schema.decodeUnknownSync(ErrorEnvelope)(await dupApprove.json()).error.code).toBe(
        "CONFLICT",
      );

      // Non-owner approver CANNOT roll back verified change sheet -> 403
      const approverRollback = await handler(
        new Request(`https://api.peal.example/v1/ads/change-sheets/${sheetId}/rollback`, {
          headers: { authorization: "Bearer sess_sync_approver" },
          method: "POST",
        }),
      );
      expect(approverRollback.status).toBe(403);
    } finally {
      await dispose();
    }
  });
});
