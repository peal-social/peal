import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, CreateWorkspace, DisconnectAdAccount, PealApi } from "@peal/domain";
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
    const res = handler({ bodyText, method: request.method, url: request.url });

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(res.body), {
          headers: { "content-type": "application/json" },
          status: res.status ?? 200,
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
  readonly currency: "USD" | "JPY" | "KWD";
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
        currency: input.currency,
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
        currency: input.currency,
        externalAccountId: input.externalAccountId,
      },
      expiresAtMs: null,
      network: input.network,
      refreshToken: null,
      workspaceId: input.workspaceId,
    });
  });

describe("PR E — Daily paid campaign metrics adapters & worker persistence", () => {
  it.effect(
    "Meta adapter sends time_increment=1, time_range, level=campaign, fields, paginates, keeps MTD fetchCampaignSnapshots unchanged, and converts JPY & KWD cleanly",
    () =>
      Effect.gen(function* () {
        const requests: URL[] = [];

        const httpClient = makeStubHttpClient(({ url }) => {
          const parsed = new URL(url);
          requests.push(parsed);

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
          const parsed = Schema.decodeOption(GoogleSearchBodySchema)(bodyText);
          const query = parsed._tag === "Some" ? parsed.value.query : "";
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
            // Two campaigns x two days to prove join keys on BOTH campaignId and day
            return {
              body: {
                results: [
                  {
                    campaign: { id: "g_cmp_1" },
                    metrics: { conversions: 2, conversionsValue: 120.5 },
                    segments: { date: "2026-12-16" },
                  },
                  {
                    campaign: { id: "g_cmp_1" },
                    metrics: { conversions: 5, conversionsValue: 310.25 },
                    segments: { date: "2026-12-17" },
                  },
                  {
                    campaign: { id: "g_cmp_2" },
                    metrics: { conversions: 1, conversionsValue: 50 },
                    segments: { date: "2026-12-16" },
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
        expect(convDailyQuery).toContain(
          "WHERE segments.date BETWEEN '2026-12-11' AND '2026-12-18' AND segments.conversion_action_name = 'purchase'",
        );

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

        // 5. TikTok Ads & X Ads keep daily paid metrics disabled/excluded
        const tiktok = makeTikTokAdsAdapter(httpClient);
        const xAds = makeXAdsAdapter(httpClient);
        expect(tiktok.fetchDailyCampaignMetrics).toBeUndefined();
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

          const metaDay1 = metaAdsBody.data.find((r) => r.day === "2026-12-11");
          const metaDay2 = metaAdsBody.data.find((r) => r.day === "2026-12-17");
          const metaDay3 = metaAdsBody.data.find((r) => r.day === "2026-12-18");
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
          expect(googleAdsBody.data.find((r) => r.day === "2026-12-10")?.isFinalized).toBe(true);
          expect(googleAdsBody.data.find((r) => r.day === "2026-12-17")?.isFinalized).toBe(false);
          expect(googleAdsBody.data.every((r) => r.reach === null)).toBe(true);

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
            fetchCampaignSnapshots: (network, creds, attributionWindow, conversionAction) =>
              Effect.succeed([
                {
                  attributionWindow,
                  campaignName: "Campaign",
                  clicks: 0,
                  conversionAction,
                  conversionValueUsdCents: 0,
                  conversions: 0,
                  currency: creds.currency ?? "USD",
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

          const res = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          expect(res.status).toBe(200);
          const rawBody = yield* Effect.promise(() => res.json());
          const body = Schema.decodeUnknownSync(PaidAdsResponseSchema)(rawBody);

          const allZero = body.data.find((r) => r.day === "2026-12-15");
          expect(allZero?.ctr).toBeNull();
          expect(allZero?.cpcMinorUnits).toBeNull();
          expect(allZero?.cpmMinorUnits).toBeNull();
          expect(allZero?.roas).toBeNull();
          expect(allZero?.reach).toBe(0);

          const noClicks = body.data.find((r) => r.day === "2026-12-16");
          expect(noClicks?.ctr).toBe(0);
          expect(noClicks?.cpcMinorUnits).toBeNull();
          expect(noClicks?.cpmMinorUnits).toBe(5000);
          expect(noClicks?.roas).toBe(0);

          const zeroSpend = body.data.find((r) => r.day === "2026-12-17");
          expect(zeroSpend?.ctr).toBe(0.01);
          expect(zeroSpend?.cpcMinorUnits).toBe(0);
          expect(zeroSpend?.cpmMinorUnits).toBe(0);
          expect(zeroSpend?.roas).toBeNull();

          const nullConv = body.data.find((r) => r.day === "2026-12-18" && r.network === "meta");
          expect(nullConv?.currency).toBe("JPY");
          expect(nullConv?.conversionValueMinorUnits).toBeNull();
          expect(nullConv?.roas).toBeNull();
          expect(nullConv?.cpcMinorUnits).toBe(200);
          expect(nullConv?.cpmMinorUnits).toBe(10_000);

          const kwdRow = body.data.find((r) => r.network === "google");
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
            fetchCampaignSnapshots: (network, creds, attributionWindow, conversionAction) =>
              Effect.gen(function* () {
                mtdFetchedFor.push(creds.externalAccountId);

                // Disconnect mid-fetch so the worker passes the initial `status === "disconnected"`
                // pre-check and hits `SyncAdAccountMonthSpend` rejection in the `AdAccount` aggregate.
                if (
                  creds.externalAccountId === "act_disconnected" &&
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
                    currency: creds.currency ?? "USD",
                    externalCampaignId: `cmp_${creds.externalAccountId}`,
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
                  rows.some((r) => r.adAccountId === failingMetaId)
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
              (e) =>
                e.annotations["operation"] === "sync_ad_month_spend" &&
                e.annotations["entityId"] === disconnectedMetaId,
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
              (e) =>
                e.annotations["operation"] === "fetch_daily_paid_metrics" &&
                e.annotations["entityId"] === failingMetaId,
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
              (e) =>
                e.annotations["operation"] === "fetch_daily_paid_metrics" &&
                e.annotations["entityId"] === failingMetaId,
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
              (e) =>
                e.annotations["operation"] === "record_paid_analytics_snapshots" &&
                e.annotations["entityId"] === failingMetaId,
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
              (e) =>
                e.annotations["operation"] === "record_paid_analytics_snapshots" &&
                e.annotations["entityId"] === failingMetaId,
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
              (e) =>
                e.annotations["operation"] === "record_paid_analytics_snapshots" &&
                e.annotations["entityId"] === metaAccountId,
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
              (e) =>
                e.annotations["operation"] === "record_paid_analytics_snapshots" &&
                e.annotations["entityId"] === metaAccountId,
            ),
          ).toBe(true);

          const res = yield* Effect.promise(() =>
            harness.handler(
              new Request("https://api.peal.example/v1/analytics/ads", {
                headers: { authorization: "Bearer peal_sk_paid_read" },
              }),
            ),
          );
          const rawBody = yield* Effect.promise(() => res.json());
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
            const ws = WorkspaceId.make("ws_no_pstore");
            const uid = UserId.make("usr_no_pstore");
            yield* opStore.upsertMembership({
              email: "owner@nostore.example",
              mfaEnabled: true,
              name: "Owner",
              role: "owner",
              userId: uid,
              workspaceId: ws,
            });
            yield* auth.registerSession({ secondFactor: true, token: "tok_np", userId: uid });
            yield* auth.registerSession({
              role: "owner",
              secondFactor: true,
              token: "tok_no",
              userId: uid,
              workspaceId: ws,
            });
            const pHeaders = Headers.fromInput({ authorization: "Bearer tok_np" });
            const oHeaders = Headers.fromInput({ authorization: "Bearer tok_no" });
            yield* peal.CreateWorkspace(
              new CreateWorkspace({
                name: "No PlatformStore",
                ownerId: uid,
                slug: "no-pstore",
                timeZone: TimeZone.make("UTC"),
                workspaceId: ws,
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
              workspaceId: ws,
            });
            yield* runtimeNoStore.control.drain;
            const noStoreSummary = yield* syncWorkspaceMetricsOnce({ workspaceId: ws });
            expect(noStoreSummary.adAccountsSpendSynced).toBe(1);
          }).pipe(Effect.provide(noStoreShared));

          expect(dailyFetchCalls).toBe(countBeforeNoStore);
        }),
      ),
  );
});
