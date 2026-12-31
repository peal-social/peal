import { describe, expect, it } from "@effect/vitest";
import { ConnectAdAccount, ConnectSocialAccount, CreateWorkspace, PealApi } from "@peal/domain";
import type { AdNetwork, AttributionWindow } from "@peal/shared/Ads";
import { AdAccountId, ProfileId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import { WebhookDeliveryBody } from "@peal/shared/WebhookEvents";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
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
import type {
  NativePostMetricRow,
  SocialCredentials,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import type { PlatformStoreShape } from "../src/db/PlatformStore.ts";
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
import { WebhookDeliveryPayloadSchema } from "../src/workers/WebhookDeliveryWorker.ts";

const WebhookDeliveryBodyJson = Schema.fromJsonString(WebhookDeliveryBody);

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

type FetchNativeHandler = (
  platform: SocialPlatform,
  credentials: SocialCredentials,
) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;

type FetchPaidDailyHandler = (input: {
  readonly attributionWindow: AttributionWindow;
  readonly conversionAction: string;
  readonly credentials: AdCredentials;
  readonly network: AdNetwork;
  readonly since: string;
  readonly until: string;
}) => Effect.Effect<readonly DailyAdCampaignMetricRow[], AdAdapterError>;

type FetchPaidMtdHandler = (input: {
  readonly attributionWindow: AttributionWindow;
  readonly conversionAction: string;
  readonly credentials: AdCredentials;
  readonly network: AdNetwork;
}) => Effect.Effect<readonly AdCampaignMetricRow[], AdAdapterError>;

const decodeAnalyticsSyncedJob = (payloadJson: string) => {
  const delivery = Schema.decodeSync(WebhookDeliveryPayloadSchema)(payloadJson);
  const envelope = Schema.decodeSync(WebhookDeliveryBodyJson)(delivery.payloadJson);
  expect(envelope.type).toBe("analytics.synced");

  return { delivery, envelope };
};

const makeHarness = (options: {
  readonly fetchNativePosts?: FetchNativeHandler;
  readonly fetchPaidDaily?: FetchPaidDailyHandler;
  readonly fetchPaidMtd?: FetchPaidMtdHandler;
  readonly wrapOpStore?: (inner: OperationalStoreShape) => OperationalStoreShape;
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

    const opStoreLayer =
      options.wrapOpStore !== undefined
        ? Layer.effect(OperationalStore, Effect.map(OperationalStore, options.wrapOpStore)).pipe(
            Layer.provide(OperationalStoreMemory),
          )
        : OperationalStoreMemory;

    const platformLayer =
      options.wrapPlatformStore !== undefined
        ? Layer.effect(PlatformStore, Effect.map(PlatformStore, options.wrapPlatformStore)).pipe(
            Layer.provide(PlatformStoreMemory),
          )
        : PlatformStoreMemory;

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform): SocialPlatformAdapter => ({
        fetchNativePosts: (credentials) =>
          options.fetchNativePosts !== undefined
            ? options.fetchNativePosts(platform, credentials)
            : Effect.succeed([]),
        platform,
        publish: () =>
          Effect.fail(
            new SocialAdapterError({ kind: "content_rejected", platform, reason: "unused" }),
          ),
        verifyLive: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "verification_unconfirmed",
              platform,
              reason: "unused",
            }),
          ),
      }),
    });

    const adRegistryLayer = Layer.succeed(AdAdapterRegistry, {
      get: (network): AdNetworkAdapter => ({
        applyAndVerify: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
        fetchCampaignSnapshots: ({ attributionWindow, conversionAction, credentials }) =>
          options.fetchPaidMtd !== undefined
            ? options.fetchPaidMtd({
                attributionWindow,
                conversionAction,
                credentials,
                network,
              })
            : Effect.succeed([]),
        ...(options.fetchPaidDaily !== undefined
          ? {
              fetchDailyCampaignMetrics: ({
                attributionWindow,
                conversionAction,
                credentials,
                since,
                until,
              }) =>
                options.fetchPaidDaily !== undefined
                  ? options.fetchPaidDaily({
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
          Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 5000 }),
        rollbackChange: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
      }),
    });

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      opStoreLayer,
      platformLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      socialRegistryLayer,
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

    const workspaceId = WorkspaceId.make("ws_analytics_wh");
    const otherWorkspaceId = WorkspaceId.make("ws_analytics_other");
    const ownerId = UserId.make("usr_analytics_wh");

    const { adRegistry, auth, opStore, peal, platformStore, socialRegistry, vault } =
      yield* Effect.gen(function* () {
        const adRegistry = yield* AdAdapterRegistry;
        const auth = yield* AuthService;
        const opStore = yield* OperationalStore;
        const platformStore = yield* PlatformStore;
        const socialRegistry = yield* SocialAdapterRegistry;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;

        return { adRegistry, auth, opStore, peal, platformStore, socialRegistry, vault };
      }).pipe(Effect.provide(sharedLayer));

    const layerWithoutOpStore = Layer.mergeAll(
      Layer.succeed(TokenVault, vault),
      Layer.succeed(SocialAdapterRegistry, socialRegistry),
      Layer.succeed(AdAdapterRegistry, adRegistry),
      Layer.succeed(AuthService, auth),
      Layer.succeed(PealApi.Client, peal),
      Layer.succeed(PlatformStore, platformStore),
      Layer.succeed(Clock.Clock, clock),
    );

    yield* opStore.upsertMembership({
      email: "owner@analytics-wh.example",
      mfaEnabled: true,
      name: "Analytics Owner",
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

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Analytics Webhook Workspace",
        ownerId,
        slug: "analytics-wh",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    const endpointId = "wh_ep_analytics_1";
    yield* opStore.saveWebhookEndpoint({
      createdAtIso: "2026-12-18T00:00:00.000Z",
      events: ["analytics.synced"],
      id: endpointId,
      revoked: false,
      secretCiphertext: "whsec_c2VjcmV0X2FuYWx5dGljcw==",
      url: "https://hooks.example.test/analytics",
      workspaceId,
    });

    // Unsubscribed endpoint in the same workspace and subscribed endpoint in another workspace
    yield* opStore.saveWebhookEndpoint({
      createdAtIso: "2026-12-18T00:00:00.000Z",
      events: ["post.published"],
      id: "wh_ep_unsubscribed",
      revoked: false,
      secretCiphertext: "whsec_dW5zdWJzY3JpYmVk",
      url: "https://hooks.example.test/posts-only",
      workspaceId,
    });
    yield* opStore.saveWebhookEndpoint({
      createdAtIso: "2026-12-18T00:00:00.000Z",
      events: ["analytics.synced"],
      id: "wh_ep_other_ws",
      revoked: false,
      secretCiphertext: "whsec_b3RoZXJfd3M=",
      url: "https://hooks.example.test/other-ws",
      workspaceId: otherWorkspaceId,
    });

    return {
      baseMs,
      drain: runtime.control.drain,
      endpointId,
      layerWithoutOpStore,
      opStore,
      ownerHeaders,
      peal,
      platformStore,
      sharedLayer,
      vault,
      workspaceId,
    };
  });

const connectSocial = (input: {
  readonly externalAccountId: string;
  readonly handle: string;
  readonly ownerHeaders: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: SocialPlatform;
  readonly profileId?: ProfileId;
  readonly socialAccountId: SocialAccountId;
  readonly vault: TokenVault["Service"];
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    yield* input.peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: `Account ${input.handle}`,
        externalAccountId: input.externalAccountId,
        handle: input.handle,
        loginKind: input.platform === "linkedin" ? "linkedinPage" : null,
        platform: input.platform,
        ...(input.profileId !== undefined ? { profileId: input.profileId } : {}),
        socialAccountId: input.socialAccountId,
        tokenExpiresAt: null,
        vaultRef: `vault/${input.socialAccountId}`,
        workspaceId: input.workspaceId,
      }),
      { headers: input.ownerHeaders },
    );
    yield* input.vault.storeSocialCredential({
      accountRefId: input.socialAccountId,
      credentials: {
        accessToken: Redacted.make(`tok_${input.socialAccountId}`),
        externalAccountId: input.externalAccountId,
        handle: input.handle,
      },
      expiresAtMs: null,
      platform: input.platform,
      refreshToken: null,
      scopes: "read",
      workspaceId: input.workspaceId,
      xAnalyticsOptIn: false,
    });
  });

const connectAd = (input: {
  readonly adAccountId: AdAccountId;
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
        currency: "USD",
        defaultAttributionWindow: "1d_view_7d_click",
        displayName: `Ad ${input.adAccountId}`,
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
        currency: "USD",
        externalAccountId: input.externalAccountId,
      },
      expiresAtMs: null,
      network: input.network,
      refreshToken: null,
      workspaceId: input.workspaceId,
    });
  });

const sampleOrganicPost = (
  platform: SocialPlatform,
  externalPostId: string,
  likes: number,
): NativePostMetricRow => ({
  avgWatchTimeMs: null,
  clicks: 12,
  comments: 4,
  completionRate: null,
  externalPostId,
  impressions: 500,
  likes,
  permalink: `https://example.test/${platform}/${externalPostId}`,
  platform,
  publishedAtIso: "2026-12-17T10:00:00.000Z",
  reach: 420,
  saves: 2,
  shares: 3,
  source: "native",
  views: 600,
  watchTimeMs: null,
});

const sampleDailyPaidRow = (
  network: AdNetwork,
  {
    day,
    externalCampaignId,
    spendMinorUnits,
  }: {
    readonly day: string;
    readonly externalCampaignId: string;
    readonly spendMinorUnits: number;
  },
): DailyAdCampaignMetricRow => ({
  attributionWindow: "1d_view_7d_click",
  campaignName: `Campaign ${externalCampaignId}`,
  clicks: 25,
  conversionAction: "purchase",
  conversionValueMinorUnits: 9000,
  conversions: 3,
  currency: "USD",
  day,
  externalCampaignId,
  impressions: 1200,
  network,
  reach: 950,
  spendMinorUnits,
});

describe("PR F: analytics.synced webhook emission in MetricsSyncWorker", () => {
  it.effect(
    "emits NO analytics.synced event when zero rows are written or metrics are unchanged on re-sync",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let emitRows = false;
          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              emitRows
                ? Effect.succeed([sampleOrganicPost(platform, "post_unchanged_1", 10)])
                : Effect.succeed([]),
            fetchPaidDaily: ({ network }) =>
              emitRows
                ? Effect.succeed([
                    sampleDailyPaidRow(network, {
                      day: "2026-12-18",
                      externalCampaignId: "cmp_unchanged_1",
                      spendMinorUnits: 1500,
                    }),
                  ])
                : Effect.succeed([]),
          });

          yield* connectSocial({
            externalAccountId: "ext_li_empty",
            handle: "@li-empty",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_empty"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: AdAccountId.make("ad_meta_empty"),
            externalAccountId: "act_meta_empty",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // 1. Zero rows returned -> no analytics.synced jobs
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const zeroRowJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(zeroRowJobs).toEqual([]);

          // 2. First real write -> emits organic + paid events
          emitRows = true;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const firstJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(firstJobs.length).toBe(2);

          // 3. Re-sync with identical metrics -> PlatformStore skips unchanged rows (written=0) -> NO new jobs
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const unchangedJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 50,
          });
          expect(unchangedJobs).toEqual([]);
        }),
      ),
  );

  it.effect(
    "emits exactly ONE organicPost analytics.synced event with highest deltaCursor across multiple social accounts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({
            fetchNativePosts: (platform, credentials) => {
              if (credentials.externalAccountId === "ext_li_multi") {
                return Effect.succeed([
                  sampleOrganicPost(platform, "li_post_1", 11),
                  sampleOrganicPost(platform, "li_post_2", 22),
                ]);
              }
              if (credentials.externalAccountId === "ext_ig_multi") {
                return Effect.succeed([
                  sampleOrganicPost(platform, "ig_post_1", 33),
                  sampleOrganicPost(platform, "ig_post_2", 44),
                  sampleOrganicPost(platform, "ig_post_3", 55),
                ]);
              }
              return Effect.succeed([]);
            },
          });

          yield* connectSocial({
            externalAccountId: "ext_li_multi",
            handle: "@li-multi",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "linkedin",
            profileId: ProfileId.make("prof_multi"),
            socialAccountId: SocialAccountId.make("sa_li_multi"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectSocial({
            externalAccountId: "ext_ig_multi",
            handle: "@ig-multi",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "instagram",
            profileId: ProfileId.make("prof_multi"),
            socialAccountId: SocialAccountId.make("sa_ig_multi"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          expect(summary.organicPostsSynced).toBe(5);

          const delta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: true,
            limit: 100,
            sinceSeq: 0,
            workspaceId: harness.workspaceId,
          });
          expect(delta.items.length).toBe(5);
          const expectedHighestSeq = delta.nextSeq;
          expect(expectedHighestSeq).toBe(5);

          const jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(jobs.length).toBe(1);

          const job = jobs[0];
          expect(job).toBeDefined();
          if (job === undefined) {
            return;
          }

          const expectedSubject = `${harness.workspaceId}_organicPost`;
          const expectedIdentity = `cursor_${String(expectedHighestSeq)}`;
          expect(job.id).toBe(
            `wh:${harness.workspaceId}:${harness.endpointId}:${expectedSubject}:analytics.synced:${expectedIdentity}`,
          );
          expect(job.targetRef).toBe(harness.endpointId);

          const { envelope } = decodeAnalyticsSyncedJob(job.payloadJson);
          expect(envelope.event_id).toBe(
            `evt_${harness.endpointId}_${expectedSubject}_analytics.synced_${expectedIdentity}`,
          );
          expect(envelope.timestamp).toBe(Math.floor(harness.baseMs / 1000));
          expect(envelope.type).toBe("analytics.synced");
          if (envelope.type === "analytics.synced") {
            expect(envelope.data.workspaceId).toBe(harness.workspaceId);
            expect(envelope.data.kind).toBe("organicPost");
            expect(envelope.data.scope).toBe("organic");
            expect(envelope.data.deltaCursor).toBe(String(expectedHighestSeq));
            expect(envelope.data.syncedAt).toEqual(DateTime.makeUnsafe(harness.baseMs));
            expect(envelope.data.window).toBeUndefined();
            expect(envelope.data.backfillJobId).toBeUndefined();
          }

          // No webhook.queued.* audit row should be written
          const audits = yield* harness.opStore.listAuditEvents(harness.workspaceId, 100);
          expect(audits.filter((audit) => audit.action.startsWith("webhook.queued."))).toEqual([]);
        }),
      ),
  );

  it.effect(
    "emits exactly ONE adCampaign analytics.synced event with merged effective window { since, until } across multiple paid ad accounts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({
            fetchPaidDaily: ({ credentials, network }) => {
              if (credentials.externalAccountId === "act_meta_existing") {
                return Effect.succeed([
                  sampleDailyPaidRow(network, {
                    day: "2026-12-17",
                    externalCampaignId: "meta_cmp_1",
                    spendMinorUnits: 2100,
                  }),
                  sampleDailyPaidRow(network, {
                    day: "2026-12-18",
                    externalCampaignId: "meta_cmp_1",
                    spendMinorUnits: 2400,
                  }),
                ]);
              }
              if (credentials.externalAccountId === "2222222222") {
                return Effect.succeed([
                  sampleDailyPaidRow(network, {
                    day: "2026-12-01",
                    externalCampaignId: "google_cmp_1",
                    spendMinorUnits: 3300,
                  }),
                  sampleDailyPaidRow(network, {
                    day: "2026-12-18",
                    externalCampaignId: "google_cmp_1",
                    spendMinorUnits: 4100,
                  }),
                ]);
              }
              return Effect.succeed([]);
            },
          });

          const metaAdId = AdAccountId.make("ad_meta_existing");
          const googleAdId = AdAccountId.make("ad_google_new");

          // Connect Google first (no prior rows -> 30-day backfill 2026-11-19..2026-12-18)
          // and Meta second (seeded prior row -> 8-day window 2026-12-11..2026-12-18)
          // so the merged window must retain the earlier `since` even when the narrower window arrives last.
          yield* connectAd({
            adAccountId: googleAdId,
            externalAccountId: "2222222222",
            network: "google",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: metaAdId,
            externalAccountId: "act_meta_existing",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // Pre-seed one paid_ad row for Meta so Meta uses the 8-day window (2026-12-11..2026-12-18)
          // while Google has no prior paid_ad rows and uses the 30-day backfill window (2026-11-19..2026-12-18).
          yield* harness.platformStore.recordAnalyticsSnapshots(harness.workspaceId, [
            {
              adAccountId: metaAdId,
              connectionId: null,
              entityKey: `${metaAdId}:meta_cmp_old:2026-12-10`,
              payloadJson: JSON.stringify({ seed: true }),
              platformOrNetwork: "meta",
              profileId: null,
              scope: "paid_ad",
              syncedAt: "2026-12-10T12:00:00.000Z",
            },
          ]);

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );

          const delta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: true,
            limit: 100,
            sinceSeq: 1,
            workspaceId: harness.workspaceId,
          });
          expect(delta.items.length).toBe(4);
          const expectedHighestPaidSeq = delta.nextSeq;
          expect(expectedHighestPaidSeq).toBe(5);

          const jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(jobs.length).toBe(1);

          const job = jobs[0];
          expect(job).toBeDefined();
          if (job === undefined) {
            return;
          }

          const expectedSubject = `${harness.workspaceId}_adCampaign`;
          const expectedIdentity = `cursor_${String(expectedHighestPaidSeq)}`;
          expect(job.id).toBe(
            `wh:${harness.workspaceId}:${harness.endpointId}:${expectedSubject}:analytics.synced:${expectedIdentity}`,
          );

          const { envelope } = decodeAnalyticsSyncedJob(job.payloadJson);
          expect(envelope.event_id).toBe(
            `evt_${harness.endpointId}_${expectedSubject}_analytics.synced_${expectedIdentity}`,
          );
          expect(envelope.timestamp).toBe(Math.floor(harness.baseMs / 1000));
          expect(envelope.type).toBe("analytics.synced");
          if (envelope.type === "analytics.synced") {
            expect(envelope.data.workspaceId).toBe(harness.workspaceId);
            expect(envelope.data.kind).toBe("adCampaign");
            expect(envelope.data.scope).toBe("paid");
            expect(envelope.data.deltaCursor).toBe(String(expectedHighestPaidSeq));
            expect(envelope.data.window).toEqual({
              since: "2026-11-19",
              until: "2026-12-18",
            });
            expect(envelope.data.backfillJobId).toBeUndefined();
          }
        }),
      ),
  );

  it.effect(
    "emits 2 distinct events when both organic and paid write in the same sweep, and keeps subsequent single-kind updates separate",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let organicLikes = 100;
          let paidSpend = 5000;

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              Effect.succeed([sampleOrganicPost(platform, "both_post_1", organicLikes)]),
            fetchPaidDaily: ({ network }) =>
              Effect.succeed([
                sampleDailyPaidRow(network, {
                  day: "2026-12-18",
                  externalCampaignId: "both_cmp_1",
                  spendMinorUnits: paidSpend,
                }),
              ]),
          });

          yield* connectSocial({
            externalAccountId: "ext_li_both",
            handle: "@li-both",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_both"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: AdAccountId.make("ad_meta_both"),
            externalAccountId: "act_meta_both",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // Sweep 1: both organic and paid write -> 2 distinct events
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );

          const allDelta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: true,
            limit: 50,
            sinceSeq: 0,
            workspaceId: harness.workspaceId,
          });
          const organicSeq1 = allDelta.items.find(
            (item) => item.scope === "organic_post",
          )?.deltaSeq;
          const paidSeq1 = allDelta.items.find((item) => item.scope === "paid_ad")?.deltaSeq;
          expect(organicSeq1).toBeDefined();
          expect(paidSeq1).toBeDefined();

          const sweep1Jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(sweep1Jobs.length).toBe(2);

          const sweep1Envelopes = sweep1Jobs.map((job) => ({
            envelope: decodeAnalyticsSyncedJob(job.payloadJson).envelope,
            id: job.id,
          }));
          const organicEvt = sweep1Envelopes.find(
            (delivery) =>
              delivery.envelope.type === "analytics.synced" &&
              delivery.envelope.data.kind === "organicPost",
          );
          const paidEvt = sweep1Envelopes.find(
            (delivery) =>
              delivery.envelope.type === "analytics.synced" &&
              delivery.envelope.data.kind === "adCampaign",
          );
          expect(organicEvt).toBeDefined();
          expect(paidEvt).toBeDefined();

          if (organicEvt?.envelope.type === "analytics.synced") {
            expect(organicEvt.envelope.data.scope).toBe("organic");
            expect(organicEvt.envelope.data.deltaCursor).toBe(String(organicSeq1));
            expect(organicEvt.envelope.data.window).toBeUndefined();
            expect(organicEvt.id).toBe(
              `wh:${harness.workspaceId}:${harness.endpointId}:${harness.workspaceId}_organicPost:analytics.synced:cursor_${String(organicSeq1)}`,
            );
          }
          if (paidEvt?.envelope.type === "analytics.synced") {
            expect(paidEvt.envelope.data.scope).toBe("paid");
            expect(paidEvt.envelope.data.deltaCursor).toBe(String(paidSeq1));
            expect(paidEvt.envelope.data.window).toEqual({
              since: "2026-11-19",
              until: "2026-12-18",
            });
            expect(paidEvt.id).toBe(
              `wh:${harness.workspaceId}:${harness.endpointId}:${harness.workspaceId}_adCampaign:analytics.synced:cursor_${String(paidSeq1)}`,
            );
          }

          // Sweep 2: only organic changes -> only 1 organicPost event
          organicLikes = 150;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const sweep2Jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(sweep2Jobs.length).toBe(1);
          const sweep2Env = decodeAnalyticsSyncedJob(sweep2Jobs[0]?.payloadJson ?? "").envelope;
          expect(sweep2Env.type).toBe("analytics.synced");
          if (sweep2Env.type === "analytics.synced") {
            expect(sweep2Env.data.kind).toBe("organicPost");
            expect(sweep2Env.data.scope).toBe("organic");
            expect(Number(sweep2Env.data.deltaCursor)).toBeGreaterThan(organicSeq1 ?? 0);
          }

          // Sweep 3: only paid changes -> only 1 adCampaign event (now with 8-day window)
          paidSpend = 6200;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const sweep3Jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(sweep3Jobs.length).toBe(1);
          const sweep3Env = decodeAnalyticsSyncedJob(sweep3Jobs[0]?.payloadJson ?? "").envelope;
          expect(sweep3Env.type).toBe("analytics.synced");
          if (sweep3Env.type === "analytics.synced") {
            expect(sweep3Env.data.kind).toBe("adCampaign");
            expect(sweep3Env.data.scope).toBe("paid");
            expect(sweep3Env.data.window).toEqual({
              since: "2026-12-11",
              until: "2026-12-18",
            });
            expect(Number(sweep3Env.data.deltaCursor)).toBeGreaterThan(paidSeq1 ?? 0);
          }
        }),
      ),
  );

  it.effect(
    "isolates typed OperationalStoreError and unexpected defects during analytics.synced emission so the metrics sweep still succeeds",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const logCapture = makeLogCapture();
          let faultMode: "defect_organic_only" | "typed_error" = "typed_error";

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              Effect.succeed([sampleOrganicPost(platform, "err_post_1", 10)]),
            fetchPaidDaily: ({ network }) =>
              Effect.succeed([
                sampleDailyPaidRow(network, {
                  day: "2026-12-18",
                  externalCampaignId: "err_cmp_1",
                  spendMinorUnits: 1200,
                }),
              ]),
            wrapOpStore: (inner) => ({
              ...inner,
              enqueueJob: (job) => {
                if (job.kind === "webhookDelivery") {
                  if (faultMode === "typed_error") {
                    return Effect.fail(
                      new OperationalStoreError({ reason: "simulated_enqueue_failure" }),
                    );
                  }
                  if (faultMode === "defect_organic_only" && job.id.includes("_organicPost:")) {
                    throw new Error("simulated_sync_defect");
                  }
                }
                return inner.enqueueJob(job);
              },
            }),
          });

          yield* connectSocial({
            externalAccountId: "ext_li_err",
            handle: "@li-err",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_li_err"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: AdAccountId.make("ad_meta_err"),
            externalAccountId: "act_meta_err",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          // 1. Typed OperationalStoreError on enqueueJob -> metrics sweep still completes cleanly & logs warnings
          const summary1 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          expect(summary1.organicPostsSynced).toBe(1);
          expect(summary1.adAccountsSpendSynced).toBe(1);

          const snapshotsAfterErr = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: true,
            limit: 50,
            sinceSeq: 0,
            workspaceId: harness.workspaceId,
          });
          expect(snapshotsAfterErr.items.length).toBe(2);

          const typedWarnings = logCapture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "emit_analytics_synced_webhook" &&
              entry.annotations["errorTag"] === "OperationalStoreError",
          );
          expect(typedWarnings.length).toBe(2);

          // 2. Unexpected defect while emitting organic -> sweep still completes AND paid webhook still enqueues
          faultMode = "defect_organic_only";
          yield* harness.platformStore.recordAnalyticsSnapshots(harness.workspaceId, [
            {
              adAccountId: null,
              connectionId: "sa_li_err",
              entityKey: "sa_li_err:err_post_1:2026-12-18",
              payloadJson: JSON.stringify({ triggerChange: true }),
              platformOrNetwork: "linkedin",
              profileId: null,
              scope: "organic_post",
              syncedAt: "2026-12-18T11:00:00.000Z",
            },
            {
              adAccountId: "ad_meta_err",
              connectionId: null,
              entityKey: "ad_meta_err:err_cmp_1:2026-12-18",
              payloadJson: JSON.stringify({ triggerChange: true }),
              platformOrNetwork: "meta",
              profileId: null,
              scope: "paid_ad",
              syncedAt: "2026-12-18T11:00:00.000Z",
            },
          ]);

          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          expect(summary2.organicPostsSynced).toBe(1);
          expect(summary2.adAccountsSpendSynced).toBe(1);

          const defectWarnings = logCapture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "emit_analytics_synced_webhook" &&
              entry.annotations["errorTag"] === "WorkerDefect",
          );
          expect(defectWarnings.length).toBe(1);

          const paidJobsAfterDefect = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 50,
          });
          expect(paidJobsAfterDefect.length).toBe(1);
          const paidEnv = decodeAnalyticsSyncedJob(
            paidJobsAfterDefect[0]?.payloadJson ?? "",
          ).envelope;
          expect(paidEnv.type).toBe("analytics.synced");
          if (paidEnv.type === "analytics.synced") {
            expect(paidEnv.data.kind).toBe("adCampaign");
            expect(paidEnv.data.scope).toBe("paid");
          }
        }),
      ),
  );

  it.effect(
    "preserves the highest deltaSeq regardless of account write order, ignores written=0 with non-null latestSeq, and skips emission cleanly without warnings when OperationalStore is omitted",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const logCapture = makeLogCapture();
          let organicCall = 0;
          let paidCall = 0;

          const harness = yield* makeHarness({
            fetchNativePosts: (platform, credentials) =>
              Effect.succeed([
                sampleOrganicPost(platform, `${credentials.externalAccountId}_post`, 42),
              ]),
            fetchPaidDaily: ({ credentials, network }) =>
              Effect.succeed([
                sampleDailyPaidRow(network, {
                  day: "2026-12-18",
                  externalCampaignId: `${credentials.externalAccountId}_cmp`,
                  spendMinorUnits: 1800,
                }),
              ]),
            wrapPlatformStore: (inner) => ({
              ...inner,
              recordAnalyticsSnapshots: (workspaceId, rows) => {
                const scope = rows[0]?.scope;
                if (scope === "organic_post") {
                  organicCall += 1;
                  if (organicCall === 1) {
                    return Effect.succeed({ latestSeq: 40, written: 1 });
                  }
                  if (organicCall === 2) {
                    return Effect.succeed({ latestSeq: 12, written: 1 });
                  }
                  return Effect.succeed({ latestSeq: 99, written: 0 });
                }
                if (scope === "paid_ad") {
                  paidCall += 1;
                  if (paidCall === 1) {
                    return Effect.succeed({ latestSeq: 30, written: 1 });
                  }
                  if (paidCall === 2) {
                    return Effect.succeed({ latestSeq: 15, written: 1 });
                  }
                  return Effect.succeed({ latestSeq: 88, written: 0 });
                }
                return inner.recordAnalyticsSnapshots(workspaceId, rows);
              },
            }),
          });

          for (const [id, ext, handle] of [
            ["sa_ord_1", "ext_ord_1", "@ord1"],
            ["sa_ord_2", "ext_ord_2", "@ord2"],
            ["sa_ord_3", "ext_ord_3", "@ord3"],
          ] as const) {
            yield* connectSocial({
              externalAccountId: ext,
              handle,
              ownerHeaders: harness.ownerHeaders,
              peal: harness.peal,
              platform: "linkedin",
              socialAccountId: SocialAccountId.make(id),
              vault: harness.vault,
              workspaceId: harness.workspaceId,
            });
          }
          for (const [id, ext] of [
            ["ad_ord_1", "act_ord_1"],
            ["ad_ord_2", "act_ord_2"],
            ["ad_ord_3", "act_ord_3"],
          ] as const) {
            yield* connectAd({
              adAccountId: AdAccountId.make(id),
              externalAccountId: ext,
              network: "meta",
              ownerHeaders: harness.ownerHeaders,
              peal: harness.peal,
              vault: harness.vault,
              workspaceId: harness.workspaceId,
            });
          }
          yield* harness.drain;

          // 1. Highest seq wins even when lower seq arrives later, and written=0 with non-null latestSeq is ignored
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );

          const jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(jobs.length).toBe(2);
          const envelopes = jobs.map((job) => decodeAnalyticsSyncedJob(job.payloadJson).envelope);
          const org = envelopes.find(
            (envelope) =>
              envelope.type === "analytics.synced" && envelope.data.kind === "organicPost",
          );
          const paid = envelopes.find(
            (envelope) =>
              envelope.type === "analytics.synced" && envelope.data.kind === "adCampaign",
          );
          expect(org?.type === "analytics.synced" ? org.data.deltaCursor : null).toBe("40");
          expect(paid?.type === "analytics.synced" ? paid.data.deltaCursor : null).toBe("30");

          // 2. When OperationalStore is omitted from context, sweep completes cleanly with zero warnings or jobs
          organicCall = 0;
          paidCall = 0;
          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.layerWithoutOpStore, logCapture.layer]));
          expect(summary.organicPostsSynced).toBe(3);
          expect(summary.adAccountsSpendSynced).toBe(3);

          const omitWarnings = logCapture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "emit_analytics_synced_webhook",
          );
          expect(omitWarnings).toEqual([]);

          const jobsAfterOmit = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 50,
          });
          expect(jobsAfterOmit).toEqual([]);
        }),
      ),
  );

  it.effect(
    "isolates per-account social and ad adapter defects so sibling accounts still record and emit analytics.synced",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const logCapture = makeLogCapture();
          const harness = yield* makeHarness({
            fetchNativePosts: (platform, credentials) => {
              if (credentials.externalAccountId === "ext_defect_a") {
                return Effect.die(new Error("unexpected social adapter crash"));
              }
              return Effect.yieldNow.pipe(
                Effect.andThen(Effect.yieldNow),
                Effect.as([sampleOrganicPost(platform, "post_healthy_b_1", 42)]),
              );
            },
            fetchPaidDaily: ({ credentials, network }) => {
              if (credentials.externalAccountId === "act_defect_a") {
                return Effect.succeed([]);
              }
              return Effect.yieldNow.pipe(
                Effect.andThen(Effect.yieldNow),
                Effect.as([
                  sampleDailyPaidRow(network, {
                    day: "2026-12-18",
                    externalCampaignId: "cmp_healthy_b_1",
                    spendMinorUnits: 350,
                  }),
                ]),
              );
            },
            fetchPaidMtd: ({ credentials, network }) => {
              if (credentials.externalAccountId === "act_defect_a") {
                return Effect.die(new Error("unexpected ad adapter crash"));
              }
              return Effect.yieldNow.pipe(
                Effect.andThen(Effect.yieldNow),
                Effect.as([
                  {
                    attributionWindow: "1d_view_7d_click",
                    campaignName: "Healthy B Campaign",
                    clicks: 14,
                    conversionAction: "purchase",
                    conversionValueUsdCents: 1200,
                    conversions: 2,
                    currency: "USD",
                    externalCampaignId: "cmp_healthy_b_1",
                    impressions: 240,
                    network,
                    spendUsdCents: 350,
                  },
                ]),
              );
            },
          });

          yield* connectSocial({
            externalAccountId: "ext_defect_a",
            handle: "@defect-a",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "linkedin",
            socialAccountId: SocialAccountId.make("sa_defect_a"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectSocial({
            externalAccountId: "ext_healthy_b",
            handle: "@healthy-b",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            platform: "instagram",
            socialAccountId: SocialAccountId.make("sa_healthy_b"),
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: AdAccountId.make("ad_defect_a"),
            externalAccountId: "act_defect_a",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* connectAd({
            adAccountId: AdAccountId.make("ad_healthy_b"),
            externalAccountId: "act_healthy_b",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));

          expect(summary.organicPostsSynced).toBe(1);
          expect(summary.adAccountsSpendSynced).toBe(1);
          expect(summary.paidCampaignRowsSynced).toBe(1);

          const delta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: true,
            limit: 100,
            sinceSeq: 0,
            workspaceId: harness.workspaceId,
          });
          expect(delta.items.some((item) => item.scope === "organic_post")).toBe(true);
          expect(delta.items.some((item) => item.scope === "paid_ad")).toBe(true);

          const jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          const envelopes = jobs.map((job) => decodeAnalyticsSyncedJob(job.payloadJson).envelope);
          expect(
            envelopes.filter(
              (envelope) =>
                envelope.type === "analytics.synced" && envelope.data.kind === "organicPost",
            ),
          ).toHaveLength(1);
          expect(
            envelopes.filter(
              (envelope) =>
                envelope.type === "analytics.synced" && envelope.data.kind === "adCampaign",
            ),
          ).toHaveLength(1);

          const socialDefectWarn = logCapture.entries.find(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "sync_social_account_metrics" &&
              entry.annotations["entityId"] === "sa_defect_a",
          );
          expect(socialDefectWarn).toBeDefined();

          const adDefectWarn = logCapture.entries.find(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "sync_ad_account_metrics" &&
              entry.annotations["entityId"] === "ad_defect_a",
          );
          expect(adDefectWarn).toBeDefined();
        }),
      ),
  );

  it.effect(
    "skips invalid empty campaign IDs in MTD paid sync while preserving total month spend and running daily sync",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const logCapture = makeLogCapture();
          let dailySyncRan = false;
          const adAccountId = AdAccountId.make("ad_empty_cmp");
          const harness = yield* makeHarness({
            fetchPaidDaily: ({ network }) => {
              dailySyncRan = true;
              return Effect.succeed([
                sampleDailyPaidRow(network, {
                  day: "2026-12-18",
                  externalCampaignId: "good",
                  spendMinorUnits: 700,
                }),
              ]);
            },
            fetchPaidMtd: ({ network }) =>
              Effect.succeed([
                {
                  attributionWindow: "1d_view_7d_click",
                  campaignName: "Empty ID Campaign",
                  clicks: 5,
                  conversionAction: "purchase",
                  conversionValueUsdCents: 0,
                  conversions: 1,
                  currency: "USD",
                  externalCampaignId: "",
                  impressions: 100,
                  network,
                  spendUsdCents: 500,
                },
                {
                  attributionWindow: "1d_view_7d_click",
                  budgetLevel: "adset",
                  campaignName: `Good Campaign ${"x".repeat(300)}`,
                  campaignStatus: "paused",
                  clicks: 12,
                  conversionAction: "purchase",
                  conversionValueUsdCents: 2100,
                  conversions: Number.NaN,
                  currency: "",
                  dailyBudgetCents: 4500,
                  externalCampaignId: "good",
                  impressions: 300,
                  network,
                  spendUsdCents: 700,
                },
              ]),
          });

          yield* connectAd({
            adAccountId,
            externalAccountId: "act_empty_cmp",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, logCapture.layer]));
          yield* harness.drain;

          expect(summary.adAccountsSpendSynced).toBe(1);
          expect(summary.paidCampaignRowsSynced).toBe(1);
          expect(dailySyncRan).toBe(true);

          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[adAccountId]?.currentMonthSpendCents).toBe(1200);

          const analyticsView = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          const recordedPaid = Object.values(analyticsView?.paidCampaigns ?? {});
          expect(recordedPaid).toHaveLength(1);
          expect(recordedPaid[0]?.campaignId).toBe("good");
          expect(recordedPaid[0]).toMatchObject({
            budgetLevel: "adset",
            campaignName: `Good Campaign ${"x".repeat(242)}`,
            campaignStatus: "paused",
            dailyBudgetCents: 4500,
          });
          expect(recordedPaid[0]?.conversions).toBe(0);
          expect(recordedPaid[0]?.currency).toBe("USD");

          const jobs = yield* harness.opStore.claimDueJobs("webhookDelivery", { limit: 50 });
          expect(jobs).toHaveLength(1);
          const firstJob = jobs[0];
          expect(firstJob).toBeDefined();
          if (firstJob === undefined) {
            return;
          }
          const { envelope } = decodeAnalyticsSyncedJob(firstJob.payloadJson);
          expect(envelope.type === "analytics.synced" ? envelope.data.kind : null).toBe(
            "adCampaign",
          );

          const badRowWarn = logCapture.entries.find(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "record_paid_snapshot" &&
              entry.annotations["entityId"] === adAccountId,
          );
          expect(badRowWarn).toBeDefined();
        }),
      ),
  );

  it.effect(
    "counts a non-finite campaign spend as 0 instead of dropping the whole ad account",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const adAccountId = AdAccountId.make("ad_nan_spend");
          let dailySyncRan = false;
          const harness = yield* makeHarness({
            fetchPaidDaily: () => {
              dailySyncRan = true;

              return Effect.succeed([]);
            },
            fetchPaidMtd: ({ network }) =>
              Effect.succeed(
                [Number.NaN, 700, Number.POSITIVE_INFINITY, -50, 12.9].map((spend, index) => ({
                  attributionWindow: "1d_view_7d_click" as const,
                  campaignName: `Campaign ${String(index)}`,
                  clicks: 1,
                  conversionAction: "purchase",
                  conversionValueUsdCents: 0,
                  conversions: 0,
                  currency: "USD",
                  externalCampaignId: `cmp_${String(index)}`,
                  impressions: 10,
                  network,
                  spendUsdCents: spend,
                })),
              ),
          });

          yield* connectAd({
            adAccountId,
            externalAccountId: "act_nan_spend",
            network: "meta",
            ownerHeaders: harness.ownerHeaders,
            peal: harness.peal,
            vault: harness.vault,
            workspaceId: harness.workspaceId,
          });
          yield* harness.drain;

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          yield* harness.drain;

          expect(summary.adAccountsSpendSynced).toBe(1);
          expect(summary.paidCampaignRowsSynced).toBe(5);
          expect(dailySyncRan).toBe(true);

          const adsView = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(adsView?.accounts[adAccountId]?.currentMonthSpendCents).toBe(712);
        }),
      ),
  );
});
