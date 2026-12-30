import * as TikTokBusinessRetry from "@distilled.cloud/tiktok-business/Retry";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  CreateWorkspace,
  DisconnectAdAccount,
  Forbidden,
  PealApi,
} from "@peal/domain";
import type { AdNetwork, AttributionWindow } from "@peal/shared/Ads";
import { AdAccountId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type {
  AdCampaignMetricRow,
  AdCredentials,
  AdNetworkAdapter,
  DailyAdCampaignMetricRow,
} from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreError, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import type { PlatformStoreShape } from "../src/db/PlatformStore.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";

const PaidAdsResponseSchema = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      adAccountId: Schema.String,
      adId: Schema.NullOr(Schema.String),
      adSetId: Schema.NullOr(Schema.String),
      attributionWindow: Schema.String,
      campaignId: Schema.String,
      clicks: Schema.Int,
      conversionAction: Schema.String,
      conversionValueMinorUnits: Schema.NullOr(Schema.Int),
      conversions: Schema.Finite,
      cpcMinorUnits: Schema.NullOr(Schema.Int),
      cpmMinorUnits: Schema.NullOr(Schema.Int),
      ctr: Schema.NullOr(Schema.Finite),
      currency: Schema.String,
      day: Schema.String,
      deltaSeq: Schema.Int,
      impressions: Schema.Int,
      isFinalized: Schema.Boolean,
      linkedPostId: Schema.NullOr(Schema.String),
      nativeBoostPostRef: Schema.NullOr(Schema.String),
      network: Schema.String,
      organizationId: Schema.String,
      profileId: Schema.NullOr(Schema.String),
      reach: Schema.NullOr(Schema.Int),
      roas: Schema.NullOr(Schema.Finite),
      scope: Schema.Literal("paid"),
      spendMinorUnits: Schema.Int,
      syncedAt: Schema.String,
    }),
  ),
  pagination: Schema.Struct({
    hasMore: Schema.Boolean,
    nextCursor: Schema.NullOr(Schema.String),
  }),
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
});

const DeltaResponseSchema = Schema.Struct({
  data: Schema.Struct({
    cursor: Schema.String,
    hasMore: Schema.Boolean,
    nextCursor: Schema.String,
    paidAds: Schema.Array(
      Schema.Struct({
        adAccountId: Schema.String,
        campaignId: Schema.String,
        cpcMinorUnits: Schema.NullOr(Schema.Int),
        cpmMinorUnits: Schema.NullOr(Schema.Int),
        ctr: Schema.NullOr(Schema.Finite),
        currency: Schema.String,
        day: Schema.String,
        deltaSeq: Schema.Int,
        isFinalized: Schema.Boolean,
        network: Schema.String,
        reach: Schema.NullOr(Schema.Int),
        roas: Schema.NullOr(Schema.Finite),
        spendMinorUnits: Schema.Int,
      }),
    ),
    paidAdsIncluded: Schema.Boolean,
  }),
});

const GoogleSearchBodySchema = Schema.fromJsonString(
  Schema.Struct({
    pageToken: Schema.optionalKey(Schema.String),
    query: Schema.String,
  }),
);

interface CapturedLogEntry {
  readonly annotations: Readonly<Record<string, string>>;
  readonly level: string;
  readonly message: string;
}

const makeLogCapture = () => {
  const entries: CapturedLogEntry[] = [];
  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const normalizedAnnotations: Record<string, string> = {};
    for (const [key, value] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      normalizedAnnotations[key] = String(value);
    }

    entries.push({
      annotations: normalizedAnnotations,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return {
    entries,
    layer: Logger.layer([logger]),
  };
};

const extractRequestBodyText = (body: { readonly _tag: string }): string => {
  if (body._tag === "Uint8Array" && "body" in body && body.body instanceof Uint8Array) {
    return new TextDecoder().decode(body.body);
  }
  return "";
};

const makeStubHttpClient = (
  handler: (input: {
    readonly bodyText: string;
    readonly method: string;
    readonly url: string;
  }) => { readonly body: unknown; readonly status?: number },
): HttpClient.HttpClient =>
  HttpClient.make((request) => {
    const bodyText = extractRequestBodyText(request.body);
    const response = handler({ bodyText, method: request.method, url: request.url });

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(response.body), {
          headers: { "content-type": "application/json" },
          status: response.status ?? 200,
        }),
      ),
    );
  });

const StubSocialRegistry: Layer.Layer<SocialAdapterRegistry> = Layer.succeed(
  SocialAdapterRegistry,
  {
    all: [],
    get: (platform) => ({
      fetchNativePosts: () => Effect.succeed([]),
      platform,
      publish: () =>
        Effect.fail(
          new SocialAdapterError({ kind: "content_rejected", platform, reason: "unused" }),
        ),
      verifyLive: () =>
        Effect.fail(
          new SocialAdapterError({ kind: "verification_unconfirmed", platform, reason: "unused" }),
        ),
    }),
  },
);

type DailyFetchCall = {
  readonly attributionWindow: AttributionWindow;
  readonly conversionAction: string;
  readonly credentials: AdCredentials;
  readonly network: AdNetwork;
  readonly since: string;
  readonly until: string;
};

const makeWorkerHarness = (options: {
  readonly adapters?: Partial<Record<AdNetwork, AdNetworkAdapter>>;
  readonly fetchCampaignSnapshots?: (
    network: AdNetwork,
    credentials: AdCredentials,
    attributionWindow: AttributionWindow,
    conversionAction: string,
  ) => Effect.Effect<readonly AdCampaignMetricRow[], AdAdapterError>;
  readonly fetchDailyCampaignMetrics?: (
    call: DailyFetchCall,
  ) => Effect.Effect<readonly DailyAdCampaignMetricRow[], AdAdapterError>;
  readonly wrapPlatformStore?: (inner: PlatformStoreShape) => PlatformStoreShape;
}) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const baseMs = Date.UTC(2026, 11, 18, 12, 0, 0);
    yield* TestClock.setTime(baseMs);

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const platformLayer =
      options.wrapPlatformStore !== undefined
        ? Layer.effect(PlatformStore, Effect.map(PlatformStore, options.wrapPlatformStore)).pipe(
            Layer.provide(PlatformStoreMemory),
          )
        : PlatformStoreMemory;

    const adRegistryLayer = Layer.succeed(AdAdapterRegistry, {
      get: (network): AdNetworkAdapter => {
        const custom = options.adapters?.[network];
        if (custom !== undefined) {
          return custom;
        }
        return {
          applyAndVerify: () =>
            Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
          fetchCampaignSnapshots: ({ attributionWindow, conversionAction, credentials }) =>
            options.fetchCampaignSnapshots !== undefined
              ? options.fetchCampaignSnapshots(
                  network,
                  credentials,
                  attributionWindow,
                  conversionAction,
                )
              : Effect.succeed([]),
          ...(options.fetchDailyCampaignMetrics !== undefined
            ? {
                fetchDailyCampaignMetrics: ({
                  attributionWindow,
                  conversionAction,
                  credentials,
                  since,
                  until,
                }) =>
                  options.fetchDailyCampaignMetrics
                    ? options.fetchDailyCampaignMetrics({
                        attributionWindow,
                        conversionAction,
                        credentials,
                        network,
                        since,
                        until,
                      })
                    : Effect.succeed([]),
              }
            : {}),
          network,
          readCampaignBudget: () =>
            Effect.succeed({
              active: false,
              budgetRef: "synthetic-budget",
              dailyBudgetCents: 5000,
            }),
          rollbackChange: () =>
            Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
        };
      },
    });

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      OperationalStoreMemory,
      platformLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      StubSocialRegistry,
      adRegistryLayer,
      Layer.succeed(Clock.Clock, clock),
    );
    const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const infraWithVault = Layer.mergeAll(baseInfra, vaultLayer);
    const externals = Layer.mergeAll(
      SessionLive,
      ErasureCascadeLive,
      ReconnectAlertsLive,
      payments.layer,
      dispatcher.layer,
      adExec.layer,
    ).pipe(Layer.provide(infraWithVault));
    const fullLayer = Layer.mergeAll(
      infraWithVault,
      externals,
      runtime.layer.pipe(Layer.provide(externals)),
    );

    const built = yield* Layer.build(fullLayer);
    const sharedLayer = Layer.succeedContext(built);
    const routesLayer = PealServerRoutes.pipe(Layer.provide(sharedLayer));
    const { dispose, handler } = HttpRouter.toWebHandler(routesLayer, { disableLogger: true });
    yield* Effect.addFinalizer(() => Effect.promise(dispose));

    const workspaceId = WorkspaceId.make("ws_paid_daily");
    const ownerId = UserId.make("usr_paid_owner");

    const { auth, opStore, peal, platformStore, vault } = yield* Effect.gen(function* () {
      const auth = yield* AuthService;
      const opStore = yield* OperationalStore;
      const platformStore = yield* PlatformStore;
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;

      return { auth, opStore, peal, platformStore, vault };
    }).pipe(Effect.provide(sharedLayer));

    yield* opStore.upsertMembership({
      email: "owner@paid-daily.example",
      mfaEnabled: true,
      name: "Paid Daily Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: "tok_person",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "tok_owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_paid_read"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "ads:read"],
      secret: "peal_sk_paid_read",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerApiKey({
      apiKeyId: ApiKeyId.make("key_organic_only"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read"],
      secret: "peal_sk_organic_only",
      userId: ownerId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Paid Daily Workspace",
        ownerId,
        slug: "paid-daily",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    return {
      baseMs,
      drain: runtime.control.drain,
      handler,
      opStore,
      ownerHeaders,
      peal,
      platformStore,
      sharedLayer,
      vault,
      workspaceId,
    };
  });

const connectTestAdAccount = (input: {
  readonly adAccountId: AdAccountId;
  readonly currency?: "USD" | "JPY" | "KWD";
  readonly displayName: string;
  readonly externalAccountId: string;
  readonly network: AdNetwork;
  readonly ownerHeaders: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    yield* input.peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId: input.adAccountId,
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        defaultAttributionWindow: "1d_view_7d_click",
        displayName: input.displayName,
        externalAccountId: input.externalAccountId,
        network: input.network,
        vaultRef: `vault/${input.adAccountId}`,
        workspaceId: input.workspaceId,
      }),
      { headers: input.ownerHeaders },
    );
    yield* input.vault.storeAdCredential({
      accountRefId: input.adAccountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.adAccountId}`),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        externalAccountId: input.externalAccountId,
      },
      expiresAtMs: null,
      network: input.network,
      refreshToken: null,
      workspaceId: input.workspaceId,
    });
  });

describe("PR E — Daily paid campaign metrics adapters & worker persistence", () => {
  it.effect("Meta's month spend includes campaigns that were archived or deleted", () =>
    Effect.gen(function* () {
      const httpClient = makeStubHttpClient(({ url }) => {
        const { pathname, searchParams } = new URL(url);
        expect(pathname.endsWith("/act_usd/insights")).toBe(true);
        expect(searchParams.get("date_preset")).toBe("this_month");

        // Meta counts them in the account's total, and never in a list it breaks down by `level`.
        return {
          body: {
            data: [
              searchParams.has("level")
                ? { campaign_id: "meta_live", campaign_name: "Live", spend: "120.00" }
                : { spend: "5120.00" },
            ],
          },
        };
      });
      const meta = makeMetaAdsAdapter(httpClient);
      const credentials: AdCredentials = {
        accessToken: Redacted.make("tok_meta_test"),
        currency: "USD",
        externalAccountId: "act_usd",
      };
      const rows = yield* meta.fetchCampaignSnapshots({
        attributionWindow: "7d_click",
        conversionAction: "purchase",
        credentials,
      });

      expect(rows.map((row) => row.spendUsdCents)).toEqual([12_000]);
      const monthSpend = yield* meta.fetchMonthSpend?.(credentials) ?? Effect.die("missing");
      expect(monthSpend).toBe(512_000);
    }),
  );

  it.effect(
    "Meta adapter sends time_increment=1, time_range, level=campaign, fields, paginates, keeps MTD fetchCampaignSnapshots unchanged, and converts JPY & KWD cleanly",
    () =>
      Effect.gen(function* () {
        const requests: URL[] = [];

        const httpClient = makeStubHttpClient(({ url }) => {
          const parsed = new URL(url);
          if (parsed.pathname.endsWith("/insights")) {
            requests.push(parsed);
          }

          const isDaily = parsed.searchParams.get("time_increment") === "1";
          if (!isDaily) {
            // MTD fetchCampaignSnapshots response
            return {
              body: {
                data: [
                  {
                    action_values: [{ action_type: "purchase", value: "900.00" }],
                    actions: [{ action_type: "purchase", value: "9" }],
                    campaign_id: "meta_cmp_1",
                    campaign_name: "Spring Launch",
                    clicks: "300",
                    impressions: "15000",
                    spend: "420.00",
                  },
                ],
              },
            };
          }

          if (parsed.pathname.includes("/act_jpy/insights")) {
            return {
              body: {
                data: [
                  {
                    action_values: [{ action_type: "purchase", value: "4500" }],
                    actions: [{ action_type: "purchase", value: "3" }],
                    campaign_id: "meta_jpy_1",
                    campaign_name: "Tokyo Daily",
                    clicks: "50",
                    date_start: "2026-12-18",
                    impressions: "2000",
                    reach: "1600",
                    spend: "1500",
                  },
                ],
              },
            };
          }

          if (parsed.pathname.includes("/act_kwd/insights")) {
            return {
              body: {
                data: [
                  {
                    action_values: [{ action_type: "purchase", value: "45.678" }],
                    actions: [{ action_type: "purchase", value: "2" }],
                    campaign_id: "meta_kwd_1",
                    campaign_name: "Kuwait Daily",
                    clicks: "10",
                    date_start: "2026-12-18",
                    impressions: "500",
                    spend: "12.345",
                  },
                ],
              },
            };
          }

          if (parsed.searchParams.get("after") === "cursor_page_2") {
            return {
              body: {
                data: [
                  {
                    action_values: [{ action_type: "purchase", value: "80.00" }],
                    actions: [{ action_type: "purchase", value: "2" }],
                    campaign_id: "meta_cmp_1",
                    campaign_name: "Spring Launch",
                    clicks: "20",
                    date_start: "2026-12-17",
                    impressions: "1000",
                    reach: "820",
                    spend: "25.50",
                  },
                ],
              },
            };
          }

          return {
            body: {
              data: [
                {
                  action_values: [{ action_type: "purchase", value: "40.00" }],
                  actions: [{ action_type: "purchase", value: "1" }],
                  campaign_id: "meta_cmp_1",
                  campaign_name: "Spring Launch",
                  clicks: "10",
                  date_start: "2026-12-16",
                  impressions: "500",
                  reach: "410",
                  spend: "10.00",
                },
                // Missing date_start must be skipped safely
                {
                  campaign_id: "meta_cmp_no_day",
                  clicks: "5",
                  impressions: "100",
                  spend: "5.00",
                },
              ],
              paging: {
                cursors: { after: "cursor_page_2" },
                next: "https://graph.facebook.com/v27.0/act_usd/insights?after=cursor_page_2",
              },
            },
          };
        });

        const meta = makeMetaAdsAdapter(httpClient);
        const fetchMetaDaily = meta.fetchDailyCampaignMetrics;
        expect(fetchMetaDaily).toBeDefined();
        if (fetchMetaDaily === undefined) {
          return;
        }

        const usdCreds: AdCredentials = {
          accessToken: Redacted.make("tok_meta_test"),
          currency: "USD",
          externalAccountId: "act_usd",
        };

        // 1. Month-to-date fetchCampaignSnapshots keeps date_preset=this_month and no time_increment
        const mtdRows = yield* meta.fetchCampaignSnapshots({
          attributionWindow: "1d_view_7d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
        });
        expect(mtdRows.length).toBe(1);
        expect(mtdRows[0]?.spendUsdCents).toBe(42_000);
        expect(requests[0]?.searchParams.get("date_preset")).toBe("this_month");
        expect(requests[0]?.searchParams.get("time_increment")).toBeNull();
        expect(requests[0]?.searchParams.get("time_range")).toBeNull();

        // 2. Daily fetch sends level=campaign, time_increment=1, time_range, fields, and paginates
        const dailyRows = yield* fetchMetaDaily({
          attributionWindow: "1d_view_7d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
          since: "2026-12-11",
          until: "2026-12-18",
        });

        expect(dailyRows.length).toBe(2);
        expect(dailyRows[0]).toMatchObject({
          campaignName: "Spring Launch",
          clicks: 10,
          conversionValueMinorUnits: 4000,
          conversions: 1,
          currency: "USD",
          day: "2026-12-16",
          externalCampaignId: "meta_cmp_1",
          impressions: 500,
          network: "meta",
          reach: 410,
          spendMinorUnits: 1000,
        });
        expect(dailyRows[1]).toMatchObject({
          day: "2026-12-17",
          reach: 820,
          spendMinorUnits: 2550,
        });

        const firstDailyReq = requests[1];
        expect(firstDailyReq?.searchParams.get("level")).toBe("campaign");
        expect(firstDailyReq?.searchParams.get("time_increment")).toBe("1");
        expect(firstDailyReq?.searchParams.get("date_preset")).toBeNull();
        expect(firstDailyReq?.searchParams.get("time_range")).toBe(
          JSON.stringify({ since: "2026-12-11", until: "2026-12-18" }),
        );
        expect(firstDailyReq?.searchParams.get("fields")).toContain("date_start");
        expect(firstDailyReq?.searchParams.get("fields")).toContain("reach");

        // 3. JPY (0-decimal): 1500 JPY -> 1500 minor units (not 150000)
        const jpyRows = yield* fetchMetaDaily({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_meta_jpy"),
            currency: "JPY",
            externalAccountId: "act_jpy",
          },
          since: "2026-12-18",
          until: "2026-12-18",
        });
        expect(jpyRows[0]?.spendMinorUnits).toBe(1500);
        expect(jpyRows[0]?.conversionValueMinorUnits).toBe(4500);
        expect(jpyRows[0]?.reach).toBe(1600);

        // 4. KWD (3-decimal): Insights returns major units -> canonical ISO-4217 minor units (offset 1000, NOT Meta budget offset 100)
        const kwdRows = yield* fetchMetaDaily({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_meta_kwd"),
            currency: "KWD",
            externalAccountId: "act_kwd",
          },
          since: "2026-12-18",
          until: "2026-12-18",
        });
        expect(kwdRows[0]?.spendMinorUnits).toBe(12_345);
        expect(kwdRows[0]?.conversionValueMinorUnits).toBe(45_678);
        expect(kwdRows[0]?.reach).toBeNull();

        // 5. Invalid date range fails closed with zero extra requests
        const countBefore = requests.length;
        const badRange = yield* Effect.exit(
          fetchMetaDaily({
            attributionWindow: "7d_click",
            conversionAction: "purchase",
            credentials: usdCreds,
            since: "2026-12-19",
            until: "2026-12-18",
          }),
        );
        expect(Exit.isFailure(badRange)).toBe(true);
        expect(requests.length).toBe(countBefore);
      }),
  );

  it.effect(
    "Google Ads adapter queries segments.date BETWEEN, joins conversions on (campaignId, day), keeps MTD unchanged, converts JPY & KWD, and blocks GAQL injection",
    () =>
      Effect.gen(function* () {
        const queries: string[] = [];

        const httpClient = makeStubHttpClient(({ bodyText, url }) => {
          const maybeSearch = Schema.decodeOption(GoogleSearchBodySchema)(bodyText);
          const query = maybeSearch._tag === "Some" ? maybeSearch.value.query : "";
          queries.push(query);

          if (query.includes("DURING THIS_MONTH")) {
            if (query.includes("conversion_action_name")) {
              return {
                body: {
                  results: [
                    {
                      campaign: { id: "g_cmp_1" },
                      metrics: { conversions: 12, conversionsValue: 600 },
                    },
                  ],
                },
              };
            }
            return {
              body: {
                results: [
                  {
                    campaign: { id: "g_cmp_1", name: "Brand Search" },
                    metrics: {
                      clicks: "200",
                      conversions: 15,
                      conversionsValue: 750,
                      costMicros: "420000000",
                      impressions: "10000",
                    },
                  },
                ],
              },
            };
          }

          if (url.includes("/customers/2222222222/")) {
            // JPY account
            return {
              body: {
                results: [
                  {
                    campaign: { id: "g_jpy_1", name: "Tokyo Search" },
                    metrics: {
                      clicks: "30",
                      conversions: 2,
                      conversionsValue: 4500,
                      costMicros: "1500000000",
                      impressions: "1200",
                    },
                    segments: { date: "2026-12-18" },
                  },
                ],
              },
            };
          }

          if (url.includes("/customers/3333333333/")) {
            // KWD account (3 decimals: 12.345 KWD = 12,345,000 micros -> 12,345 fils)
            return {
              body: {
                results: [
                  {
                    campaign: { id: "g_kwd_1", name: "Kuwait Search" },
                    metrics: {
                      clicks: "10",
                      conversions: 2,
                      conversionsValue: 45.678,
                      costMicros: "12345000",
                      impressions: "500",
                    },
                    segments: { date: "2026-12-18" },
                  },
                ],
              },
            };
          }

          if (query.includes("conversion_action_name")) {
            // Two campaigns x two days plus a non-matching action to prove case-insensitive filtering
            return {
              body: {
                results: [
                  {
                    campaign: { id: "g_cmp_1" },
                    metrics: { conversions: 2, conversionsValue: 120.5 },
                    segments: { conversionActionName: "Purchase", date: "2026-12-16" },
                  },
                  {
                    campaign: { id: "g_cmp_1" },
                    metrics: { conversions: 99, conversionsValue: 9999 },
                    segments: { conversionActionName: "Newsletter Signup", date: "2026-12-16" },
                  },
                  {
                    campaign: { id: "g_cmp_1" },
                    metrics: { conversions: 5, conversionsValue: 310.25 },
                    segments: { conversionActionName: "purchase", date: "2026-12-17" },
                  },
                  {
                    campaign: { id: "g_cmp_2" },
                    metrics: { conversions: 1, conversionsValue: 50 },
                    segments: { conversionActionName: "PURCHASE", date: "2026-12-16" },
                  },
                ],
              },
            };
          }

          return {
            body: {
              results: [
                {
                  campaign: { id: "g_cmp_1", name: "Brand Search" },
                  metrics: {
                    clicks: "40",
                    conversions: 99,
                    conversionsValue: 9999,
                    costMicros: "10000000",
                    impressions: "2000",
                  },
                  segments: { date: "2026-12-16" },
                },
                {
                  campaign: { id: "g_cmp_1", name: "Brand Search" },
                  metrics: {
                    clicks: "60",
                    conversions: 99,
                    conversionsValue: 9999,
                    costMicros: "25500000",
                    impressions: "3000",
                  },
                  segments: { date: "2026-12-17" },
                },
                {
                  campaign: { id: "g_cmp_2", name: "Non-Brand Search" },
                  metrics: {
                    clicks: "15",
                    conversions: 99,
                    conversionsValue: 9999,
                    costMicros: "14500000",
                    impressions: "1000",
                  },
                  segments: { date: "2026-12-16" },
                },
              ],
            },
          };
        });

        const google = makeGoogleAdsAdapter(httpClient, { developerToken: "dev_tok_synthetic" });
        const fetchGoogleDaily = google.fetchDailyCampaignMetrics;
        expect(fetchGoogleDaily).toBeDefined();
        if (fetchGoogleDaily === undefined) {
          return;
        }

        const usdCreds: AdCredentials = {
          accessToken: Redacted.make("tok_google_test"),
          currency: "USD",
          externalAccountId: "111-111-1111",
        };

        // 1. MTD fetchCampaignSnapshots unchanged
        const mtdRows = yield* google.fetchCampaignSnapshots({
          attributionWindow: "30d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
        });
        expect(mtdRows.length).toBe(1);
        expect(mtdRows[0]?.spendUsdCents).toBe(42_000);
        expect(queries[0]).toContain("DURING THIS_MONTH");
        expect(queries[0]).not.toContain("SELECT campaign.id, campaign.name, segments.date");

        // 2. Daily query uses segments.date + BETWEEN and joins conversions on (campaignId, day)
        const dailyRows = yield* fetchGoogleDaily({
          attributionWindow: "30d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
          since: "2026-12-11",
          until: "2026-12-18",
        });

        expect(dailyRows.length).toBe(3);
        const mainDailyQuery = queries[2];
        const convDailyQuery = queries[3];
        expect(mainDailyQuery).toContain("segments.date");
        expect(mainDailyQuery).toContain(
          "WHERE segments.date BETWEEN '2026-12-11' AND '2026-12-18'",
        );
        expect(convDailyQuery).toContain("segments.date");
        expect(convDailyQuery).toContain("segments.conversion_action_name");
        expect(convDailyQuery).toContain(
          "WHERE segments.date BETWEEN '2026-12-11' AND '2026-12-18'",
        );
        expect(convDailyQuery).not.toContain("segments.conversion_action_name =");

        expect(dailyRows[0]).toMatchObject({
          conversionValueMinorUnits: 12_050,
          conversions: 2,
          currency: "USD",
          day: "2026-12-16",
          externalCampaignId: "g_cmp_1",
          network: "google",
          reach: null,
          spendMinorUnits: 1000,
        });
        expect(dailyRows[1]).toMatchObject({
          conversionValueMinorUnits: 31_025,
          conversions: 5,
          day: "2026-12-17",
          externalCampaignId: "g_cmp_1",
          reach: null,
          spendMinorUnits: 2550,
        });
        expect(dailyRows[2]).toMatchObject({
          conversionValueMinorUnits: 5000,
          conversions: 1,
          day: "2026-12-16",
          externalCampaignId: "g_cmp_2",
          reach: null,
          spendMinorUnits: 1450,
        });

        // 3. JPY & KWD minor units
        const jpyRows = yield* fetchGoogleDaily({
          attributionWindow: "data_driven",
          conversionAction: "all",
          credentials: {
            accessToken: Redacted.make("tok_google_jpy"),
            currency: "JPY",
            externalAccountId: "222-222-2222",
          },
          since: "2026-12-18",
          until: "2026-12-18",
        });
        expect(jpyRows[0]?.spendMinorUnits).toBe(1500);
        expect(jpyRows[0]?.conversionValueMinorUnits).toBe(4500);

        const kwdRows = yield* fetchGoogleDaily({
          attributionWindow: "data_driven",
          conversionAction: "all",
          credentials: {
            accessToken: Redacted.make("tok_google_kwd"),
            currency: "KWD",
            externalAccountId: "333-333-3333",
          },
          since: "2026-12-18",
          until: "2026-12-18",
        });
        expect(kwdRows[0]?.spendMinorUnits).toBe(12_345);
        expect(kwdRows[0]?.conversionValueMinorUnits).toBe(45_678);

        // 4. GAQL injection in since/until rejected before any HTTP call
        const beforeInjection = queries.length;
        const injectionExit = yield* Effect.exit(
          fetchGoogleDaily({
            attributionWindow: "data_driven",
            conversionAction: "purchase",
            credentials: usdCreds,
            since: "2026-12-11' OR '1'='1",
            until: "2026-12-18",
          }),
        );
        expect(Exit.isFailure(injectionExit)).toBe(true);
        expect(queries.length).toBe(beforeInjection);

        // 5. TikTok Ads now exposes daily paid metrics; X Ads stays excluded
        const tiktok = makeTikTokAdsAdapter(httpClient);
        const xAds = makeXAdsAdapter(httpClient);
        expect(tiktok.fetchDailyCampaignMetrics).toBeDefined();
        expect(xAds.fetchDailyCampaignMetrics).toBeUndefined();
      }),
  );

  it.effect(
    "persists 3 daily paid rows via /v1/analytics/ads and /v1/analytics/delta with exact sums, preserves MTD currentMonthSpendCents, switches 30d -> 8d window, and computes isFinalized",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const metaAccountId = AdAccountId.make("ad_meta_daily_1");
          const googleAccountId = AdAccountId.make("ad_google_daily_1");
          const dailyCalls: DailyFetchCall[] = [];
          let day3MetaSpend = 1450;

          const harness = yield* makeWorkerHarness({
            fetchCampaignSnapshots: (network, _creds, attributionWindow, conversionAction) =>
              Effect.succeed([
                {
                  attributionWindow,
                  campaignName: network === "meta" ? "Meta MTD" : "Google MTD",
                  clicks: 500,
                  conversionAction,
                  conversionValueUsdCents: 120_000,
                  conversions: 24,
                  currency: "USD",
                  externalCampaignId: network === "meta" ? "cmp_m1" : "cmp_g1",
                  impressions: 25_000,
                  network,
                  spendUsdCents: 42_000,
                },
              ]),
            fetchDailyCampaignMetrics: (call) => {
              dailyCalls.push(call);
              if (call.network === "meta") {
                return Effect.succeed([
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Meta MTD",
                    clicks: 20,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 4000,
                    conversions: 1,
                    currency: "USD",
                    day: "2026-12-11", // oldest day in 8-day range -> finalized
                    externalCampaignId: "cmp_m1",
                    impressions: 1000,
                    network: "meta",
                    reach: 850,
                    spendMinorUnits: 1000,
                  },
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Meta MTD",
                    clicks: 50,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 10_200,
                    conversions: 3,
                    currency: "USD",
                    day: "2026-12-17",
                    externalCampaignId: "cmp_m1",
                    impressions: 2500,
                    network: "meta",
                    reach: 2100,
                    spendMinorUnits: 2550,
                  },
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Meta MTD",
                    clicks: 29,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 5800,
                    conversions: 2,
                    currency: "USD",
                    day: "2026-12-18",
                    externalCampaignId: "cmp_m1",
                    impressions: 1450,
                    network: "meta",
                    reach: 1200,
                    spendMinorUnits: day3MetaSpend,
                  },
                ]);
              }
              return Effect.succeed([
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Google MTD",
                  clicks: 10,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 3000,
                  conversions: 1,
                  currency: "USD",
                  day: "2026-12-10", // older than 8-day window -> finalized
                  externalCampaignId: "cmp_g1",
                  impressions: 500,
                  network: "google",
                  reach: null,
                  spendMinorUnits: 1000,
                },
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Google MTD",
                  clicks: 25,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 7650,
                  conversions: 2,
                  currency: "USD",
                  day: "2026-12-17",
                  externalCampaignId: "cmp_g1",
                  impressions: 1250,
                  network: "google",
                  reach: null,
                  spendMinorUnits: 2550,
                },
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Google MTD",
                  clicks: 15,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 4350,
                  conversions: 1,
                  currency: "USD",
                  day: "2026-12-18",
                  externalCampaignId: "cmp_g1",
                  impressions: 1000,
                  network: "google",
                  reach: null,
                  spendMinorUnits: 1450,
                },
              ]);
            },
          });

          yield* connectTestAdAccount({
            adAccountId: metaAccountId,
            currency: "USD",
            displayName: "Meta Daily",
            externalAccountId: "act_meta_daily_1",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectTestAdAccount({
            adAccountId: googleAccountId,
            currency: "USD",
            displayName: "Google Daily",
            externalAccountId: "123-456-7890",
            network: "google",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // First sync: no existing paid_ad rows -> 30-day window (2026-11-19 .. 2026-12-18)
          const firstSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          yield* harness.drain;

          expect(firstSummary.adAccountsSpendSynced).toBe(2);
          expect(firstSummary.paidCampaignRowsSynced).toBe(2);
          expect(dailyCalls.length).toBe(2);
          for (const call of dailyCalls) {
            expect(call.since).toBe("2026-11-19");
            expect(call.until).toBe("2026-12-18");
          }

          // Authoritative MTD currentMonthSpendCents must remain 42,000 (never altered by daily rows)
          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[metaAccountId]?.currentMonthSpendCents).toBe(42_000);
          expect(adsView?.accounts[googleAccountId]?.currentMonthSpendCents).toBe(42_000);

          // Query /v1/analytics/ads?network=meta
          const metaAdsRes = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads?network=meta", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          expect(metaAdsRes.status).toBe(200);
          const metaAdsRaw = yield* Effect.promise(() => metaAdsRes.json());
          const metaAdsBody = Schema.decodeUnknownSync(PaidAdsResponseSchema)(metaAdsRaw);
          expect(metaAdsBody.data.length).toBe(3);
          const metaSpendSum = metaAdsBody.data.reduce((sum, row) => sum + row.spendMinorUnits, 0);
          expect(metaSpendSum).toBe(5000);

          const metaDay1 = metaAdsBody.data.find((row) => row.day === "2026-12-11");
          const metaDay2 = metaAdsBody.data.find((row) => row.day === "2026-12-17");
          const metaDay3 = metaAdsBody.data.find((row) => row.day === "2026-12-18");
          expect(metaDay1?.isFinalized).toBe(true);
          expect(metaDay2?.isFinalized).toBe(false);
          expect(metaDay3?.isFinalized).toBe(false);
          expect(metaDay1?.ctr).toBe(0.02);
          expect(metaDay1?.cpcMinorUnits).toBe(50);
          expect(metaDay1?.cpmMinorUnits).toBe(1000);
          expect(metaDay1?.roas).toBe(4);
          expect(metaDay1?.reach).toBe(850);

          // Query /v1/analytics/ads?network=google
          const googleAdsRes = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads?network=google", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          expect(googleAdsRes.status).toBe(200);
          const googleAdsRaw = yield* Effect.promise(() => googleAdsRes.json());
          const googleAdsBody = Schema.decodeUnknownSync(PaidAdsResponseSchema)(googleAdsRaw);
          expect(googleAdsBody.data.length).toBe(3);
          const googleSpendSum = googleAdsBody.data.reduce(
            (sum, row) => sum + row.spendMinorUnits,
            0,
          );
          expect(googleSpendSum).toBe(5000);
          expect(googleAdsBody.data.find((row) => row.day === "2026-12-10")?.isFinalized).toBe(
            true,
          );
          expect(googleAdsBody.data.find((row) => row.day === "2026-12-17")?.isFinalized).toBe(
            false,
          );
          expect(googleAdsBody.data.every((row) => row.reach === null)).toBe(true);

          // Query /v1/analytics/delta?since=0 with ads:read -> all 6 daily rows returned
          const deltaRes = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/delta?since=0", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          expect(deltaRes.status).toBe(200);
          const deltaRaw = yield* Effect.promise(() => deltaRes.json());
          const deltaBody = Schema.decodeUnknownSync(DeltaResponseSchema)(deltaRaw);
          expect(deltaBody.data.paidAdsIncluded).toBe(true);
          expect(deltaBody.data.paidAds.length).toBe(6);
          const cursorAfterFirst = deltaBody.data.nextCursor;

          // Query /v1/analytics/delta?since=0 without ads:read -> paidAds excluded
          const organicOnlyDelta = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/delta?since=0", {
                headers: { authorization: "Bearer peal_sk_organic_only" },
              }),
            ),
          );
          expect(organicOnlyDelta.status).toBe(200);
          const organicOnlyRaw = yield* Effect.promise(() => organicOnlyDelta.json());
          const organicOnlyBody = Schema.decodeUnknownSync(DeltaResponseSchema)(organicOnlyRaw);
          expect(organicOnlyBody.data.paidAdsIncluded).toBe(false);
          expect(organicOnlyBody.data.paidAds.length).toBe(0);

          // Second sync with unchanged metrics: requests 8-day window (2026-12-11 .. 2026-12-18) and does NOT advance deltaSeq
          dailyCalls.length = 0;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          expect(dailyCalls.length).toBe(2);
          for (const call of dailyCalls) {
            expect(call.since).toBe("2026-12-11");
            expect(call.until).toBe("2026-12-18");
          }

          const deltaUnchangedRes = yield* Effect.promise(() =>
            harness.handler(
              new Request(`https://api.peal.example/v1/analytics/delta?since=${cursorAfterFirst}`, {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          const deltaUnchangedRaw = yield* Effect.promise(() => deltaUnchangedRes.json());
          const deltaUnchangedBody =
            Schema.decodeUnknownSync(DeltaResponseSchema)(deltaUnchangedRaw);
          expect(deltaUnchangedBody.data.paidAds.length).toBe(0);
          expect(deltaUnchangedBody.data.nextCursor).toBe(cursorAfterFirst);

          // Third sync with changed spend on 2026-12-18 -> updates in place with higher deltaSeq
          day3MetaSpend = 1950;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );

          const deltaChangedRes = yield* Effect.promise(() =>
            harness.handler(
              new Request(`https://api.peal.example/v1/analytics/delta?since=${cursorAfterFirst}`, {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          const deltaChangedRaw = yield* Effect.promise(() => deltaChangedRes.json());
          const deltaChangedBody = Schema.decodeUnknownSync(DeltaResponseSchema)(deltaChangedRaw);
          expect(deltaChangedBody.data.paidAds.length).toBe(1);
          expect(deltaChangedBody.data.paidAds[0]?.day).toBe("2026-12-18");
          expect(deltaChangedBody.data.paidAds[0]?.spendMinorUnits).toBe(1950);
          expect(Number(deltaChangedBody.data.nextCursor)).toBeGreaterThan(
            Number(cursorAfterFirst),
          );
        }),
      ),
  );

  it.effect(
    "produces null (never NaN, Infinity, or 0) for ctr, cpcMinorUnits, cpmMinorUnits, and roas whenever denominators are 0 or conversionValueMinorUnits is null, and handles JPY/KWD end-to-end",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const metaAccountId = AdAccountId.make("ad_meta_zero_denom");
          const kwdAccountId = AdAccountId.make("ad_google_kwd_e2e");

          const harness = yield* makeWorkerHarness({
            fetchCampaignSnapshots: (network, credentials, attributionWindow, conversionAction) =>
              Effect.succeed([
                {
                  attributionWindow,
                  campaignName: "Campaign",
                  clicks: 0,
                  conversionAction,
                  conversionValueUsdCents: 0,
                  conversions: 0,
                  currency: credentials.currency ?? "USD",
                  externalCampaignId: "cmp_1",
                  impressions: 0,
                  network,
                  spendUsdCents: 0,
                },
              ]),
            fetchDailyCampaignMetrics: (call) => {
              if (call.network === "meta") {
                return Effect.succeed([
                  // All-zero day
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Zero Day",
                    clicks: 0,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 0,
                    conversions: 0,
                    currency: "JPY",
                    day: "2026-12-15",
                    externalCampaignId: "cmp_zero",
                    impressions: 0,
                    network: "meta",
                    reach: 0,
                    spendMinorUnits: 0,
                  },
                  // Zero clicks, non-zero impressions & spend
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "No Clicks Day",
                    clicks: 0,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 0,
                    conversions: 0,
                    currency: "JPY",
                    day: "2026-12-16",
                    externalCampaignId: "cmp_zero",
                    impressions: 1000,
                    network: "meta",
                    reach: 800,
                    spendMinorUnits: 5000,
                  },
                  // Zero spend, non-zero conversion value & clicks
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Zero Spend Day",
                    clicks: 10,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: 2500,
                    conversions: 1,
                    currency: "JPY",
                    day: "2026-12-17",
                    externalCampaignId: "cmp_zero",
                    impressions: 1000,
                    network: "meta",
                    reach: null,
                    spendMinorUnits: 0,
                  },
                  // Null conversion value with positive spend -> roas must be null
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Null ConvVal Day",
                    clicks: 25,
                    conversionAction: call.conversionAction,
                    conversionValueMinorUnits: null,
                    conversions: 2,
                    currency: "JPY",
                    day: "2026-12-18",
                    externalCampaignId: "cmp_zero",
                    impressions: 500,
                    network: "meta",
                    reach: 400,
                    spendMinorUnits: 5000,
                  },
                ]);
              }

              return Effect.succeed([
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Kuwait Search",
                  clicks: 10,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 45_678,
                  conversions: 2,
                  currency: "KWD",
                  day: "2026-12-18",
                  externalCampaignId: "cmp_kwd",
                  impressions: 500,
                  network: "google",
                  reach: null,
                  spendMinorUnits: 12_345,
                },
              ]);
            },
          });

          yield* connectTestAdAccount({
            adAccountId: metaAccountId,
            currency: "JPY",
            displayName: "Tokyo Meta",
            externalAccountId: "act_tokyo",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectTestAdAccount({
            adAccountId: kwdAccountId,
            currency: "KWD",
            displayName: "Kuwait Google",
            externalAccountId: "333-333-3333",
            network: "google",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );

          const response = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          expect(response.status).toBe(200);
          const rawBody = yield* Effect.promise(() => response.json());
          const body = Schema.decodeUnknownSync(PaidAdsResponseSchema)(rawBody);

          const allZero = body.data.find((row) => row.day === "2026-12-15");
          expect(allZero?.ctr).toBeNull();
          expect(allZero?.cpcMinorUnits).toBeNull();
          expect(allZero?.cpmMinorUnits).toBeNull();
          expect(allZero?.roas).toBeNull();
          expect(allZero?.reach).toBe(0);

          const noClicks = body.data.find((row) => row.day === "2026-12-16");
          expect(noClicks?.ctr).toBe(0);
          expect(noClicks?.cpcMinorUnits).toBeNull();
          expect(noClicks?.cpmMinorUnits).toBe(5000);
          expect(noClicks?.roas).toBe(0);

          const zeroSpend = body.data.find((row) => row.day === "2026-12-17");
          expect(zeroSpend?.ctr).toBe(0.01);
          expect(zeroSpend?.cpcMinorUnits).toBe(0);
          expect(zeroSpend?.cpmMinorUnits).toBe(0);
          expect(zeroSpend?.roas).toBeNull();

          const nullConv = body.data.find(
            (row) => row.day === "2026-12-18" && row.network === "meta",
          );
          expect(nullConv?.currency).toBe("JPY");
          expect(nullConv?.conversionValueMinorUnits).toBeNull();
          expect(nullConv?.roas).toBeNull();
          expect(nullConv?.cpcMinorUnits).toBe(200);
          expect(nullConv?.cpmMinorUnits).toBe(10_000);

          const kwdRow = body.data.find((row) => row.network === "google");
          expect(kwdRow?.currency).toBe("KWD");
          expect(kwdRow?.spendMinorUnits).toBe(12_345);
          expect(kwdRow?.conversionValueMinorUnits).toBe(45_678);
          expect(kwdRow?.cpcMinorUnits).toBe(1235);
          expect(kwdRow?.cpmMinorUnits).toBe(24_690);
          expect(kwdRow?.roas).toBe(3.7001);
        }),
      ),
  );

  it.effect(
    "isolates daily fetch failures, store failures, and defects without losing MTD spend or other accounts, and writes nothing for disconnected accounts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const failingMetaId = AdAccountId.make("ad_meta_daily_fail");
          const healthyGoogleId = AdAccountId.make("ad_google_daily_ok");
          const disconnectedMetaId = AdAccountId.make("ad_meta_disconnected");
          const logCapture = makeLogCapture();

          let failMode: "typed_error" | "defect" | "store_error" | "malformed_campaign_id" =
            "typed_error";
          const mtdFetchedFor: string[] = [];
          const dailyFetchedFor: string[] = [];
          let disconnectMidFetch: (() => Effect.Effect<void>) | null = null;
          let disconnectedMidFetchOnce = false;

          const harness = yield* makeWorkerHarness({
            fetchCampaignSnapshots: (network, credentials, attributionWindow, conversionAction) =>
              Effect.gen(function* () {
                mtdFetchedFor.push(credentials.externalAccountId);

                // Disconnect mid-fetch so the worker passes the initial `status === "disconnected"`
                // pre-check and hits `SyncAdAccountMonthSpend` rejection in the `AdAccount` aggregate.
                if (
                  credentials.externalAccountId === "act_disconnected" &&
                  !disconnectedMidFetchOnce &&
                  disconnectMidFetch !== null
                ) {
                  disconnectedMidFetchOnce = true;
                  yield* disconnectMidFetch();
                }

                return [
                  {
                    attributionWindow,
                    campaignName: "MTD Campaign",
                    clicks: 100,
                    conversionAction,
                    conversionValueUsdCents: 20_000,
                    conversions: 4,
                    currency: credentials.currency ?? "USD",
                    externalCampaignId: `cmp_${credentials.externalAccountId}`,
                    impressions: 5000,
                    network,
                    spendUsdCents: 31_000,
                  },
                ];
              }),
            fetchDailyCampaignMetrics: (call) => {
              dailyFetchedFor.push(call.credentials.externalAccountId);
              if (call.credentials.externalAccountId === "act_daily_fail") {
                if (failMode === "typed_error") {
                  return Effect.fail(
                    new AdAdapterError({
                      kind: "rate_limited",
                      network: "meta",
                      reason: "429 daily insights throttled",
                    }),
                  );
                }
                if (failMode === "defect") {
                  return Effect.die(new Error("boom daily adapter defect"));
                }
                if (failMode === "malformed_campaign_id") {
                  return Effect.succeed([
                    {
                      attributionWindow: call.attributionWindow,
                      campaignName: "Malformed Campaign ID",
                      clicks: 5,
                      conversionAction: call.conversionAction,
                      conversionValueMinorUnits: 1000,
                      conversions: 1,
                      currency: "USD",
                      day: "2026-12-17",
                      externalCampaignId: "bad id!",
                      impressions: 200,
                      network: call.network,
                      reach: 150,
                      spendMinorUnits: 500,
                    },
                    {
                      attributionWindow: call.attributionWindow,
                      campaignName: "Valid Sibling Campaign",
                      clicks: 15,
                      conversionAction: call.conversionAction,
                      conversionValueMinorUnits: 6000,
                      conversions: 2,
                      currency: "USD",
                      day: "2026-12-18",
                      externalCampaignId: "cmp_valid_sibling",
                      impressions: 750,
                      network: call.network,
                      reach: 600,
                      spendMinorUnits: 1500,
                    },
                  ]);
                }
              }

              return Effect.succeed([
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Healthy Daily",
                  clicks: 12,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 4800,
                  conversions: 1,
                  currency: "USD",
                  day: "2026-12-18",
                  externalCampaignId: `cmp_${call.credentials.externalAccountId}`,
                  impressions: 600,
                  network: call.network,
                  reach: null,
                  spendMinorUnits: 1200,
                },
              ]);
            },
            wrapPlatformStore: (inner) => ({
              ...inner,
              recordAnalyticsSnapshots: (workspaceId, rows) => {
                if (
                  failMode === "store_error" &&
                  rows.some((row) => row.adAccountId === failingMetaId)
                ) {
                  return Effect.fail(
                    new PlatformStoreError({ reason: "simulated snapshot write failure" }),
                  );
                }
                return inner.recordAnalyticsSnapshots(workspaceId, rows);
              },
            }),
          });

          yield* connectTestAdAccount({
            adAccountId: failingMetaId,
            currency: "USD",
            displayName: "Failing Meta",
            externalAccountId: "act_daily_fail",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectTestAdAccount({
            adAccountId: healthyGoogleId,
            currency: "USD",
            displayName: "Healthy Google",
            externalAccountId: "444-444-4444",
            network: "google",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectTestAdAccount({
            adAccountId: disconnectedMetaId,
            currency: "USD",
            displayName: "Disconnected Meta",
            externalAccountId: "act_disconnected",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // Disconnect the 3rd account DURING `fetchCampaignSnapshots` (not before the sweep)
          // so the worker passes the initial `status === "disconnected"` check and genuinely hits
          // `SyncAdAccountMonthSpend` rejection before `fetchDailyCampaignMetrics` can run.
          disconnectMidFetch = () =>
            harness.peal
              .DisconnectAdAccount(
                new DisconnectAdAccount({
                  adAccountId: disconnectedMetaId,
                  workspaceId: harness.workspaceId,
                }),
                { headers: harness.ownerHeaders },
              )
              .pipe(Effect.andThen(harness.drain), Effect.ignore);

          // 1. Typed daily fetch error + mid-fetch disconnect: MTD spend still synced for connected accounts,
          // healthy Google account still writes daily row, and mid-fetch disconnected account rejects at
          // SyncAdAccountMonthSpend without ever calling fetchDailyCampaignMetrics or writing paid_ad rows.
          const summary1 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          yield* harness.drain;

          expect(summary1.adAccountsSpendSynced).toBe(2);
          expect(summary1.paidCampaignRowsSynced).toBe(2);
          expect(mtdFetchedFor).toContain("act_disconnected");
          expect(dailyFetchedFor).not.toContain("act_disconnected");
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "sync_ad_month_spend" &&
                entry.annotations["entityId"] === disconnectedMetaId,
            ),
          ).toBe(true);

          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[failingMetaId]?.currentMonthSpendCents).toBe(31_000);
          expect(adsView?.accounts[healthyGoogleId]?.currentMonthSpendCents).toBe(31_000);

          const storedPage = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 20,
            scope: "paid_ad",
            workspaceId: harness.workspaceId,
          });
          expect(storedPage.items.length).toBe(1);
          expect(storedPage.items[0]?.adAccountId).toBe(healthyGoogleId);
          expect(storedPage.items.some((item) => item.adAccountId === disconnectedMetaId)).toBe(
            false,
          );
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "fetch_daily_paid_metrics" &&
                entry.annotations["entityId"] === failingMetaId,
            ),
          ).toBe(true);

          // 2. Defect in daily fetch: still isolated, MTD intact
          failMode = "defect";
          logCapture.entries.length = 0;
          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          expect(summary2.adAccountsSpendSynced).toBe(2);
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "fetch_daily_paid_metrics" &&
                entry.annotations["entityId"] === failingMetaId,
            ),
          ).toBe(true);

          // 3. Store write failure in recordAnalyticsSnapshots: still isolated, MTD intact
          failMode = "store_error";
          logCapture.entries.length = 0;
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          expect(summary3.adAccountsSpendSynced).toBe(2);
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "record_paid_analytics_snapshots" &&
                entry.annotations["entityId"] === failingMetaId,
            ),
          ).toBe(true);

          // 4. Malformed externalCampaignId ("bad id!"): skipped with warning without crashing sync,
          // while valid sibling row in the same account and healthy Google account still persist cleanly.
          failMode = "malformed_campaign_id";
          logCapture.entries.length = 0;
          const summary4 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          expect(summary4.adAccountsSpendSynced).toBe(2);
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "record_paid_analytics_snapshots" &&
                entry.annotations["entityId"] === failingMetaId,
            ),
          ).toBe(true);

          const storedAfterMalformed = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 20,
            scope: "paid_ad",
            workspaceId: harness.workspaceId,
          });
          expect(
            storedAfterMalformed.items.some((item) => item.entityKey.includes("bad id!")),
          ).toBe(false);
          expect(
            storedAfterMalformed.items.some(
              (item) =>
                item.adAccountId === failingMetaId &&
                item.entityKey === `${failingMetaId}:cmp_valid_sibling:2026-12-18`,
            ),
          ).toBe(true);
          expect(
            storedAfterMalformed.items.some((item) => item.adAccountId === healthyGoogleId),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "skips invalid daily rows without invoking recordAnalyticsSnapshots when all rows are invalid, clamps NaN counts to 0, skips adapters without fetchDailyCampaignMetrics, and skips daily fetch when PlatformStore is absent",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const metaAccountId = AdAccountId.make("ad_meta_edge");
          const tiktokAccountId = AdAccountId.make("ad_tiktok_gated");
          const logCapture = makeLogCapture();

          let mode: "all_invalid" | "mixed_nan" = "all_invalid";
          let recordCalls = 0;
          let listCallsForTiktok = 0;
          let dailyFetchCalls = 0;

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: {
                applyAndVerify: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "tiktok", reason: "unused" }),
                  ),
                fetchCampaignSnapshots: ({ attributionWindow, conversionAction }) =>
                  Effect.succeed([
                    {
                      attributionWindow,
                      campaignName: "TikTok MTD",
                      clicks: 10,
                      conversionAction,
                      conversionValueUsdCents: 1000,
                      conversions: 1,
                      currency: "USD",
                      externalCampaignId: "tt_cmp_1",
                      impressions: 500,
                      network: "tiktok",
                      spendUsdCents: 2500,
                    },
                  ]),
                // Explicitly omitted: TikTok daily paid metrics remain gated
                network: "tiktok",
                readCampaignBudget: () =>
                  Effect.succeed({
                    active: false,
                    budgetRef: "synthetic-budget",
                    dailyBudgetCents: 5000,
                  }),
                rollbackChange: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "tiktok", reason: "unused" }),
                  ),
              },
            },
            fetchCampaignSnapshots: (network, _creds, attributionWindow, conversionAction) =>
              Effect.succeed([
                {
                  attributionWindow,
                  campaignName: "Edge MTD",
                  clicks: 5,
                  conversionAction,
                  conversionValueUsdCents: 0,
                  conversions: 0,
                  currency: "USD",
                  externalCampaignId: "cmp_edge",
                  impressions: 100,
                  network,
                  spendUsdCents: 1000,
                },
              ]),
            fetchDailyCampaignMetrics: (call) => {
              dailyFetchCalls += 1;
              if (mode === "all_invalid") {
                return Effect.succeed([
                  {
                    attributionWindow: call.attributionWindow,
                    campaignName: "Bad Day",
                    clicks: 1,
                    conversionAction: "",
                    conversionValueMinorUnits: 0,
                    conversions: 0,
                    currency: "USD",
                    day: "",
                    externalCampaignId: "cmp_bad",
                    impressions: 10,
                    network: call.network,
                    reach: null,
                    spendMinorUnits: 100,
                  },
                ]);
              }

              return Effect.succeed([
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "Bad Sibling",
                  clicks: 1,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: 0,
                  conversions: 0,
                  currency: "USD",
                  day: "",
                  externalCampaignId: "cmp_bad",
                  impressions: 10,
                  network: call.network,
                  reach: null,
                  spendMinorUnits: 100,
                },
                {
                  attributionWindow: call.attributionWindow,
                  campaignName: "NaN Clamped Row",
                  clicks: Number.NaN,
                  conversionAction: call.conversionAction,
                  conversionValueMinorUnits: Number.NaN,
                  conversions: Number.NaN,
                  currency: "USD",
                  day: "2026-12-18",
                  externalCampaignId: "cmp_nan",
                  impressions: Number.NaN,
                  network: call.network,
                  reach: Number.NaN,
                  spendMinorUnits: Number.NaN,
                },
              ]);
            },
            wrapPlatformStore: (inner) => ({
              ...inner,
              listAnalyticsSnapshots: (input) => {
                if (input.adAccountId === tiktokAccountId) {
                  listCallsForTiktok += 1;
                }
                return inner.listAnalyticsSnapshots(input);
              },
              recordAnalyticsSnapshots: (workspaceId, rows) => {
                recordCalls += 1;
                return inner.recordAnalyticsSnapshots(workspaceId, rows);
              },
            }),
          });

          yield* connectTestAdAccount({
            adAccountId: metaAccountId,
            currency: "USD",
            displayName: "Meta Edge",
            externalAccountId: "act_edge",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectTestAdAccount({
            adAccountId: tiktokAccountId,
            currency: "USD",
            displayName: "TikTok Gated",
            externalAccountId: "adv_tiktok_1",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // 1. All rows invalid -> warning logged, recordAnalyticsSnapshots NOT called; TikTok skips daily sync entirely
          const summaryAllInvalid = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          yield* harness.drain;

          expect(summaryAllInvalid.adAccountsSpendSynced).toBe(2);
          expect(recordCalls).toBe(0);
          expect(listCallsForTiktok).toBe(0);
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "record_paid_analytics_snapshots" &&
                entry.annotations["entityId"] === metaAccountId,
            ),
          ).toBe(true);

          // 2. Mixed batch: invalid sibling skipped with warning, NaN counts clamped cleanly to 0 and persisted
          mode = "mixed_nan";
          logCapture.entries.length = 0;
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));

          expect(recordCalls).toBe(1);
          expect(
            logCapture.entries.some(
              (entry) =>
                entry.annotations["operation"] === "record_paid_analytics_snapshots" &&
                entry.annotations["entityId"] === metaAccountId,
            ),
          ).toBe(true);

          const response = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          const rawBody = yield* Effect.promise(() => response.json());
          const body = Schema.decodeUnknownSync(PaidAdsResponseSchema)(rawBody);
          expect(body.data.length).toBe(1);
          expect(body.data[0]).toMatchObject({
            campaignId: "cmp_nan",
            clicks: 0,
            conversionValueMinorUnits: null,
            conversions: 0,
            cpcMinorUnits: null,
            cpmMinorUnits: null,
            ctr: null,
            currency: "USD",
            day: "2026-12-18",
            impressions: 0,
            reach: null,
            roas: null,
            spendMinorUnits: 0,
          });

          // 3. Running sync without PlatformStore in context does not invoke fetchDailyCampaignMetrics
          const countBeforeNoStore = dailyFetchCalls;
          const runtimeNoStore = makePealRuntimeInMemory({ manual: true });
          const payments = makePaymentProviderMemory();
          const dispatcher = makePublishDispatcherMemory();
          const adExec = makeAdExecutorMemory();
          const clock = yield* Clock.Clock;
          const noStoreAdRegistry = Layer.succeed(AdAdapterRegistry, {
            get: (network): AdNetworkAdapter => ({
              applyAndVerify: () =>
                Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
              fetchCampaignSnapshots: ({ attributionWindow, conversionAction }) =>
                Effect.succeed([
                  {
                    attributionWindow,
                    campaignName: "NoStore MTD",
                    clicks: 1,
                    conversionAction,
                    conversionValueUsdCents: 0,
                    conversions: 0,
                    currency: "USD",
                    externalCampaignId: "cmp_nostore",
                    impressions: 10,
                    network,
                    spendUsdCents: 500,
                  },
                ]),
              fetchDailyCampaignMetrics: () => {
                dailyFetchCalls += 1;
                return Effect.succeed([]);
              },
              network,
              readCampaignBudget: () =>
                Effect.succeed({
                  active: false,
                  budgetRef: "synthetic-budget",
                  dailyBudgetCents: 5000,
                }),
              rollbackChange: () =>
                Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
            }),
          });
          const noStoreBase = Layer.mergeAll(
            ServerConfigTest({
              apiUrl: "https://api.peal.example",
              appUrl: "https://app.peal.example",
            }),
            OperationalStoreMemory,
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            AuthServiceMemory,
            StubSocialRegistry,
            noStoreAdRegistry,
            Layer.succeed(Clock.Clock, clock),
          );
          const noStoreVault = TokenVaultLive.pipe(Layer.provide(noStoreBase));
          const noStoreInfra = Layer.mergeAll(noStoreBase, noStoreVault);
          const noStoreExternals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            dispatcher.layer,
            adExec.layer,
          ).pipe(Layer.provide(noStoreInfra));
          const noStoreLayer = Layer.mergeAll(
            noStoreInfra,
            noStoreExternals,
            runtimeNoStore.layer.pipe(Layer.provide(noStoreExternals)),
          );
          const noStoreBuilt = yield* Layer.build(noStoreLayer);
          const noStoreShared = Layer.succeedContext(noStoreBuilt);

          yield* Effect.gen(function* () {
            const auth = yield* AuthService;
            const opStore = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const workspace = WorkspaceId.make("ws_no_pstore");
            const uid = UserId.make("usr_no_pstore");
            yield* opStore.upsertMembership({
              email: "owner@nostore.example",
              mfaEnabled: true,
              name: "Owner",
              role: "owner",
              userId: uid,
              workspaceId: workspace,
            });
            yield* auth.registerSession({ secondFactor: true, token: "tok_np", userId: uid });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_no",
              userId: uid,
              workspaceId: workspace,
            });
            const pHeaders = Headers.fromInput({ authorization: "Bearer tok_np" });
            const oHeaders = Headers.fromInput({ authorization: "Bearer tok_no" });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "No PlatformStore",
                ownerId: uid,
                slug: "no-pstore",
                timeZone: TimeZone.make("UTC"),
                workspaceId: workspace,
              }),
              { headers: pHeaders },
            );
            yield* runtimeNoStore.control.drain;
            yield* connectTestAdAccount({
              adAccountId: AdAccountId.make("ad_no_pstore"),
              currency: "USD",
              displayName: "Meta NoStore",
              externalAccountId: "act_nostore",
              network: "meta",
              ownerHeaders: oHeaders,
              peal,
              vault,
              workspaceId: workspace,
            });
            yield* runtimeNoStore.control.drain;
            const noStoreSummary = yield* syncWorkspaceMetricsOnce({ workspaceId: workspace });
            expect(noStoreSummary.adAccountsSpendSynced).toBe(1);
          }).pipe(Effect.provide(noStoreShared));

          expect(dailyFetchCalls).toBe(countBeforeNoStore);
        }),
      ),
  );

  it.effect(
    "TikTokAdsAdapter.fetchDailyCampaignMetrics paginates 2 pages with STATUS_ALL, parses dates & purchase sums, converts USD/JPY/KWD, rejects >30d and >100 pages, and includes deleted campaigns in MTD",
    () =>
      Effect.gen(function* () {
        const seenRequests: { readonly url: string }[] = [];
        const httpClient = makeStubHttpClient(({ url }) => {
          seenRequests.push({ url });
          const parsed = new URL(url);
          const page = Number(parsed.searchParams.get("page") ?? "1");
          const advertiserId = parsed.searchParams.get("advertiser_id");
          const dimensions = parsed.searchParams.get("dimensions") ?? "";

          // MTD report (dimensions: ["campaign_id"]) with a deleted campaign
          if (!dimensions.includes("stat_time_day")) {
            return {
              body: {
                code: 0,
                data: {
                  list: [
                    {
                      dimensions: { campaign_id: "tt_active_1" },
                      metrics: {
                        campaign_name: "Active Campaign",
                        clicks: "40",
                        complete_payment: "2",
                        conversion: "99",
                        impressions: "1000",
                        onsite_total_purchase: "1",
                        onsite_total_purchase_value: "25.00",
                        reach: "800",
                        spend: "10.50",
                        total_complete_payment_rate: "50.00",
                        total_purchase: "-",
                        total_purchase_value: "-",
                      },
                    },
                    {
                      dimensions: { campaign_id: "tt_deleted_2" },
                      metrics: {
                        campaign_name: "Deleted Campaign",
                        clicks: "20",
                        complete_payment: "1",
                        conversion: "50",
                        impressions: "500",
                        spend: "14.68",
                        total_complete_payment_rate: "30.00",
                      },
                    },
                  ],
                  page_info: { page: 1, page_size: 1000, total_number: 2, total_page: 1 },
                },
                message: "OK",
              },
            };
          }

          // Currency conversion test advertisers (14.68 in USD, JPY, KWD)
          if (advertiserId === "adv_jpy" || advertiserId === "adv_kwd") {
            return {
              body: {
                code: 0,
                data: {
                  list: [
                    {
                      dimensions: {
                        campaign_id: `cmp_${advertiserId}`,
                        stat_time_day: "2026-12-17 00:00:00",
                      },
                      metrics: {
                        campaign_name: "Currency Test",
                        clicks: "10",
                        complete_payment: "1",
                        impressions: "100",
                        reach: "90",
                        spend: "14.68",
                        total_complete_payment_rate: "14.68",
                      },
                    },
                  ],
                  page_info: { page: 1, page_size: 1000, total_number: 1, total_page: 1 },
                },
                message: "OK",
              },
            };
          }

          // Multi-page daily report for adv_usd (2 pages, including malformed stat_time_day and "-" dashes)
          if (page === 1) {
            return {
              body: {
                code: 0,
                data: {
                  list: [
                    {
                      dimensions: {
                        campaign_id: "tt_cmp_1",
                        stat_time_day: "2026-12-16 00:00:00",
                      },
                      metrics: {
                        campaign_name: "TikTok Launch",
                        clicks: "55",
                        complete_payment: "3",
                        conversion: "999",
                        impressions: "2400",
                        onsite_total_purchase: "1",
                        onsite_total_purchase_value: "10.25",
                        reach: "1900",
                        spend: "14.68",
                        total_complete_payment_rate: "40.50",
                        total_purchase: "2",
                        total_purchase_value: "19.25",
                      },
                    },
                    {
                      dimensions: {
                        campaign_id: "tt_cmp_malformed",
                        stat_time_day: "not-a-valid-date",
                      },
                      metrics: {
                        campaign_name: "Bad Date Row",
                        clicks: "1",
                        impressions: "10",
                        spend: "1.00",
                      },
                    },
                    {
                      dimensions: {
                        campaign_id: "tt_cmp_feb30",
                        stat_time_day: "2026-02-30 00:00:00",
                      },
                      metrics: {
                        campaign_name: "Impossible Date Row",
                        clicks: "1",
                        impressions: "10",
                        spend: "1.00",
                      },
                    },
                  ],
                  page_info: { page: 1, page_size: 1000, total_number: 4, total_page: 2 },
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
                    dimensions: {
                      campaign_id: "tt_cmp_2",
                      stat_time_day: "2026-12-17 00:00:00",
                    },
                    metrics: {
                      campaign_name: "TikTok Retargeting",
                      clicks: "12",
                      complete_payment: "-",
                      conversion: "7",
                      impressions: "800",
                      onsite_total_purchase: "-",
                      onsite_total_purchase_value: "-",
                      reach: "-",
                      spend: "5.00",
                      total_complete_payment_rate: "-",
                      total_purchase: "-",
                      total_purchase_value: "-",
                    },
                  },
                ],
                page_info: { page: 2, page_size: 1000, total_number: 4, total_page: 2 },
              },
              message: "OK",
            },
          };
        });

        const tiktok = makeTikTokAdsAdapter(httpClient);
        const fetchDaily = tiktok.fetchDailyCampaignMetrics;
        expect(fetchDaily).toBeDefined();
        if (fetchDaily === undefined) {
          return;
        }

        const usdCreds: AdCredentials = {
          accessToken: Redacted.make("tok_tt_daily"),
          currency: "USD",
          externalAccountId: "adv_usd",
        };

        // 1. Two-page daily fetch with purchase sum, dashes -> null, malformed dates skipped
        const dailyRows = yield* fetchDaily({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
          since: "2026-12-01",
          until: "2026-12-30", // exactly 30 days -> accepted
        });

        expect(seenRequests).toHaveLength(2);
        const req1 = new URL(seenRequests[0]?.url ?? "https://invalid.test");
        expect(req1.searchParams.get("dimensions")).toBe('["campaign_id","stat_time_day"]');
        expect(req1.searchParams.get("start_date")).toBe("2026-12-01");
        expect(req1.searchParams.get("end_date")).toBe("2026-12-30");
        expect(req1.searchParams.get("page_size")).toBe("1000");
        expect(req1.searchParams.get("filtering")).toContain("STATUS_ALL");

        // 2 valid rows (both malformed date rows skipped)
        expect(dailyRows).toHaveLength(2);
        expect(dailyRows[0]).toMatchObject({
          campaignName: "TikTok Launch",
          clicks: 55,
          conversionAction: "purchase",
          conversionValueMinorUnits: 7000, // 40.50 + 19.25 + 10.25 = 70.00 -> 7000 cents
          conversions: 6, // 3 + 2 + 1 = 6 (ignores conversion=999)
          currency: "USD",
          day: "2026-12-16",
          externalCampaignId: "tt_cmp_1",
          impressions: 2400,
          network: "tiktok",
          reach: 1900,
          spendMinorUnits: 1468, // 14.68 USD -> 1468
        });
        expect(dailyRows[1]).toMatchObject({
          campaignName: "TikTok Retargeting",
          clicks: 12,
          conversionAction: "purchase",
          conversionValueMinorUnits: null, // all "-" -> null
          conversions: 0, // ignores conversion=7 for purchase
          currency: "USD",
          day: "2026-12-17",
          externalCampaignId: "tt_cmp_2",
          impressions: 800,
          network: "tiktok",
          reach: null, // "-" -> null
          spendMinorUnits: 500,
        });

        // 2. Non-purchase conversionAction uses `conversion` with null value
        const leadRows = yield* fetchDaily({
          attributionWindow: "7d_click",
          conversionAction: "lead",
          credentials: usdCreds,
          since: "2026-12-16",
          until: "2026-12-17",
        });
        expect(leadRows[0]?.conversions).toBe(999);
        expect(leadRows[0]?.conversionValueMinorUnits).toBeNull();
        expect(leadRows[1]?.conversions).toBe(7);
        expect(leadRows[1]?.conversionValueMinorUnits).toBeNull();

        // 3. JPY and KWD minor-unit conversions for 14.68
        const jpyRows = yield* fetchDaily({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_tt_jpy"),
            currency: "JPY",
            externalAccountId: "adv_jpy",
          },
          since: "2026-12-17",
          until: "2026-12-17",
        });
        expect(jpyRows[0]?.spendMinorUnits).toBe(15);
        expect(jpyRows[0]?.conversionValueMinorUnits).toBe(15);

        const kwdRows = yield* fetchDaily({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: {
            accessToken: Redacted.make("tok_tt_kwd"),
            currency: "KWD",
            externalAccountId: "adv_kwd",
          },
          since: "2026-12-17",
          until: "2026-12-17",
        });
        expect(kwdRows[0]?.spendMinorUnits).toBe(14_680);
        expect(kwdRows[0]?.conversionValueMinorUnits).toBe(14_680);

        // 4. 31-day range rejected BEFORE making any HTTP request
        const countBefore31 = seenRequests.length;
        const tooLongExit = yield* Effect.exit(
          fetchDaily({
            attributionWindow: "7d_click",
            conversionAction: "purchase",
            credentials: usdCreds,
            since: "2026-12-01",
            until: "2026-12-31", // 31 days
          }),
        );
        expect(Exit.isFailure(tooLongExit)).toBe(true);
        expect(seenRequests.length).toBe(countBefore31);

        // 5. MTD report includes deleted campaigns (STATUS_ALL) and purchase mapping
        yield* TestClock.setTime(Date.UTC(2026, 11, 18, 12, 0, 0));
        const mtdCountBefore = seenRequests.length;
        const mtdRows = yield* tiktok.fetchCampaignSnapshots({
          attributionWindow: "7d_click",
          conversionAction: "purchase",
          credentials: usdCreds,
        });
        const mtdReq = new URL(seenRequests[mtdCountBefore]?.url ?? "https://invalid.test");
        expect(mtdReq.searchParams.get("filtering")).toContain("STATUS_ALL");
        expect(mtdRows).toHaveLength(2);
        expect(mtdRows.map((row) => row.externalCampaignId)).toEqual([
          "tt_active_1",
          "tt_deleted_2",
        ]);
        expect(mtdRows.reduce((sum, row) => sum + row.spendUsdCents, 0)).toBe(2518); // 1050 + 1468
        expect(mtdRows[0]?.conversions).toBe(3); // 2 + 1 (ignores conversion=99)
        expect(mtdRows[0]?.conversionValueUsdCents).toBe(7500); // 50 + 25

        // 6. >100 pages fails instead of returning a partial total
        let overPageRequests = 0;
        const overPageClient = makeStubHttpClient(({ url }) => {
          overPageRequests += 1;
          const page = Number(new URL(url).searchParams.get("page") ?? "1");
          return {
            body: {
              code: 0,
              data: {
                list: [
                  {
                    dimensions: {
                      campaign_id: `tt_p_${String(page)}`,
                      stat_time_day: "2026-12-17 00:00:00",
                    },
                    metrics: { campaign_name: "Paged", spend: "1.00" },
                  },
                ],
                page_info: { page, page_size: 1000, total_number: 101_000, total_page: 101 },
              },
              message: "OK",
            },
          };
        });
        const overPageAdapter = makeTikTokAdsAdapter(overPageClient);
        const overPageDaily = overPageAdapter.fetchDailyCampaignMetrics;
        expect(overPageDaily).toBeDefined();
        if (overPageDaily !== undefined) {
          const overPageExit = yield* Effect.exit(
            overPageDaily({
              attributionWindow: "7d_click",
              conversionAction: "purchase",
              credentials: usdCreds,
              since: "2026-12-17",
              until: "2026-12-17",
            }),
          );
          expect(Exit.isFailure(overPageExit)).toBe(true);
          expect(overPageRequests).toBe(100);
        }
      }),
  );

  it.effect(
    "TikTokAdsAdapter maps every HTTP 200 TikTok return code in Spec 4D §3.3 to the right AdAdapterError kind",
    () =>
      Effect.gen(function* () {
        const cases: readonly (readonly [number, AdAdapterError["kind"]])[] = [
          [40_016, "rate_limited"],
          [40_100, "rate_limited"],
          [40_132, "rate_limited"],
          [40_133, "rate_limited"],
          [40_102, "auth_expired"],
          [40_104, "auth_expired"],
          [40_105, "auth_expired"],
          [50_000, "network_error"],
          [50_002, "network_error"],
          [51_305, "network_error"],
          [60_001, "network_error"],
          [40_001, "permission_denied"],
          [40_300, "permission_denied"],
          [40_002, "invalid_request"],
          [20_001, "invalid_request"],
        ];

        for (const [code, expectedKind] of cases) {
          const httpClient = makeStubHttpClient(() => ({
            body: { code, data: {}, message: `TikTok return code ${String(code)}` },
            status: 200,
          }));
          const tiktok = makeTikTokAdsAdapter(httpClient);
          const fetchDaily = tiktok.fetchDailyCampaignMetrics;
          expect(fetchDaily).toBeDefined();
          if (fetchDaily === undefined) {
            return;
          }

          const result = yield* fetchDaily({
            attributionWindow: "7d_click",
            conversionAction: "purchase",
            credentials: {
              accessToken: Redacted.make("tok_tt_err"),
              currency: "USD",
              externalAccountId: "adv_err",
            },
            since: "2026-12-17",
            until: "2026-12-17",
          }).pipe(TikTokBusinessRetry.none, Effect.result);

          expect(result._tag).toBe("Failure");
          if (result._tag === "Failure") {
            expect(result.failure.kind).toBe(expectedKind);
            expect(result.failure.network).toBe("tiktok");
          }
        }
      }),
  );

  it.effect(
    "MetricsSyncWorker disconnects TikTok Ads account, deletes token, and audits connection.ads.revoked_upstream only when both report and advertiserInfo fail with auth_expired/permission_denied (never on Meta, rate limit, outage, or second-opinion success)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const ttRevokedId = AdAccountId.make("ad_tt_revoked");
          const ttSecondOkId = AdAccountId.make("ad_tt_second_ok");
          const ttRateLimitId = AdAccountId.make("ad_tt_ratelimit");
          const ttOutageId = AdAccountId.make("ad_tt_outage");
          const metaAuthFailId = AdAccountId.make("ad_meta_auth_fail");

          let metaCurrencyCalls = 0;
          let ttRateLimitCurrencyCalls = 0;
          let ttOutageCurrencyCalls = 0;

          const makeHttpForTikTok = () =>
            makeStubHttpClient(({ url }) => {
              const parsed = new URL(url);
              const isAdvertiserInfo = parsed.pathname.includes("advertiser/info");
              const advertiserId = isAdvertiserInfo
                ? (parsed.searchParams.get("advertiser_ids") ?? "")
                : (parsed.searchParams.get("advertiser_id") ?? "");

              if (advertiserId.includes("adv_revoked")) {
                return { body: { code: 40_105, data: {}, message: "Access token revoked" } };
              }
              if (advertiserId.includes("adv_second_ok")) {
                if (isAdvertiserInfo) {
                  return {
                    body: {
                      code: 0,
                      data: { list: [{ advertiser_id: "adv_second_ok", currency: "USD" }] },
                      message: "OK",
                    },
                  };
                }
                return { body: { code: 40_105, data: {}, message: "Report token error" } };
              }
              if (advertiserId.includes("adv_ratelimit")) {
                if (isAdvertiserInfo) {
                  ttRateLimitCurrencyCalls += 1;
                }
                return { body: { code: 40_100, data: {}, message: "Rate limited" } };
              }
              if (advertiserId.includes("adv_outage")) {
                if (isAdvertiserInfo) {
                  ttOutageCurrencyCalls += 1;
                }
                return { body: { code: 50_000, data: {}, message: "Internal error" } };
              }
              return { body: { code: 0, data: { list: [] }, message: "OK" } };
            });

          const realTikTokAdapter = makeTikTokAdsAdapter(makeHttpForTikTok());
          const harness = yield* makeWorkerHarness({
            adapters: {
              meta: {
                applyAndVerify: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "meta", reason: "unused" }),
                  ),
                fetchAccountCurrency: () => {
                  metaCurrencyCalls += 1;
                  return Effect.fail(
                    new AdAdapterError({
                      kind: "auth_expired",
                      network: "meta",
                      reason: "Meta token expired",
                    }),
                  );
                },
                fetchCampaignSnapshots: () =>
                  Effect.fail(
                    new AdAdapterError({
                      kind: "auth_expired",
                      network: "meta",
                      reason: "Meta token expired",
                    }),
                  ),
                network: "meta",
                readCampaignBudget: () =>
                  Effect.succeed({
                    active: false,
                    budgetRef: "synthetic-budget",
                    dailyBudgetCents: 5000,
                  }),
                rollbackChange: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "meta", reason: "unused" }),
                  ),
              },
              tiktok: realTikTokAdapter,
            },
          });

          for (const account of [
            {
              externalAccountId: "adv_revoked",
              id: ttRevokedId,
              name: "TikTok Revoked",
              network: "tiktok" as const,
            },
            {
              externalAccountId: "adv_second_ok",
              id: ttSecondOkId,
              name: "TikTok Second Opinion OK",
              network: "tiktok" as const,
            },
            {
              externalAccountId: "adv_ratelimit",
              id: ttRateLimitId,
              name: "TikTok Rate Limited",
              network: "tiktok" as const,
            },
            {
              externalAccountId: "adv_outage",
              id: ttOutageId,
              name: "TikTok Outage",
              network: "tiktok" as const,
            },
            {
              externalAccountId: "act_meta_expired",
              id: metaAuthFailId,
              name: "Meta Expired",
              network: "meta" as const,
            },
          ]) {
            yield* connectTestAdAccount({
              adAccountId: account.id,
              currency: "USD",
              displayName: account.name,
              externalAccountId: account.externalAccountId,
              network: account.network,
              ownerHeaders: harness.ownerHeaders,
              peal: harness.peal,
              vault: harness.vault,
              workspaceId: harness.workspaceId,
            });
          }
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          // 1. Both calls 40105 on TikTok -> disconnected, token deleted, audit event recorded
          expect(adsView?.accounts[ttRevokedId]?.status).toBe("disconnected");
          const revokedToken = yield* harness.opStore.getEncryptedToken(ttRevokedId);
          expect(revokedToken).toBeNull();

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          const revocationEvents = auditEvents.filter(
            (event) =>
              event.action === "connection.ads.revoked_upstream" && event.targetId === ttRevokedId,
          );
          expect(revocationEvents).toHaveLength(1);

          // 2. 40105 followed by advertiser/info success -> stays connected & token kept
          expect(adsView?.accounts[ttSecondOkId]?.status).toBe("connectedReadOnly");
          const secondOkToken = yield* harness.opStore.getEncryptedToken(ttSecondOkId);
          expect(secondOkToken).not.toBeNull();

          // 3. 40100 rate limit & 50000 outage -> never call second opinion, stay connected
          expect(ttRateLimitCurrencyCalls).toBe(0);
          expect(ttOutageCurrencyCalls).toBe(0);
          expect(adsView?.accounts[ttRateLimitId]?.status).toBe("connectedReadOnly");
          expect(adsView?.accounts[ttOutageId]?.status).toBe("connectedReadOnly");
          const rateLimitToken = yield* harness.opStore.getEncryptedToken(ttRateLimitId);
          const outageToken = yield* harness.opStore.getEncryptedToken(ttOutageId);
          expect(rateLimitToken).not.toBeNull();
          expect(outageToken).not.toBeNull();

          // 4. Meta auth_expired -> never calls second opinion, stays connected & token kept
          expect(metaCurrencyCalls).toBe(0);
          expect(adsView?.accounts[metaAuthFailId]?.status).toBe("connectedReadOnly");
          const metaToken = yield* harness.opStore.getEncryptedToken(metaAuthFailId);
          expect(metaToken).not.toBeNull();
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker disconnects TikTok Ads account with unknown currency when both advertiserInfo (40105) and report probe (40105) confirm revocation",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const accountId = AdAccountId.make("ad_tt_unknown_revoked");
          const reportRequests: URL[] = [];
          const logCapture = makeLogCapture();

          const httpClient = makeStubHttpClient(({ url }) => {
            const parsed = new URL(url);
            if (parsed.pathname.includes("report/integrated/get")) {
              reportRequests.push(parsed);
            }
            return { body: { code: 40_105, data: {}, message: "Access token revoked" } };
          });

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(httpClient),
            },
          });

          yield* connectTestAdAccount({
            adAccountId: accountId,
            displayName: "TikTok Unknown Currency Revoked",
            externalAccountId: "adv_unknown_revoked",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide([harness.sharedLayer, logCapture.layer]),
          );
          yield* harness.drain;

          expect(reportRequests).toHaveLength(1);
          const probe = reportRequests[0];
          expect(probe?.searchParams.get("advertiser_id")).toBe("adv_unknown_revoked");
          expect(probe?.searchParams.get("data_level")).toBe("AUCTION_CAMPAIGN");
          expect(probe?.searchParams.get("report_type")).toBe("BASIC");
          expect(probe?.searchParams.get("dimensions")).toBe(JSON.stringify(["campaign_id"]));
          expect(probe?.searchParams.get("metrics")).toBe(JSON.stringify(["spend"]));
          expect(probe?.searchParams.get("page")).toBe("1");
          expect(probe?.searchParams.get("page_size")).toBe("1");
          expect(probe?.searchParams.get("start_date")).toBe("2026-12-18");
          expect(probe?.searchParams.get("end_date")).toBe("2026-12-18");

          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[accountId]?.status).toBe("disconnected");
          const storedToken = yield* harness.opStore.getEncryptedToken(accountId);
          expect(storedToken).toBeNull();

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          const revocationEvents = auditEvents.filter(
            (event) =>
              event.action === "connection.ads.revoked_upstream" && event.targetId === accountId,
          );
          expect(revocationEvents).toHaveLength(1);
          expect(
            logCapture.entries.some(
              (entry) => entry.annotations["operation"] === "fetch_account_currency",
            ),
          ).toBe(false);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker keeps TikTok Ads account with unknown currency connected when advertiserInfo fails with 40001 but report probe succeeds (0)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const accountId = AdAccountId.make("ad_tt_unknown_perm_ok");
          let reportCalls = 0;
          const logCapture = makeLogCapture();

          const httpClient = makeStubHttpClient(({ url }) => {
            const parsed = new URL(url);
            if (parsed.pathname.includes("report/integrated/get")) {
              reportCalls += 1;
              return { body: { code: 0, data: { list: [] }, message: "OK" } };
            }
            return { body: { code: 40_001, data: {}, message: "No advertiser info permission" } };
          });

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(httpClient),
            },
          });

          yield* connectTestAdAccount({
            adAccountId: accountId,
            displayName: "TikTok Unknown Currency Report OK",
            externalAccountId: "adv_unknown_perm_ok",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide([harness.sharedLayer, logCapture.layer]),
          );
          yield* harness.drain;

          expect(reportCalls).toBe(1);
          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[accountId]?.status).toBe("connectedReadOnly");
          const storedToken = yield* harness.opStore.getEncryptedToken(accountId);
          expect(storedToken).not.toBeNull();

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditEvents.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" && event.targetId === accountId,
            ),
          ).toHaveLength(0);
          expect(
            logCapture.entries.some(
              (entry) => entry.annotations["operation"] === "fetch_account_currency",
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker keeps TikTok Ads account with unknown currency connected when advertiserInfo fails with 40105 and report probe fails with 50000 outage",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const accountId = AdAccountId.make("ad_tt_unknown_outage");
          let reportCalls = 0;

          const httpClient = makeStubHttpClient(({ url }) => {
            const parsed = new URL(url);
            if (parsed.pathname.includes("report/integrated/get")) {
              reportCalls += 1;
              return { body: { code: 50_000, data: {}, message: "Internal error" } };
            }
            return { body: { code: 40_105, data: {}, message: "Access token revoked" } };
          });

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(httpClient),
            },
          });

          yield* connectTestAdAccount({
            adAccountId: accountId,
            displayName: "TikTok Unknown Currency Outage",
            externalAccountId: "adv_unknown_outage",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(reportCalls).toBe(1);
          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[accountId]?.status).toBe("connectedReadOnly");
          const storedToken = yield* harness.opStore.getEncryptedToken(accountId);
          expect(storedToken).not.toBeNull();

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditEvents.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" && event.targetId === accountId,
            ),
          ).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker skips report probe and keeps TikTok Ads account with unknown currency connected when advertiserInfo returns 40100 rate limit",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const accountId = AdAccountId.make("ad_tt_unknown_ratelimit");
          let reportCalls = 0;

          const httpClient = makeStubHttpClient(({ url }) => {
            const parsed = new URL(url);
            if (parsed.pathname.includes("report/integrated/get")) {
              reportCalls += 1;
              return { body: { code: 40_105, data: {}, message: "Should not be called" } };
            }
            return { body: { code: 40_100, data: {}, message: "Rate limited" } };
          });

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(httpClient),
            },
          });

          yield* connectTestAdAccount({
            adAccountId: accountId,
            displayName: "TikTok Unknown Currency Rate Limited",
            externalAccountId: "adv_unknown_ratelimit",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(reportCalls).toBe(0);
          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[accountId]?.status).toBe("connectedReadOnly");
          const storedToken = yield* harness.opStore.getEncryptedToken(accountId);
          expect(storedToken).not.toBeNull();

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditEvents.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" && event.targetId === accountId,
            ),
          ).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker keeps TikTok Ads account connected and preserves the new token when a reconnect replaces the token before 40105/40105 revocation disconnects it",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const accountId = AdAccountId.make("ad_tt_unknown_reconnected");
          let reportCalls = 0;
          let onReportProbe: (() => Effect.Effect<void>) | null = null;

          const httpClient = HttpClient.make((request) =>
            Effect.gen(function* () {
              const parsed = new URL(request.url);
              if (parsed.pathname.includes("report/integrated/get")) {
                reportCalls += 1;
                if (onReportProbe !== null) {
                  yield* onReportProbe();
                }
              }

              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({ code: 40_105, data: {}, message: "Old token revoked" }),
                  {
                    headers: { "content-type": "application/json" },
                    status: 200,
                  },
                ),
              );
            }),
          );

          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(httpClient),
            },
          });

          yield* connectTestAdAccount({
            adAccountId: accountId,
            displayName: "TikTok Unknown Currency Reconnected",
            externalAccountId: "adv_unknown_reconnected",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          onReportProbe = () =>
            harness.vault
              .storeAdCredential({
                accountRefId: accountId,
                credentials: {
                  accessToken: Redacted.make("tok_ad_tt_unknown_reconnected_new"),
                  externalAccountId: "adv_unknown_reconnected",
                },
                expiresAtMs: null,
                network: "tiktok",
                refreshToken: null,
                workspaceId: harness.workspaceId,
              })
              .pipe(Effect.orDie);

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(reportCalls).toBe(1);
          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[accountId]?.status).toBe("connectedReadOnly");

          const currentCred = yield* harness.vault.getAdCredential(accountId, {
            workspaceId: harness.workspaceId,
          });
          expect(Redacted.value(currentCred.credentials.accessToken)).toBe(
            "tok_ad_tt_unknown_reconnected_new",
          );

          const auditEvents = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditEvents.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" && event.targetId === accountId,
            ),
          ).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker skips ad spend sync when currency resolution fails or returns null, and skips vault currency backfill when already set",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const failCurrId = AdAccountId.make("ad_curr_fail");
          const nullCurrId = AdAccountId.make("ad_curr_null");
          const knownCurrId = AdAccountId.make("ad_curr_known");
          let snapshotCalls = 0;

          const harness = yield* makeWorkerHarness({
            adapters: {
              meta: {
                applyAndVerify: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "meta", reason: "unused" }),
                  ),
                fetchAccountCurrency: (credentials) =>
                  credentials.externalAccountId === "act_curr_fail"
                    ? Effect.fail(
                        new AdAdapterError({
                          kind: "network_error",
                          network: "meta",
                          reason: "upstream 503",
                        }),
                      )
                    : Effect.succeed(null),
                fetchCampaignSnapshots: () => {
                  snapshotCalls += 1;
                  return Effect.succeed([]);
                },
                network: "meta",
                readCampaignBudget: () =>
                  Effect.succeed({
                    active: false,
                    budgetRef: "synthetic-budget",
                    dailyBudgetCents: 5000,
                  }),
                rollbackChange: () =>
                  Effect.fail(
                    new AdAdapterError({ kind: "unknown", network: "meta", reason: "unused" }),
                  ),
              },
            },
          });

          for (const account of [
            { currency: undefined, ext: "act_curr_fail", id: failCurrId },
            { currency: undefined, ext: "act_curr_null", id: nullCurrId },
            { currency: "USD" as const, ext: "act_curr_known", id: knownCurrId },
          ]) {
            yield* harness.vault.storeAdCredential({
              accountRefId: account.id,
              credentials: {
                accessToken: Redacted.make(`tok_${account.id}`),
                ...(account.currency !== undefined ? { currency: account.currency } : {}),
                externalAccountId: account.ext,
              },
              expiresAtMs: null,
              network: "meta",
              refreshToken: null,
              workspaceId: harness.workspaceId,
            });
          }

          let backfillCalls = 0;
          const spyVault = Layer.succeed(TokenVault, {
            ...harness.vault,
            updateAdAccountCurrency: ({
              workspaceId: wsId,
              adAccountId: accountId,
              currency: ccy,
            }) => {
              backfillCalls += 1;
              return harness.vault.updateAdAccountCurrency({
                workspaceId: wsId,
                adAccountId: accountId,
                currency: ccy,
              });
            },
          });

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide([harness.sharedLayer, spyVault]),
          );

          // Only knownCurrId fetches snapshots (both failCurrId and nullCurrId skipped), and no redundant backfill occurs
          expect(snapshotCalls).toBe(1);
          expect(backfillCalls).toBe(0);
        }),
      ),
  );

  it.effect(
    "MetricsSyncWorker keeps token and skips revoked audit event when DisconnectAdAccount fails once, retries cleanly on next sync, and still deletes orphan tokens on AdAccountNotFound",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const retryAcctId = AdAccountId.make("ad_tt_disc_retry");
          const orphanAcctId = AdAccountId.make("ad_tt_orphan_tok");

          const revokedClient = makeStubHttpClient(() => ({
            body: { code: 40_105, data: {}, message: "Access token revoked" },
          }));
          const harness = yield* makeWorkerHarness({
            adapters: {
              tiktok: makeTikTokAdsAdapter(revokedClient),
            },
          });

          // 1. Connected TikTok account whose DisconnectAdAccount will fail once
          yield* connectTestAdAccount({
            adAccountId: retryAcctId,
            currency: "USD",
            displayName: "TikTok Disconnect Retry",
            externalAccountId: "adv_disc_retry",
            network: "tiktok",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });

          // 2. Orphan TikTok token with no AdAccount aggregate (DisconnectAdAccount -> AdAccountNotFound)
          yield* harness.vault.storeAdCredential({
            accountRefId: orphanAcctId,
            credentials: {
              accessToken: Redacted.make("tok_orphan_tt"),
              currency: "USD",
              externalAccountId: "adv_orphan_tt",
            },
            expiresAtMs: null,
            network: "tiktok",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          let failOnce = true;
          const flakyDisconnectPeal = Layer.succeed(PealApi.Client, {
            ...harness.peal,
            DisconnectAdAccount: (command, options) => {
              if (command.adAccountId === retryAcctId && failOnce) {
                failOnce = false;
                return Effect.fail(
                  new Forbidden({ reason: "Simulated transient disconnect failure" }),
                );
              }
              return harness.peal.DisconnectAdAccount(command, options);
            },
          });

          // Sync 1: DisconnectAdAccount fails for retryAcctId -> token & connectedReadOnly stay intact, 0 audit events for retryAcctId;
          // orphanAcctId hits AdAccountNotFound -> orphan token IS deleted & audited!
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide([harness.sharedLayer, flakyDisconnectPeal]),
          );
          yield* harness.drain;

          const adsAfterSync1 = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsAfterSync1?.accounts[retryAcctId]?.status).toBe("connectedReadOnly");
          const retryTokenAfterSync1 = yield* harness.opStore.getEncryptedToken(retryAcctId);
          expect(retryTokenAfterSync1).not.toBeNull();
          const orphanTokenAfterSync1 = yield* harness.opStore.getEncryptedToken(orphanAcctId);
          expect(orphanTokenAfterSync1).toBeNull();

          const auditsAfterSync1 = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditsAfterSync1.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" &&
                event.targetId === retryAcctId,
            ),
          ).toHaveLength(0);
          expect(
            auditsAfterSync1.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" &&
                event.targetId === orphanAcctId,
            ),
          ).toHaveLength(1);

          // Sync 2: DisconnectAdAccount succeeds for retryAcctId -> disconnected, token deleted, audit event recorded!
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            TikTokBusinessRetry.none,
            Effect.provide([harness.sharedLayer, flakyDisconnectPeal]),
          );
          yield* harness.drain;

          const adsAfterSync2 = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsAfterSync2?.accounts[retryAcctId]?.status).toBe("disconnected");
          const retryTokenAfterSync2 = yield* harness.opStore.getEncryptedToken(retryAcctId);
          expect(retryTokenAfterSync2).toBeNull();

          const auditsAfterSync2 = yield* harness.opStore.listAuditEvents(harness.workspaceId, 50);
          expect(
            auditsAfterSync2.filter(
              (event) =>
                event.action === "connection.ads.revoked_upstream" &&
                event.targetId === retryAcctId,
            ),
          ).toHaveLength(1);
        }),
      ),
  );
});
