import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  Forbidden,
  PealApi,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { ApiKeyId, ProfileId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type {
  FetchNativePostsOptions,
  NativePostMetricRow,
  SocialCredentials,
  SocialPlatformAdapter,
} from "../src/adapters/social/SocialAdapter.ts";
import { SocialAdapterError, SocialAdapterRegistry } from "../src/adapters/social/SocialAdapter.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import {
  ANALYTICS_RETENTION_DAYS,
  PlatformStore,
  PlatformStoreError,
  PlatformStoreMemory,
  SHORT_ANALYTICS_RETENTION_DAYS,
} from "../src/db/PlatformStore.ts";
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
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";

const PostsResponseSchema = Schema.Struct({
  backfillPending: Schema.Literal(false),
  data: Schema.Array(
    Schema.Struct({
      avgWatchTimeMs: Schema.NullOr(Schema.Int),
      clicks: Schema.NullOr(Schema.Int),
      comments: Schema.NullOr(Schema.Int),
      completionRate: Schema.NullOr(Schema.Finite),
      connectionId: Schema.String,
      deltaSeq: Schema.Int,
      granularity: Schema.Literals(["day", "lifetime"]),
      impressions: Schema.NullOr(Schema.Int),
      isFinalized: Schema.Boolean,
      likes: Schema.NullOr(Schema.Int),
      organizationId: Schema.String,
      platform: Schema.String,
      platformPostId: Schema.String,
      postId: Schema.NullOr(Schema.String),
      profileId: Schema.NullOr(Schema.String),
      quotes: Schema.NullOr(Schema.Int),
      reach: Schema.NullOr(Schema.Int),
      saves: Schema.NullOr(Schema.Int),
      scope: Schema.Literal("organic"),
      shares: Schema.NullOr(Schema.Int),
      snapshotDate: Schema.String,
      syncedAt: Schema.String,
      views: Schema.NullOr(Schema.Int),
      watchTimeMs: Schema.NullOr(Schema.Int),
    }),
  ),
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
});

const DeltaResponseSchema = Schema.Struct({
  data: Schema.Struct({
    cursor: Schema.String,
    hasMore: Schema.Boolean,
    nextCursor: Schema.String,
    organicPosts: Schema.Array(
      Schema.Struct({
        connectionId: Schema.String,
        deltaSeq: Schema.Int,
        impressions: Schema.NullOr(Schema.Int),
        likes: Schema.NullOr(Schema.Int),
        platform: Schema.String,
        platformPostId: Schema.String,
        profileId: Schema.NullOr(Schema.String),
        snapshotDate: Schema.String,
        views: Schema.NullOr(Schema.Int),
      }),
    ),
    paidAdsIncluded: Schema.Boolean,
  }),
});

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

type FetchHandler = (
  platform: SocialPlatform,
  credentials: SocialCredentials,
  options?: FetchNativePostsOptions,
) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;

const makeStubSocialRegistry = (fetchHandler: FetchHandler): Layer.Layer<SocialAdapterRegistry> => {
  const platforms: readonly SocialPlatform[] = [
    "bluesky",
    "facebook",
    "instagram",
    "linkedin",
    "threads",
    "tiktok",
    "x",
    "youtube",
  ];
  const adapters = new Map<SocialPlatform, SocialPlatformAdapter>();
  for (const platform of platforms) {
    adapters.set(platform, {
      fetchNativePosts: (credentials, _limit, options) =>
        fetchHandler(platform, credentials, options),
      platform,
      publish: () =>
        Effect.fail(
          new SocialAdapterError({
            kind: "content_rejected",
            platform,
            reason: "unused",
          }),
        ),
      verifyLive: () =>
        Effect.fail(
          new SocialAdapterError({
            kind: "verification_unconfirmed",
            platform,
            reason: "unused",
          }),
        ),
    });
  }

  return Layer.succeed(SocialAdapterRegistry, {
    all: [...adapters.values()],
    get: (platform) =>
      adapters.get(platform) ?? {
        fetchNativePosts: () => Effect.succeed([]),
        platform,
        publish: () =>
          Effect.fail(new SocialAdapterError({ kind: "content_rejected", platform, reason: "" })),
        verifyLive: () =>
          Effect.fail(
            new SocialAdapterError({ kind: "verification_unconfirmed", platform, reason: "" }),
          ),
      },
  });
};

const StubAdRegistry: Layer.Layer<AdAdapterRegistry> = Layer.succeed(AdAdapterRegistry, {
  get: (network) => ({
    applyAndVerify: () =>
      Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
    fetchCampaignSnapshots: () => Effect.succeed([]),
    network,
    rollbackChange: () =>
      Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
  }),
});

const makeHarness = (options: {
  readonly fetchNativePosts: FetchHandler;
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

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      OperationalStoreMemory,
      platformLayer,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      makeStubSocialRegistry(options.fetchNativePosts),
      StubAdRegistry,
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

    const workspaceId = WorkspaceId.make("ws_org_snap");
    const ownerId = UserId.make("usr_org_owner");

    const { auth, opStore, peal, platformStore, vault } = yield* Effect.gen(function* () {
      const auth = yield* AuthService;
      const opStore = yield* OperationalStore;
      const platformStore = yield* PlatformStore;
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;

      return { auth, opStore, peal, platformStore, vault };
    }).pipe(Effect.provide(sharedLayer));

    yield* opStore.upsertMembership({
      email: "owner@snap.example",
      mfaEnabled: true,
      name: "Snap Owner",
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
      apiKeyId: ApiKeyId.make("key_snap_read"),
      revoked: false,
      role: "owner",
      scopes: ["workspace:read", "ads:read"],
      secret: "peal_sk_snap_read",
      userId: ownerId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Organic Snapshots Workspace",
        ownerId,
        slug: "organic-snapshots",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    return {
      auth,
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

const DAY_MS = 24 * 60 * 60 * 1000;

describe("PR C — Organic post snapshots persistence, delta cursor semantics, X cleanup & retention", () => {
  it.effect(
    "syncs an Instagram fixture through /v1/analytics/posts and /v1/analytics/delta preserving null impressions and profileId",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_fixture");
          const profileId = ProfileId.make("prf_brand_alpha");

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) => {
              if (platform !== "instagram") {
                return Effect.succeed([]);
              }
              return Effect.succeed([
                {
                  clicks: null,
                  comments: 14,
                  completionRate: 0.72,
                  externalPostId: "ig_post_1",
                  impressions: null,
                  likes: 210.9,
                  permalink: "https://www.instagram.com/p/ig_post_1/",
                  platform: "instagram",
                  publishedAtIso: "2026-12-18T08:00:00.000Z",
                  reach: 1420,
                  saves: 37,
                  shares: 19,
                  source: "native",
                  views: 1850,
                  watchTimeMs: 4200,
                },
                {
                  avgWatchTimeMs: Number.NaN,
                  clicks: null,
                  comments: null,
                  completionRate: Number.POSITIVE_INFINITY,
                  externalPostId: "ig_post_old",
                  impressions: null,
                  likes: null,
                  permalink: "https://www.instagram.com/p/ig_post_old/",
                  platform: "instagram",
                  publishedAtIso: "2026-10-01T08:00:00.000Z",
                  reach: 500,
                  saves: null,
                  shares: null,
                  source: "native",
                  views: null,
                  watchTimeMs: null,
                },
              ]);
            },
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Brand Alpha IG",
              externalAccountId: "ig_ext_1",
              handle: "@brand_alpha",
              loginKind: null,
              platform: "instagram",
              profileId,
              socialAccountId: igAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_1",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;

          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccountId,
            credentials: {
              accessToken: Redacted.make("ig_synthetic_tok"),
              externalAccountId: "ig_ext_1",
              handle: "@brand_alpha",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          expect(summary.organicPostsSynced).toBe(2);

          // Read /v1/analytics/posts filtered by profileId
          const postsRes = yield* Effect.promise(() =>
            harness.handler(
              new Request(
                `http://peal.test/v1/analytics/posts?profileId=${encodeURIComponent(profileId)}`,
                { headers: { authorization: "Bearer peal_sk_snap_read" } },
              ),
            ),
          );
          expect(postsRes.status).toBe(200);
          const postsJson = yield* Effect.promise(() => postsRes.json());
          const postsBody = Schema.decodeUnknownSync(PostsResponseSchema)(postsJson);
          expect(postsBody.data).toHaveLength(2);

          const fresh = postsBody.data.find((p) => p.platformPostId === "ig_post_1");
          const old = postsBody.data.find((p) => p.platformPostId === "ig_post_old");
          expect(fresh?.views).toBe(1850);
          expect(fresh?.impressions).toBeNull();
          expect(fresh?.clicks).toBeNull();
          expect(fresh?.likes).toBe(210);
          expect(fresh?.reach).toBe(1420);
          expect(fresh?.saves).toBe(37);
          expect(fresh?.shares).toBe(19);
          expect(fresh?.quotes).toBeNull();
          expect(fresh?.postId).toBeNull();
          expect(fresh?.profileId).toBe(profileId);
          expect(fresh?.granularity).toBe("lifetime");
          expect(fresh?.snapshotDate).toBe("2026-12-18");
          expect(fresh?.isFinalized).toBe(false);
          expect(fresh?.completionRate).toBe(0.72);
          expect(fresh?.watchTimeMs).toBe(4200);
          expect(fresh?.avgWatchTimeMs).toBeNull();
          expect(old?.isFinalized).toBe(true);
          expect(old?.completionRate).toBeNull();
          expect(old?.views).toBeNull();
          expect(old?.likes).toBeNull();
          expect(old?.comments).toBeNull();
          expect(old?.saves).toBeNull();
          expect(old?.shares).toBeNull();

          yield* harness.drain;
          const domainAnalytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          const domainOld = domainAnalytics?.organicPosts[`${igAccountId}:ig_post_old`];
          expect(domainOld?.views).toBe(0);
          expect(domainOld?.impressions).toBe(0);
          expect(domainOld?.comments).toBe(0);
          expect(domainOld?.likes).toBe(0);
          expect(domainOld?.saves).toBe(0);
          expect(domainOld?.shares).toBe(0);

          // Read /v1/analytics/delta
          const deltaRes = yield* Effect.promise(() =>
            harness.handler(
              new Request(
                `http://peal.test/v1/analytics/delta?since=0&profileId=${encodeURIComponent(profileId)}`,
                { headers: { authorization: "Bearer peal_sk_snap_read" } },
              ),
            ),
          );
          expect(deltaRes.status).toBe(200);
          const deltaJson = yield* Effect.promise(() => deltaRes.json());
          const deltaBody = Schema.decodeUnknownSync(DeltaResponseSchema)(deltaJson);
          expect(deltaBody.data.organicPosts).toHaveLength(2);
          expect(deltaBody.data.organicPosts[0]?.views).toBe(1850);
          expect(deltaBody.data.organicPosts[0]?.impressions).toBeNull();
        }),
      ),
  );

  it.effect(
    "does not advance deltaSeq for unchanged same-day metrics, advances deltaSeq on change in place, and adds a second row on the next UTC day",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_delta");
          let likes = 100;
          let views = 500;

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              platform === "instagram"
                ? Effect.succeed([
                    {
                      clicks: null,
                      comments: 5,
                      externalPostId: "ig_post_same",
                      impressions: null,
                      likes,
                      permalink: "https://www.instagram.com/p/ig_post_same/",
                      platform: "instagram",
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: 400,
                      saves: 10,
                      shares: 3,
                      source: "native",
                      views,
                    },
                  ])
                : Effect.succeed([]),
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Delta IG",
              externalAccountId: "ig_ext_delta",
              handle: "@delta_ig",
              loginKind: null,
              platform: "instagram",
              socialAccountId: igAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_delta",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;

          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccountId,
            credentials: {
              accessToken: Redacted.make("ig_tok"),
              externalAccountId: "ig_ext_delta",
              handle: "@delta_ig",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });

          // 1. First sync on 2026-12-18
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const firstDelta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: false,
            limit: 50,
            sinceSeq: 0,
            workspaceId: harness.workspaceId,
          });
          expect(firstDelta.items).toHaveLength(1);
          const firstSeq = firstDelta.nextSeq;

          // 2. Advance 30 minutes same UTC day, identical metrics -> deltaSeq MUST NOT advance
          yield* TestClock.adjust(Duration.minutes(30));
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const unchangedDelta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: false,
            limit: 50,
            sinceSeq: firstSeq,
            workspaceId: harness.workspaceId,
          });
          expect(unchangedDelta.items).toHaveLength(0);
          expect(unchangedDelta.nextSeq).toBe(firstSeq);

          // 3. Advance 30 minutes same UTC day, changed metrics -> SAME row updated with higher deltaSeq
          yield* TestClock.adjust(Duration.minutes(30));
          likes = 125;
          views = 640;
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const changedDelta = yield* harness.platformStore.readAnalyticsDelta({
            includePaidAds: false,
            limit: 50,
            sinceSeq: firstSeq,
            workspaceId: harness.workspaceId,
          });
          expect(changedDelta.items).toHaveLength(1);
          expect(changedDelta.nextSeq).toBeGreaterThan(firstSeq);

          const listSameDay = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(listSameDay.items).toHaveLength(1);
          expect(listSameDay.items[0]?.deltaSeq).toBe(changedDelta.nextSeq);

          // 4. Advance to next UTC day (2026-12-19) -> creates a SECOND row
          yield* TestClock.adjust(Duration.hours(24));
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const listNextDay = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(listNextDay.items).toHaveLength(2);
          expect(listNextDay.items.map((r) => r.entityKey)).toEqual([
            `${igAccountId}:ig_post_same:2026-12-18`,
            `${igAccountId}:ig_post_same:2026-12-19`,
          ]);
        }),
      ),
  );

  it.effect(
    "isolates snapshot store failures and defects so domain metrics record, sibling accounts sync, and one warning logs per failing account",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_fail");
          const liAccountId = SocialAccountId.make("soc_li_ok");
          const capture = makeLogCapture();
          let mode: "fail" | "throw" = "fail";

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) => {
              if (platform === "instagram") {
                return Effect.succeed([
                  {
                    clicks: null,
                    comments: 3,
                    externalPostId: "ig_post_err",
                    impressions: null,
                    likes: 50,
                    permalink: "https://www.instagram.com/p/ig_post_err/",
                    platform: "instagram",
                    publishedAtIso: "2026-12-18T08:00:00.000Z",
                    reach: 200,
                    saves: 4,
                    shares: 1,
                    source: "native",
                    views: 300,
                  },
                ]);
              }
              if (platform === "linkedin") {
                return Effect.succeed([
                  {
                    clicks: 12,
                    comments: 2,
                    externalPostId: "li_post_ok",
                    impressions: 900,
                    likes: 40,
                    permalink: "https://www.linkedin.com/feed/update/li_post_ok",
                    platform: "linkedin",
                    publishedAtIso: "2026-12-18T09:00:00.000Z",
                    reach: 600,
                    saves: null,
                    shares: 5,
                    source: "native",
                    views: null,
                  },
                ]);
              }
              return Effect.succeed([]);
            },
            wrapPlatformStore: (inner) => ({
              ...inner,
              recordAnalyticsSnapshots: (wsId, rows) => {
                if (rows.some((r) => r.connectionId === igAccountId)) {
                  if (mode === "throw") {
                    throw new Error("unexpected synchronous snapshot store defect");
                  }
                  return Effect.fail(new PlatformStoreError({ reason: "pg connection dropped" }));
                }
                return inner.recordAnalyticsSnapshots(wsId, rows);
              },
            }),
          });

          for (const [id, platform, extId, handle] of [
            [igAccountId, "instagram" as const, "ig_ext_f", "@ig_fail"],
            [liAccountId, "linkedin" as const, "li_ext_ok", "@li_ok"],
          ] as const) {
            yield* harness.peal.ConnectSocialAccount(
              new ConnectSocialAccount({
                displayName: handle,
                externalAccountId: extId,
                handle,
                loginKind: null,
                platform,
                socialAccountId: id,
                tokenExpiresAt: null,
                vaultRef: `vault/${id}`,
                workspaceId: harness.workspaceId,
              }),
              { headers: harness.ownerHeaders },
            );
            yield* harness.vault.storeSocialCredential({
              accountRefId: id,
              credentials: {
                accessToken: Redacted.make(`tok_${id}`),
                externalAccountId: extId,
                handle,
              },
              expiresAtMs: null,
              platform,
              refreshToken: null,
              scopes: "read",
              workspaceId: harness.workspaceId,
              xAnalyticsOptIn: false,
            });
          }
          yield* harness.drain;

          // Case A: typed PlatformStoreError failure
          const summaryFail = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, capture.layer]));
          yield* harness.drain;

          expect(summaryFail.organicPostsSynced).toBe(2);
          const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(analytics?.organicPosts[`${igAccountId}:ig_post_err`]?.views).toBe(300);
          expect(analytics?.organicPosts[`${liAccountId}:li_post_ok`]?.impressions).toBe(900);

          const snapsAfterFail = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsAfterFail.items).toHaveLength(1);
          expect(snapsAfterFail.items[0]?.connectionId).toBe(liAccountId);

          const warningsFail = capture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "record_analytics_snapshots",
          );
          expect(warningsFail).toHaveLength(1);

          // Case B: synchronous defect throw
          capture.entries.length = 0;
          mode = "throw";
          const summaryThrow = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, capture.layer]));
          expect(summaryThrow.organicPostsSynced).toBe(2);

          const warningsThrow = capture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "record_analytics_snapshots",
          );
          expect(warningsThrow).toHaveLength(1);
        }),
      ),
  );

  it.effect(
    "enforces X opt-out, removes X posts absent from the latest sync, deletes all on empty result, and deletes nothing on failed fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const xAccountId = SocialAccountId.make("soc_x_cleanup");
          let xFetchResult:
            | { readonly kind: "ok"; readonly ids: readonly string[] }
            | { readonly kind: "fail" } = { ids: ["x_1", "x_2"], kind: "ok" };

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) => {
              if (platform !== "x") {
                return Effect.succeed([]);
              }
              if (xFetchResult.kind === "fail") {
                return Effect.fail(
                  new SocialAdapterError({
                    kind: "rate_limited",
                    platform: "x",
                    reason: "429 X rate limit",
                  }),
                );
              }
              return Effect.succeed(
                xFetchResult.ids.map((id) => ({
                  clicks: null,
                  comments: 2,
                  externalPostId: id,
                  impressions: 500,
                  likes: 20,
                  permalink: `https://x.com/peal/status/${id}`,
                  platform: "x" as const,
                  publishedAtIso: "2026-12-18T10:00:00.000Z",
                  reach: null,
                  saves: 3,
                  shares: 4,
                  source: "native" as const,
                  views: null,
                })),
              );
            },
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "X Cleanup",
              externalAccountId: "x_ext_c",
              handle: "@x_cleanup",
              loginKind: null,
              platform: "x",
              socialAccountId: xAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/x_c",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: xAccountId,
            credentials: {
              accessToken: Redacted.make("x_tok"),
              externalAccountId: "x_ext_c",
              handle: "@x_cleanup",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.read",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.drain;

          // 1. Opted out -> writes nothing
          const optOutSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          expect(optOutSummary.xAccountsSkippedOptOut).toBe(1);
          const snapsOptOut = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsOptOut.items).toHaveLength(0);

          // 2. Opt in -> writes x_1 and x_2
          yield* harness.peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({
              enabled: true,
              socialAccountId: xAccountId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const snapsBoth = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsBoth.items.map((r) => r.entityKey).toSorted()).toEqual([
            `${xAccountId}:x_1:2026-12-18`,
            `${xAccountId}:x_2:2026-12-18`,
          ]);

          // 3. x_2 missing from next result -> x_2 deleted, x_1 kept
          xFetchResult = { ids: ["x_1"], kind: "ok" };
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const snapsOne = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsOne.items.map((r) => r.entityKey)).toEqual([`${xAccountId}:x_1:2026-12-18`]);

          // 4. Failed fetch -> deletes NOTHING (x_1 survives)
          xFetchResult = { kind: "fail" };
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const snapsAfterFail = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsAfterFail.items.map((r) => r.entityKey)).toEqual([
            `${xAccountId}:x_1:2026-12-18`,
          ]);

          // 5. Empty successful result -> deletes ALL X snapshots for that connection
          xFetchResult = { ids: [], kind: "ok" };
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const snapsAfterEmpty = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsAfterEmpty.items).toHaveLength(0);
        }),
      ),
  );

  it.effect(
    "prunes snapshots at 29d/90d boundaries, on disconnect, and on X opt-out while keeping active rows and other workspaces untouched",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({
            fetchNativePosts: () => Effect.succeed([]),
          });
          const ws = harness.workspaceId;
          const otherWs = WorkspaceId.make("ws_other_retention");
          const nowMs = harness.baseMs;

          const storeToken = (input: {
            readonly accountKind?: "social" | "ad";
            readonly accountRefId: string;
            readonly platform: string;
            readonly workspaceId: string;
            readonly xAnalyticsOptIn?: boolean;
          }) =>
            harness.opStore.saveEncryptedToken({
              accessTokenCiphertext: "enc_tok",
              accountKind: input.accountKind ?? "social",
              accountRefId: input.accountRefId,
              expiresAtMs: null,
              externalAccountId: `ext_${input.accountRefId}`,
              handle: `@${input.accountRefId}`,
              loginCustomerId: null,
              platform: input.platform,
              refreshTokenCiphertext: null,
              scopes: "read",
              serviceUrl: null,
              workspaceId: input.workspaceId,
              xAnalyticsOptIn: input.xAnalyticsOptIn ?? false,
            });

          // Seed active tokens
          yield* storeToken({ accountRefId: "conn_yt", platform: "youtube", workspaceId: ws });
          yield* storeToken({
            accountRefId: "conn_x_in",
            platform: "x",
            workspaceId: ws,
            xAnalyticsOptIn: true,
          });
          yield* storeToken({
            accountRefId: "conn_x_out",
            platform: "x",
            workspaceId: ws,
            xAnalyticsOptIn: false,
          });
          yield* storeToken({
            accountKind: "ad",
            accountRefId: "ad_x_paid",
            platform: "x",
            workspaceId: ws,
            xAnalyticsOptIn: false,
          });
          yield* storeToken({ accountRefId: "conn_ig", platform: "instagram", workspaceId: ws });
          yield* storeToken({
            accountRefId: "conn_other_ig",
            platform: "instagram",
            workspaceId: otherWs,
          });

          const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
          const shortLimitMs = nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS;
          const defaultLimitMs = nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS;

          yield* harness.platformStore.recordAnalyticsSnapshots(ws, [
            // YouTube 29d boundary: 1s inside (keep) vs 1s past (prune)
            {
              connectionId: "conn_yt",
              entityKey: "yt_keep",
              payloadJson: '{"v":1}',
              platformOrNetwork: "youtube",
              scope: "organic_post",
              syncedAt: iso(shortLimitMs + 1000),
            },
            {
              connectionId: "conn_yt",
              entityKey: "yt_prune",
              payloadJson: '{"v":1}',
              platformOrNetwork: "youtube",
              scope: "organic_post",
              syncedAt: iso(shortLimitMs - 1000),
            },
            // X 29d boundary (opted-in): 1s inside (keep) vs 1s past (prune)
            {
              connectionId: "conn_x_in",
              entityKey: "x_keep",
              payloadJson: '{"v":1}',
              platformOrNetwork: "x",
              scope: "organic_post",
              syncedAt: iso(shortLimitMs + 1000),
            },
            {
              connectionId: "conn_x_in",
              entityKey: "x_prune_age",
              payloadJson: '{"v":1}',
              platformOrNetwork: "x",
              scope: "organic_post",
              syncedAt: iso(shortLimitMs - 1000),
            },
            // X opted-out organic row -> pruned even if fresh
            {
              connectionId: "conn_x_out",
              entityKey: "x_prune_optout",
              payloadJson: '{"v":1}',
              platformOrNetwork: "x",
              scope: "organic_post",
              syncedAt: iso(nowMs - 1000),
            },
            // X paid_ad row with xAnalyticsOptIn=false -> NOT pruned by opt-out rule
            {
              adAccountId: "ad_x_paid",
              entityKey: "x_paid_keep",
              payloadJson: '{"v":1}',
              platformOrNetwork: "x",
              scope: "paid_ad",
              syncedAt: iso(shortLimitMs + 1000),
            },
            // Instagram 90d boundary: 1s inside (keep) vs 1s past (prune)
            {
              connectionId: "conn_ig",
              entityKey: "ig_keep",
              payloadJson: '{"v":1}',
              platformOrNetwork: "instagram",
              scope: "organic_post",
              syncedAt: iso(defaultLimitMs + 1000),
            },
            {
              connectionId: "conn_ig",
              entityKey: "ig_prune_age",
              payloadJson: '{"v":1}',
              platformOrNetwork: "instagram",
              scope: "organic_post",
              syncedAt: iso(defaultLimitMs - 1000),
            },
            // Disconnected account (no token row) -> pruned even if fresh
            {
              connectionId: "conn_disconnected",
              entityKey: "ig_prune_disconnected",
              payloadJson: '{"v":1}',
              platformOrNetwork: "instagram",
              scope: "organic_post",
              syncedAt: iso(nowMs - 1000),
            },
          ]);

          // Another workspace's active snapshot must remain untouched
          yield* harness.platformStore.recordAnalyticsSnapshots(otherWs, [
            {
              connectionId: "conn_other_ig",
              entityKey: "other_ws_keep",
              payloadJson: '{"v":1}',
              platformOrNetwork: "instagram",
              scope: "organic_post",
              syncedAt: iso(nowMs - 1000),
            },
          ]);

          const retentionSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          expect(retentionSummary.analyticsSnapshotsPruned).toBe(5);

          const remainingOrganic = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: ws,
          });
          expect(remainingOrganic.items.map((r) => r.entityKey).toSorted()).toEqual([
            "ig_keep",
            "x_keep",
            "yt_keep",
          ]);

          const remainingPaid = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "paid_ad",
            workspaceId: ws,
          });
          expect(remainingPaid.items.map((r) => r.entityKey)).toEqual(["x_paid_keep"]);

          const remainingOtherWs = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: otherWs,
          });
          expect(remainingOtherWs.items.map((r) => r.entityKey)).toEqual(["other_ws_keep"]);
        }),
      ),
  );

  it.effect(
    "skips an individual invalid snapshot row with a warning while persisting valid sibling rows",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_badrow");
          const capture = makeLogCapture();

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              platform === "instagram"
                ? Effect.succeed([
                    {
                      clicks: null,
                      comments: 1,
                      externalPostId: "",
                      impressions: null,
                      likes: 5,
                      permalink: "https://www.instagram.com/p/invalid/",
                      platform: "instagram",
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: 10,
                      saves: 1,
                      shares: 0,
                      source: "native",
                      views: 20,
                    },
                    {
                      clicks: null,
                      comments: 2,
                      externalPostId: "ig_valid_sibling",
                      impressions: null,
                      likes: 15,
                      permalink: "https://www.instagram.com/p/ig_valid_sibling/",
                      platform: "instagram",
                      publishedAtIso: "2026-12-18T09:00:00.000Z",
                      reach: 100,
                      saves: 4,
                      shares: 2,
                      source: "native",
                      views: 250,
                    },
                  ])
                : Effect.succeed([]),
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "IG Bad Row",
              externalAccountId: "ig_ext_br",
              handle: "@ig_badrow",
              loginKind: null,
              platform: "instagram",
              socialAccountId: igAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_br",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccountId,
            credentials: {
              accessToken: Redacted.make("ig_tok_br"),
              externalAccountId: "ig_ext_br",
              handle: "@ig_badrow",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide([harness.sharedLayer, capture.layer]),
          );

          const snaps = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: igAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snaps.items).toHaveLength(1);
          expect(snaps.items[0]?.entityKey).toBe(`${igAccountId}:ig_valid_sibling:2026-12-18`);

          const encodeWarnings = capture.entries.filter(
            (entry) =>
              entry.level === "Warn" &&
              entry.annotations["operation"] === "record_analytics_snapshots",
          );
          expect(encodeWarnings).toHaveLength(1);
        }),
      ),
  );

  it.effect(
    "does not delete non-X snapshots on empty fetch and drops snapshots when disconnected or X opted-out mid-fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_keep");
          const xAccountId = SocialAccountId.make("soc_x_midfetch");
          let igPosts: readonly NativePostMetricRow[] = [
            {
              clicks: null,
              comments: 2,
              externalPostId: "ig_keep_1",
              impressions: null,
              likes: 10,
              permalink: "https://www.instagram.com/p/ig_keep_1/",
              platform: "instagram",
              publishedAtIso: "2026-12-18T08:00:00.000Z",
              reach: 100,
              saves: 1,
              shares: 1,
              source: "native",
              views: 200,
            },
          ];
          let onIgFetch: (() => Effect.Effect<void>) | null = null;
          let onXFetch: (() => Effect.Effect<void>) | null = null;

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) => {
              if (platform === "instagram") {
                return Effect.gen(function* () {
                  if (onIgFetch !== null) {
                    yield* onIgFetch();
                  }

                  return igPosts;
                });
              }
              if (platform === "x") {
                return Effect.gen(function* () {
                  if (onXFetch !== null) {
                    yield* onXFetch();
                  }

                  return [
                    {
                      clicks: null,
                      comments: 1,
                      externalPostId: "x_mid_1",
                      impressions: 300,
                      likes: 9,
                      permalink: "https://x.com/peal/status/x_mid_1",
                      platform: "x" as const,
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: null,
                      saves: 1,
                      shares: 1,
                      source: "native" as const,
                      views: null,
                    },
                  ];
                });
              }

              return Effect.succeed([]);
            },
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "IG Keep",
              externalAccountId: "ig_ext_keep",
              handle: "@ig_keep",
              loginKind: null,
              platform: "instagram",
              socialAccountId: igAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_keep",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccountId,
            credentials: {
              accessToken: Redacted.make("ig_tok_keep"),
              externalAccountId: "ig_ext_keep",
              handle: "@ig_keep",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "X Midfetch",
              externalAccountId: "x_ext_mid",
              handle: "@x_mid",
              loginKind: null,
              platform: "x",
              socialAccountId: xAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/x_mid",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({
              enabled: true,
              socialAccountId: xAccountId,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: xAccountId,
            credentials: {
              accessToken: Redacted.make("x_tok_mid"),
              externalAccountId: "x_ext_mid",
              handle: "@x_mid",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.read",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: true,
          });
          yield* harness.drain;

          // Opt X out mid-fetch -> X writes zero snapshots
          onXFetch = () =>
            harness.peal
              .SetXAnalyticsOptIn(
                new SetXAnalyticsOptIn({
                  enabled: false,
                  socialAccountId: xAccountId,
                  workspaceId: harness.workspaceId,
                }),
                { headers: harness.ownerHeaders },
              )
              .pipe(Effect.andThen(harness.drain), Effect.ignore);

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const xSnapsAfterMidOptOut = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: xAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(xSnapsAfterMidOptOut.items).toHaveLength(0);

          // Non-X empty fetch MUST NOT delete prior Instagram snapshot
          igPosts = [];
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const igSnapsAfterEmpty = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: igAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(igSnapsAfterEmpty.items.map((r) => r.entityKey)).toEqual([
            `${igAccountId}:ig_keep_1:2026-12-18`,
          ]);

          // Vault credential deleted mid-fetch -> writes nothing for new post
          igPosts = [
            {
              clicks: null,
              comments: 1,
              externalPostId: "ig_after_disconnect",
              impressions: null,
              likes: 5,
              permalink: "https://www.instagram.com/p/ig_after_disconnect/",
              platform: "instagram",
              publishedAtIso: "2026-12-18T11:00:00.000Z",
              reach: 50,
              saves: 0,
              shares: 0,
              source: "native",
              views: 60,
            },
          ];
          onIgFetch = () =>
            harness.vault.deleteCredential(harness.workspaceId, igAccountId).pipe(Effect.ignore);

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          const igSnapsAfterVaultDelete = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: igAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(igSnapsAfterVaultDelete.items.map((r) => r.entityKey)).toEqual([
            `${igAccountId}:ig_keep_1:2026-12-18`,
          ]);
        }),
      ),
  );

  it.effect(
    "still writes analytics snapshots when RecordOrganicPostMetrics domain command fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccountId = SocialAccountId.make("soc_ig_domfail");
          const capture = makeLogCapture();

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              platform === "instagram"
                ? Effect.succeed([
                    {
                      clicks: null,
                      comments: 3,
                      externalPostId: "ig_domfail_1",
                      impressions: null,
                      likes: 12,
                      permalink: "https://www.instagram.com/p/ig_domfail_1/",
                      platform: "instagram",
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: 90,
                      saves: 2,
                      shares: 1,
                      source: "native",
                      views: 150,
                    },
                  ])
                : Effect.succeed([]),
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "IG Domain Fail",
              externalAccountId: "ig_ext_df",
              handle: "@ig_domfail",
              loginKind: null,
              platform: "instagram",
              socialAccountId: igAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_df",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccountId,
            credentials: {
              accessToken: Redacted.make("ig_tok_df"),
              externalAccountId: "ig_ext_df",
              handle: "@ig_domfail",
            },
            expiresAtMs: null,
            platform: "instagram",
            refreshToken: null,
            scopes: "instagram_basic",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.drain;

          const failingPealLayer = Layer.succeed(PealApi.Client, {
            ...harness.peal,
            RecordOrganicPostMetrics: () =>
              Effect.fail(new Forbidden({ reason: "Simulated domain metric rejection" })),
          });

          const summary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, failingPealLayer, capture.layer]));
          expect(summary.organicPostsSynced).toBe(0);

          const snaps = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: igAccountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snaps.items.map((r) => r.entityKey)).toEqual([
            `${igAccountId}:ig_domfail_1:2026-12-18`,
          ]);
        }),
      ),
  );
});
