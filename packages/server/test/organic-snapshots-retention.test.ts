import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  Forbidden,
  PealApi,
  PostMetricKey,
  PostMetricSnapshot,
  RecordOrganicPostMetrics,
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
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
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
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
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
import {
  cleanupStaleXDomainMetrics,
  forgetAndPurgeOrganicPostMetric,
  pruneAgedActiveOrganicPostEvents,
  pruneDomainOrganicMetricsOnce,
} from "../src/workers/DomainAnalyticsRetention.ts";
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
      permalink: Schema.optional(Schema.NullOr(Schema.String)),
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
        permalink: Schema.optional(Schema.NullOr(Schema.String)),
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
    readCampaignBudget: () =>
      Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 5000 }),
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

          const fresh = postsBody.data.find((post) => post.platformPostId === "ig_post_1");
          const old = postsBody.data.find((post) => post.platformPostId === "ig_post_old");
          expect(fresh?.views).toBe(1850);
          expect(fresh?.impressions).toBeNull();
          expect(fresh?.clicks).toBeNull();
          expect(fresh?.likes).toBe(210);
          expect(fresh?.reach).toBe(1420);
          expect(fresh?.saves).toBe(37);
          expect(fresh?.shares).toBe(19);
          expect(fresh?.quotes).toBeNull();
          expect(fresh?.postId).toBeNull();
          expect(fresh?.permalink).toBe("https://www.instagram.com/p/ig_post_1/");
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
          expect(domainOld?.views).toBeNull();
          expect(domainOld?.impressions).toBeNull();
          expect(domainOld?.comments).toBeNull();
          expect(domainOld?.likes).toBeNull();
          expect(domainOld?.saves).toBeNull();
          expect(domainOld?.shares).toBeNull();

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
          expect(listNextDay.items.map((row) => row.entityKey)).toEqual([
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
                if (rows.some((row) => row.connectionId === igAccountId)) {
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
          expect(snapsBoth.items.map((row) => row.entityKey).toSorted()).toEqual([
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
          expect(snapsOne.items.map((row) => row.entityKey)).toEqual([
            `${xAccountId}:x_1:2026-12-18`,
          ]);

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
          expect(snapsAfterFail.items.map((row) => row.entityKey)).toEqual([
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
          const workspace = harness.workspaceId;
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
          yield* storeToken({
            accountRefId: "conn_yt",
            platform: "youtube",
            workspaceId: workspace,
          });
          yield* storeToken({
            accountRefId: "conn_x_in",
            platform: "x",
            workspaceId: workspace,
            xAnalyticsOptIn: true,
          });
          yield* storeToken({
            accountRefId: "conn_x_out",
            platform: "x",
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          yield* storeToken({
            accountKind: "ad",
            accountRefId: "ad_x_paid",
            platform: "x",
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          yield* storeToken({
            accountRefId: "conn_ig",
            platform: "instagram",
            workspaceId: workspace,
          });
          yield* storeToken({
            accountRefId: "conn_other_ig",
            platform: "instagram",
            workspaceId: otherWs,
          });

          const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
          const shortLimitMs = nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS;
          const defaultLimitMs = nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS;

          yield* harness.platformStore.recordAnalyticsSnapshots(workspace, [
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
            workspaceId: workspace,
          });
          expect(remainingOrganic.items.map((row) => row.entityKey).toSorted()).toEqual([
            "ig_keep",
            "x_keep",
            "yt_keep",
          ]);

          const remainingPaid = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "paid_ad",
            workspaceId: workspace,
          });
          expect(remainingPaid.items.map((row) => row.entityKey)).toEqual(["x_paid_keep"]);

          const remainingOtherWs = yield* harness.platformStore.listAnalyticsSnapshots({
            limit: 50,
            scope: "organic_post",
            workspaceId: otherWs,
          });
          expect(remainingOtherWs.items.map((row) => row.entityKey)).toEqual(["other_ws_keep"]);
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
          expect(igSnapsAfterEmpty.items.map((row) => row.entityKey)).toEqual([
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
          expect(igSnapsAfterVaultDelete.items.map((row) => row.entityKey)).toEqual([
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
          expect(snaps.items.map((row) => row.entityKey)).toEqual([
            `${igAccountId}:ig_domfail_1:2026-12-18`,
          ]);
        }),
      ),
  );
});

describe("PR H — Domain organic metrics retention, stale X cleanup & failure isolation", () => {
  it.effect(
    "forgets 29d YouTube/X, 90d other, disconnected-account, and X-opted-out domain organic metrics while keeping active accounts and other workspaces intact",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({
            fetchNativePosts: () => Effect.succeed([]),
          });
          const sysHeaders = yield* harness.auth.internalSystemHeaders("pr-h-test");
          const workspace = harness.workspaceId;
          const otherWs = WorkspaceId.make("ws_pr_h_other");
          const otherOwner = UserId.make("usr_pr_h_other");

          yield* harness.opStore.upsertMembership({
            email: "other@prh.example",
            mfaEnabled: true,
            name: "Other Owner",
            role: "owner",
            userId: otherOwner,
            workspaceId: otherWs,
          });
          yield* harness.auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "tok_other_prh",
            userId: otherOwner,
            workspaceId: otherWs,
          });
          const otherOwnerHeaders = Headers.fromInput({
            authorization: "Bearer tok_other_prh",
          });

          const ytAccount = SocialAccountId.make("soc_prh_yt");
          const xInAccount = SocialAccountId.make("soc_prh_x_in");
          const xOutAccount = SocialAccountId.make("soc_prh_x_out");
          const igAccount = SocialAccountId.make("soc_prh_ig");
          const discAccount = SocialAccountId.make("soc_prh_disc");
          const otherIgAccount = SocialAccountId.make("soc_prh_other_ig");

          const connect = (
            workspaceId: WorkspaceId,
            headers: Headers.Headers,
            socialAccountId: SocialAccountId,
            platform: SocialPlatform,
            xAnalyticsOptIn = false,
          ) =>
            Effect.gen(function* () {
              yield* harness.peal.ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: `${platform} ${socialAccountId}`,
                  externalAccountId: `ext_${socialAccountId}`,
                  handle: `@${socialAccountId}`,
                  loginKind: null,
                  platform,
                  socialAccountId,
                  tokenExpiresAt: null,
                  vaultRef: `vault/${socialAccountId}`,
                  workspaceId,
                }),
                { headers },
              );
              if (platform === "x" && xAnalyticsOptIn) {
                yield* harness.peal.SetXAnalyticsOptIn(
                  new SetXAnalyticsOptIn({
                    enabled: true,
                    socialAccountId,
                    workspaceId,
                  }),
                  { headers },
                );
              }
              yield* harness.vault.storeSocialCredential({
                accountRefId: socialAccountId,
                credentials: {
                  accessToken: Redacted.make(`tok_${socialAccountId}`),
                  externalAccountId: `ext_${socialAccountId}`,
                  handle: `@${socialAccountId}`,
                },
                expiresAtMs: null,
                platform,
                refreshToken: null,
                scopes: "read",
                workspaceId,
                xAnalyticsOptIn,
              });
            });

          yield* connect(workspace, harness.ownerHeaders, ytAccount, "youtube");
          yield* connect(workspace, harness.ownerHeaders, xInAccount, "x", true);
          yield* connect(workspace, harness.ownerHeaders, xOutAccount, "x", false);
          yield* connect(workspace, harness.ownerHeaders, igAccount, "instagram");
          yield* connect(workspace, harness.ownerHeaders, discAccount, "linkedin");
          yield* connect(otherWs, otherOwnerHeaders, otherIgAccount, "instagram");
          yield* harness.drain;

          // Disconnect `discAccount` (both domain and vault)
          yield* harness.peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: discAccount,
              workspaceId: workspace,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.deleteCredential(workspace, discAccount);
          yield* harness.drain;

          const nowMs = yield* Clock.currentTimeMillis;
          const shortBoundary = nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS;
          const defaultBoundary = nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS;

          const recordPost = (input: {
            readonly account: SocialAccountId;
            readonly extId: string;
            readonly platform: SocialPlatform;
            readonly syncedAtMs: number;
            readonly workspaceId: WorkspaceId;
          }) => {
            const metricKey = PostMetricKey.make(`${input.account}:${input.extId}`);
            return harness.peal.RecordOrganicPostMetrics(
              new RecordOrganicPostMetrics({
                clicks: 1,
                comments: 2,
                externalPostId: input.extId,
                impressions: 100,
                likes: 10,
                metricKey,
                platform: input.platform,
                postId: null,
                publishedAt: DateTime.makeUnsafe(input.syncedAtMs - 3_600_000),
                saves: 0,
                shares: 1,
                socialAccountId: input.account,
                source: "native",
                syncedAt: DateTime.makeUnsafe(input.syncedAtMs),
                views: 250,
                workspaceId: input.workspaceId,
              }),
              { headers: sysHeaders },
            );
          };

          // YouTube 29d boundary: 1s inside (keep) vs 1s past (forget)
          yield* recordPost({
            account: ytAccount,
            extId: "yt_keep",
            platform: "youtube",
            syncedAtMs: shortBoundary + 1000,
            workspaceId: workspace,
          });
          yield* recordPost({
            account: ytAccount,
            extId: "yt_expired",
            platform: "youtube",
            syncedAtMs: shortBoundary - 1000,
            workspaceId: workspace,
          });
          // X 29d boundary + opted-out X account
          yield* recordPost({
            account: xInAccount,
            extId: "x_keep",
            platform: "x",
            syncedAtMs: shortBoundary + 1000,
            workspaceId: workspace,
          });
          yield* recordPost({
            account: xInAccount,
            extId: "x_expired",
            platform: "x",
            syncedAtMs: shortBoundary - 1000,
            workspaceId: workspace,
          });
          yield* recordPost({
            account: xOutAccount,
            extId: "x_optout",
            platform: "x",
            syncedAtMs: nowMs - 1000,
            workspaceId: workspace,
          });
          // Instagram 90d boundary: 1s inside (keep) vs 1s past (forget)
          yield* recordPost({
            account: igAccount,
            extId: "ig_keep",
            platform: "instagram",
            syncedAtMs: defaultBoundary + 1000,
            workspaceId: workspace,
          });
          yield* recordPost({
            account: igAccount,
            extId: "ig_expired",
            platform: "instagram",
            syncedAtMs: defaultBoundary - 1000,
            workspaceId: workspace,
          });
          // Disconnected account (fresh timestamp, still forgotten)
          yield* recordPost({
            account: discAccount,
            extId: "li_disconnected",
            platform: "linkedin",
            syncedAtMs: nowMs - 1000,
            workspaceId: workspace,
          });
          // Other workspace active account (must remain untouched)
          yield* recordPost({
            account: otherIgAccount,
            extId: "other_active",
            platform: "instagram",
            syncedAtMs: nowMs - 1000,
            workspaceId: otherWs,
          });
          yield* harness.drain;

          const retentionSummary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(retentionSummary.domainOrganicMetricsForgotten).toBe(5);

          const wsView = yield* harness.peal.WorkspaceAnalytics.get(workspace, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(wsView?.organicPosts ?? {}).toSorted()).toEqual(
            [`${igAccount}:ig_keep`, `${xInAccount}:x_keep`, `${ytAccount}:yt_keep`].toSorted(),
          );

          const otherView = yield* harness.peal.WorkspaceAnalytics.get(otherWs, {
            headers: otherOwnerHeaders,
          });
          expect(Object.keys(otherView?.organicPosts ?? {})).toEqual([
            `${otherIgAccount}:other_active`,
          ]);

          // Re-recording a forgotten metricKey later updates WorkspaceAnalytics cleanly
          yield* recordPost({
            account: ytAccount,
            extId: "yt_expired",
            platform: "youtube",
            syncedAtMs: nowMs,
            workspaceId: workspace,
          });
          yield* harness.drain;

          const afterRerecord = yield* harness.peal.WorkspaceAnalytics.get(workspace, {
            headers: harness.ownerHeaders,
          });
          expect(afterRerecord?.organicPosts[`${ytAccount}:yt_expired`]?.views).toBe(250);
        }),
      ),
  );

  it.effect(
    "forgets domain organic metrics when the workspace's LAST social account is disconnected (0 tokens left)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const onlyAccount = SocialAccountId.make("soc_prh_only_yt");
          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              platform === "youtube"
                ? Effect.succeed([
                    {
                      clicks: null,
                      comments: 7,
                      externalPostId: "yt_only_1",
                      impressions: null,
                      likes: 88,
                      permalink: "https://youtube.com/watch?v=yt_only_1",
                      platform: "youtube",
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: null,
                      saves: null,
                      shares: null,
                      source: "native",
                      views: 1200,
                    },
                  ])
                : Effect.succeed([]),
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Only YT",
              externalAccountId: "yt_ext_only",
              handle: "@only_yt",
              loginKind: null,
              platform: "youtube",
              socialAccountId: onlyAccount,
              tokenExpiresAt: null,
              vaultRef: "vault/only_yt",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: onlyAccount,
            credentials: {
              accessToken: Redacted.make("yt_tok_only"),
              externalAccountId: "yt_ext_only",
              handle: "@only_yt",
            },
            expiresAtMs: null,
            platform: "youtube",
            refreshToken: null,
            scopes: "youtube.readonly",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          // Disconnect the ONLY social account in the workspace -> 0 rows left in peal_oauth_tokens
          yield* harness.peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: onlyAccount,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.deleteCredential(harness.workspaceId, onlyAccount);
          yield* harness.drain;

          const tokenWorkspaces = yield* harness.opStore.listDistinctTokenWorkspaces;
          expect(tokenWorkspaces).toEqual([]);

          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(summary.domainOrganicMetricsForgotten).toBe(1);
          const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(analytics?.organicPosts ?? {})).toEqual([]);
        }),
      ),
  );

  it.effect(
    "removes stale X posts from WorkspaceAnalytics when a successful X sync no longer returns them and keeps them on failed X fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const xAccount = SocialAccountId.make("soc_prh_x_stale");
          let mode: "both" | "one" | "fail" | "empty" = "both";

          const makeXRow = (id: string): NativePostMetricRow => ({
            clicks: null,
            comments: 2,
            externalPostId: id,
            impressions: 500,
            likes: 20,
            permalink: `https://x.com/peal/status/${id}`,
            platform: "x",
            publishedAtIso: "2026-12-18T08:00:00.000Z",
            reach: null,
            saves: 1,
            shares: 3,
            source: "native",
            views: 500,
          });

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) => {
              if (platform !== "x") {
                return Effect.succeed([]);
              }
              if (mode === "fail") {
                return Effect.fail(
                  new SocialAdapterError({
                    kind: "rate_limited",
                    platform: "x",
                    reason: "429",
                  }),
                );
              }
              if (mode === "both") {
                return Effect.succeed([makeXRow("x_1"), makeXRow("x_2")]);
              }
              if (mode === "one") {
                return Effect.succeed([makeXRow("x_1")]);
              }
              return Effect.succeed([]);
            },
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "X Stale",
              externalAccountId: "x_ext_stale",
              handle: "@x_stale",
              loginKind: null,
              platform: "x",
              socialAccountId: xAccount,
              tokenExpiresAt: null,
              vaultRef: "vault/x_stale",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({
              enabled: true,
              socialAccountId: xAccount,
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: xAccount,
            credentials: {
              accessToken: Redacted.make("x_tok_stale"),
              externalAccountId: "x_ext_stale",
              handle: "@x_stale",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.read",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: true,
          });
          yield* harness.drain;

          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          const afterBoth = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(afterBoth?.organicPosts ?? {}).toSorted()).toEqual([
            `${xAccount}:x_1`,
            `${xAccount}:x_2`,
          ]);

          // Failed fetch deletes nothing
          mode = "fail";
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          const afterFail = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(afterFail?.organicPosts ?? {}).toSorted()).toEqual([
            `${xAccount}:x_1`,
            `${xAccount}:x_2`,
          ]);

          // Sync returning only x_1 removes x_2 from WorkspaceAnalytics
          mode = "one";
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          const afterOne = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(afterOne?.organicPosts ?? {})).toEqual([`${xAccount}:x_1`]);

          // Empty successful X sync removes remaining x_1
          mode = "empty";
          yield* syncWorkspaceMetricsOnce({ workspaceId: harness.workspaceId }).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          const afterEmpty = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(afterEmpty?.organicPosts ?? {})).toEqual([]);
        }),
      ),
  );

  it.effect(
    "isolates token-store errors during retention so active domain organic metrics are not mistakenly forgotten",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const igAccount = SocialAccountId.make("soc_prh_err_ig");
          const capture = makeLogCapture();

          const harness = yield* makeHarness({
            fetchNativePosts: (platform) =>
              platform === "instagram"
                ? Effect.succeed([
                    {
                      clicks: null,
                      comments: 1,
                      externalPostId: "ig_err_keep",
                      impressions: 100,
                      likes: 9,
                      permalink: "https://instagram.com/p/ig_err_keep",
                      platform: "instagram",
                      publishedAtIso: "2026-12-18T08:00:00.000Z",
                      reach: 80,
                      saves: 0,
                      shares: 0,
                      source: "native",
                      views: 110,
                    },
                  ])
                : Effect.succeed([]),
          });

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "IG Keep On Error",
              externalAccountId: "ig_ext_err",
              handle: "@ig_err",
              loginKind: null,
              platform: "instagram",
              socialAccountId: igAccount,
              tokenExpiresAt: null,
              vaultRef: "vault/ig_err",
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: igAccount,
            credentials: {
              accessToken: Redacted.make("ig_tok_err"),
              externalAccountId: "ig_ext_err",
              handle: "@ig_err",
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
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          const failingTokensStore = Layer.succeed(OperationalStore, {
            ...harness.opStore,
            listWorkspaceTokens: () =>
              Effect.fail(new OperationalStoreError({ reason: "Simulated transient DB outage" })),
          });

          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide([harness.sharedLayer, failingTokensStore, capture.layer]),
          );
          yield* harness.drain;

          expect(summary.domainOrganicMetricsForgotten).toBe(0);
          expect(
            capture.entries.some(
              (entry) => entry.annotations["operation"] === "list_tokens_for_domain_retention",
            ),
          ).toBe(true);

          const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(analytics?.organicPosts[`${igAccount}:ig_err_keep`]?.views).toBe(110);
        }),
      ),
  );

  it.effect(
    "backfills legacy WorkspaceAnalytics entries missing socialAccountId/syncedAt, compacts/purges on forget, and isolates forget errors",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({
            fetchNativePosts: () => Effect.succeed([]),
          });
          const capture = makeLogCapture();
          const sysHeaders = yield* harness.auth.internalSystemHeaders("pr-h-legacy");
          const workspace = harness.workspaceId;
          const nowMs = yield* Clock.currentTimeMillis;
          const ytAccount = SocialAccountId.make("soc_prh_legacy_yt");
          const xAccount = SocialAccountId.make("soc_prh_legacy_x");
          const expiredKey = PostMetricKey.make(`${ytAccount}:legacy_expired`);
          const freshKey = PostMetricKey.make(`${ytAccount}:legacy_fresh`);
          const missingPrefixKey = PostMetricKey.make(":no_account_prefix");
          const staleXKey = PostMetricKey.make(`${xAccount}:stale_legacy_x`);

          yield* harness.peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Legacy YT",
              externalAccountId: "yt_ext_leg",
              handle: "@leg_yt",
              loginKind: null,
              platform: "youtube",
              socialAccountId: ytAccount,
              tokenExpiresAt: null,
              vaultRef: "vault/leg_yt",
              workspaceId: workspace,
            }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.storeSocialCredential({
            accountRefId: ytAccount,
            credentials: {
              accessToken: Redacted.make("yt_tok_leg"),
              externalAccountId: "yt_ext_leg",
              handle: "@leg_yt",
            },
            expiresAtMs: null,
            platform: "youtube",
            refreshToken: null,
            scopes: "youtube.readonly",
            workspaceId: workspace,
            xAnalyticsOptIn: false,
          });
          yield* harness.drain;

          // 1. forgetAndPurgeOrganicPostMetric runs PurgePostMetricSnapshot FIRST when PostMetricSnapshot
          //    is present (returning false and logging on failure without removing the entry from WorkspaceAnalytics),
          //    and falls back to ForgetOrganicPostMetrics when PostMetricSnapshot is None.
          const realSnapshots = yield* PostMetricSnapshot.pipe(Effect.provide(harness.sharedLayer));
          let forgetFallbackCalls = 0;
          const failingForgetPeal = {
            ...harness.peal,
            ForgetOrganicPostMetrics: () => {
              forgetFallbackCalls += 1;
              return Effect.fail(new Forbidden({ reason: "Simulated forget rejection" }));
            },
          };

          const failingPurgeSnapshots: (typeof PostMetricSnapshot)["Service"] = {
            ...realSnapshots,
            rewrite: () => Effect.die(new Error("Simulated mid-purge storage outage")),
          };
          const failedPurge = yield* forgetAndPurgeOrganicPostMetric({
            headers: sysHeaders,
            maybeSnapshots: Option.some(failingPurgeSnapshots),
            metricKey: expiredKey,
            peal: failingForgetPeal,
            worker: "scheduled-job-prune",
            workspaceId: workspace,
          }).pipe(Effect.provide(capture.layer));
          expect(failedPurge).toBe(false);
          expect(forgetFallbackCalls).toBe(0);
          expect(
            capture.entries.some(
              (entry) => entry.annotations["operation"] === "purge_post_metric_snapshot",
            ),
          ).toBe(true);

          const failedForget = yield* forgetAndPurgeOrganicPostMetric({
            headers: sysHeaders,
            maybeSnapshots: Option.none(),
            metricKey: expiredKey,
            peal: failingForgetPeal,
            worker: "scheduled-job-prune",
            workspaceId: workspace,
          }).pipe(Effect.provide(capture.layer));
          expect(failedForget).toBe(false);
          expect(forgetFallbackCalls).toBe(1);
          expect(
            capture.entries.some(
              (entry) => entry.annotations["operation"] === "forget_organic_post_metrics",
            ),
          ).toBe(true);

          let rewriteCalls = 0;
          const spySnapshots: (typeof PostMetricSnapshot)["Service"] = {
            ...realSnapshots,
            rewrite: (target, rewrite, options) => {
              rewriteCalls += 1;
              return realSnapshots.rewrite(target, rewrite, options);
            },
          };

          const okWithSnapshots = yield* forgetAndPurgeOrganicPostMetric({
            headers: sysHeaders,
            maybeSnapshots: Option.some(spySnapshots),
            metricKey: expiredKey,
            peal: harness.peal,
            worker: "scheduled-job-prune",
            workspaceId: workspace,
          });
          expect(okWithSnapshots).toBe(true);
          expect(rewriteCalls).toBe(1);

          const okWithoutSnapshots = yield* forgetAndPurgeOrganicPostMetric({
            headers: sysHeaders,
            maybeSnapshots: Option.none(),
            metricKey: expiredKey,
            peal: harness.peal,
            worker: "scheduled-job-prune",
            workspaceId: workspace,
          });
          expect(okWithoutSnapshots).toBe(true);
          expect(rewriteCalls).toBe(1);

          // pruneAgedActiveOrganicPostEvents returns 0 when PostMetricSnapshot is None or rewrite fails,
          // and keys rewriteId by platform + UTC cutoff hour so same-day cutoff crossings trim on the next hour.
          const trimmedNone = yield* pruneAgedActiveOrganicPostEvents({
            cutoffMs: nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS,
            maybeSnapshots: Option.none(),
            metricKey: freshKey,
            platform: "youtube",
            workspaceId: workspace,
          });
          expect(trimmedNone).toBe(0);

          const trimmedFailure = yield* pruneAgedActiveOrganicPostEvents({
            cutoffMs: nowMs - SHORT_ANALYTICS_RETENTION_DAYS * DAY_MS,
            maybeSnapshots: Option.some(failingPurgeSnapshots),
            metricKey: freshKey,
            platform: "youtube",
            workspaceId: workspace,
          }).pipe(Effect.provide(capture.layer));
          expect(trimmedFailure).toBe(0);
          expect(
            capture.entries.some(
              (entry) => entry.annotations["operation"] === "prune_aged_organic_post_metrics",
            ),
          ).toBe(true);

          const seenRewriteIds: Array<string | undefined> = [];
          const hourSpySnapshots: (typeof PostMetricSnapshot)["Service"] = {
            ...realSnapshots,
            rewrite: (target, rewrite, options) => {
              seenRewriteIds.push(options?.rewriteId);
              return realSnapshots.rewrite(target, rewrite, options);
            },
          };

          const hour1CutoffMs = Date.UTC(2026, 10, 23, 10, 15, 0);
          const hour2CutoffMs = Date.UTC(2026, 10, 23, 12, 15, 0);
          yield* pruneAgedActiveOrganicPostEvents({
            cutoffMs: hour1CutoffMs,
            maybeSnapshots: Option.some(hourSpySnapshots),
            metricKey: freshKey,
            platform: "youtube",
            workspaceId: workspace,
          });
          yield* pruneAgedActiveOrganicPostEvents({
            cutoffMs: hour2CutoffMs,
            maybeSnapshots: Option.some(hourSpySnapshots),
            metricKey: freshKey,
            platform: "youtube",
            workspaceId: workspace,
          });
          expect(seenRewriteIds).toEqual([
            "prune_aged:youtube:2026-11-23T10",
            "prune_aged:youtube:2026-11-23T12",
          ]);

          // 2. cleanupStaleXDomainMetrics skips non-X platforms without reading WorkspaceAnalytics,
          //    returns 0 when WorkspaceAnalytics is null, and handles legacy X entries without socialAccountId.
          let analyticsReadCount = 0;
          const legacyXPeal: (typeof PealApi.Client)["Service"] = {
            ...harness.peal,
            WorkspaceAnalytics: {
              ...harness.peal.WorkspaceAnalytics,
              get: () => {
                analyticsReadCount += 1;
                return Effect.succeed({
                  organicPosts: {
                    [staleXKey]: {
                      comments: 1,
                      impressions: 10,
                      likes: 2,
                      platform: "x" as const,
                      postId: null,
                      saves: 0,
                      shares: 0,
                      source: "native" as const,
                      views: 15,
                    },
                  },
                  paidCampaigns: {},
                });
              },
            },
          };

          const nonXCount = yield* cleanupStaleXDomainMetrics({
            accountRefId: ytAccount,
            headers: sysHeaders,
            peal: legacyXPeal,
            platform: "instagram",
            platformPostIds: [],
            workspaceId: workspace,
          });
          expect(nonXCount).toBe(0);
          expect(analyticsReadCount).toBe(0);

          const nullViewCapture = makeLogCapture();
          const nullViewPeal: (typeof PealApi.Client)["Service"] = {
            ...harness.peal,
            WorkspaceAnalytics: {
              ...harness.peal.WorkspaceAnalytics,
              get: () => Effect.succeed(null),
            },
          };
          const nullViewCount = yield* cleanupStaleXDomainMetrics({
            accountRefId: xAccount,
            headers: sysHeaders,
            peal: nullViewPeal,
            platform: "x",
            platformPostIds: [],
            workspaceId: workspace,
          }).pipe(Effect.provide(nullViewCapture.layer));
          expect(nullViewCount).toBe(0);
          expect(nullViewCapture.entries).toEqual([]);

          const legacyXForgotten = yield* cleanupStaleXDomainMetrics({
            accountRefId: xAccount,
            headers: sysHeaders,
            peal: legacyXPeal,
            platform: "x",
            platformPostIds: [],
            workspaceId: workspace,
          });
          expect(legacyXForgotten).toBe(1);

          // 3. pruneDomainOrganicMetricsOnce skips PostMetricSnapshot.get when both socialAccountId
          //    and syncedAt are already present on the view, backfills when either is missing,
          //    handles Absent aggregates via prefix parsing, and forgets missing-prefix keys.
          const completeKey = PostMetricKey.make(`${ytAccount}:already_complete`);
          const missingAccountOnlyKey = PostMetricKey.make(`${ytAccount}:missing_account_only`);
          const forgottenKeys: string[] = [];
          const snapshotGetIds: string[] = [];
          const legacyRetentionPeal = Layer.succeed(PealApi.Client, {
            ...harness.peal,
            ForgetOrganicPostMetrics: (command) => {
              forgottenKeys.push(command.metricKey);
              return harness.peal.ForgetOrganicPostMetrics(command, { headers: sysHeaders });
            },
            WorkspaceAnalytics: {
              ...harness.peal.WorkspaceAnalytics,
              get: (key) =>
                key === workspace
                  ? Effect.succeed({
                      organicPosts: {
                        // Complete row -> MUST NOT trigger PostMetricSnapshot.get backfill
                        [completeKey]: {
                          comments: 1,
                          impressions: 20,
                          likes: 3,
                          platform: "youtube" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          socialAccountId: ytAccount,
                          source: "native" as const,
                          syncedAt: DateTime.makeUnsafe(nowMs - 1_000),
                          views: 50,
                        },
                        // Missing socialAccountId only -> triggers backfill, stays kept
                        [missingAccountOnlyKey]: {
                          comments: 1,
                          impressions: 20,
                          likes: 3,
                          platform: "youtube" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          source: "native" as const,
                          syncedAt: DateTime.makeUnsafe(nowMs - 1_000),
                          views: 50,
                        },
                        // Legacy row with neither socialAccountId nor syncedAt -> backfilled from Recorded (expired)
                        [expiredKey]: {
                          comments: 1,
                          impressions: 20,
                          likes: 3,
                          platform: "youtube" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          source: "native" as const,
                          views: 50,
                        },
                        // Legacy row with socialAccountId but missing syncedAt -> backfilled from Recorded (fresh -> kept!)
                        [freshKey]: {
                          comments: 1,
                          impressions: 20,
                          likes: 3,
                          platform: "youtube" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          socialAccountId: ytAccount,
                          source: "native" as const,
                          views: 50,
                        },
                        // Malformed key with leading colon (separatorIndex === 0) and Absent aggregate -> forgotten
                        [missingPrefixKey]: {
                          comments: 0,
                          impressions: 0,
                          likes: 0,
                          platform: "instagram" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          source: "native" as const,
                          views: 0,
                        },
                      },
                      paidCampaigns: {},
                    })
                  : Effect.succeed(null),
            },
          });

          const prunedKeys: string[] = [];
          const purgedKeys: string[] = [];
          const stubSnapshotsLayer = Layer.succeed(PostMetricSnapshot, {
            ...realSnapshots,
            get: (target) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              snapshotGetIds.push(id);
              if (id === expiredKey) {
                return Effect.succeed({
                  _tag: "Recorded" as const,
                  clicks: 0,
                  comments: 1,
                  externalPostId: "legacy_expired",
                  impressions: 20,
                  likes: 3,
                  platform: "youtube" as const,
                  postId: null,
                  publishedAt: DateTime.makeUnsafe(nowMs - 40 * DAY_MS),
                  saves: 0,
                  shares: 0,
                  socialAccountId: ytAccount,
                  source: "native" as const,
                  syncedAt: DateTime.makeUnsafe(
                    nowMs - (SHORT_ANALYTICS_RETENTION_DAYS + 1) * DAY_MS,
                  ),
                  views: 50,
                  workspaceId: workspace,
                });
              }
              if (id === freshKey || id === missingAccountOnlyKey) {
                return Effect.succeed({
                  _tag: "Recorded" as const,
                  clicks: 0,
                  comments: 1,
                  externalPostId: id === freshKey ? "legacy_fresh" : "missing_account_only",
                  impressions: 20,
                  likes: 3,
                  platform: "youtube" as const,
                  postId: null,
                  publishedAt: DateTime.makeUnsafe(nowMs - 2 * DAY_MS),
                  saves: 0,
                  shares: 0,
                  socialAccountId: ytAccount,
                  source: "native" as const,
                  syncedAt: DateTime.makeUnsafe(nowMs - 1_000),
                  views: 50,
                  workspaceId: workspace,
                });
              }
              return Effect.succeed({ _tag: "Absent" as const });
            },
            rewrite: (target, rewrite, options) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              if (rewrite._tag === "PurgePostMetricSnapshot") {
                purgedKeys.push(id);
              } else if (rewrite._tag === "PruneExpiredOrganicPostMetrics") {
                prunedKeys.push(id);
              }
              return realSnapshots.rewrite(target, rewrite, options);
            },
          });

          const retentionResult = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide([harness.sharedLayer, legacyRetentionPeal, stubSnapshotsLayer]),
          );
          expect(retentionResult.ok).toBe(true);
          expect(retentionResult.forgotten).toBe(2);
          expect(purgedKeys.toSorted()).toEqual([missingPrefixKey, expiredKey].toSorted());
          expect(forgottenKeys).toEqual([]);
          expect(prunedKeys.toSorted()).toEqual(
            [completeKey, freshKey, missingAccountOnlyKey].toSorted(),
          );
          expect(snapshotGetIds).not.toContain(completeKey);
          expect(snapshotGetIds.toSorted()).toEqual(
            [missingPrefixKey, expiredKey, freshKey, missingAccountOnlyKey].toSorted(),
          );

          // Also verify fallback when PostMetricSnapshot service is unavailable (Option.none())
          // with a row that has syncedAt but omits socialAccountId -> parses account prefix and keeps active YT!
          const noSnapshotForgotten: string[] = [];
          const noSnapPealLayer = Layer.succeed(PealApi.Client, {
            ...harness.peal,
            ForgetOrganicPostMetrics: (command) => {
              noSnapshotForgotten.push(command.metricKey);
              return harness.peal.ForgetOrganicPostMetrics(command, { headers: sysHeaders });
            },
            WorkspaceAnalytics: {
              ...harness.peal.WorkspaceAnalytics,
              get: (key) =>
                key === workspace
                  ? Effect.succeed({
                      organicPosts: {
                        [freshKey]: {
                          comments: 1,
                          impressions: 20,
                          likes: 3,
                          platform: "youtube" as const,
                          postId: null,
                          saves: 0,
                          shares: 0,
                          source: "native" as const,
                          syncedAt: DateTime.makeUnsafe(nowMs - 1_000),
                          views: 50,
                        },
                      },
                      paidCampaigns: {},
                    })
                  : Effect.succeed(null),
            },
          });
          const noSnapBaseLayer = Layer.mergeAll(
            Layer.succeed(OperationalStore, harness.opStore),
            Layer.succeed(AuthService, harness.auth),
            noSnapPealLayer,
          );
          const noSnapResult = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide(noSnapBaseLayer),
          );
          expect(noSnapResult).toEqual({ eventsTrimmed: 0, forgotten: 0, ok: true });
          expect(noSnapshotForgotten).toEqual([]);

          // Failing WorkspaceAnalytics.get reports ok: false so Meta deletion completion holds off.
          const failingAnalyticsPeal = Layer.succeed(PealApi.Client, {
            ...harness.peal,
            WorkspaceAnalytics: {
              ...harness.peal.WorkspaceAnalytics,
              get: () => Effect.die(new Error("Simulated WorkspaceAnalytics read failure")),
            },
          });
          const failedAnalyticsResult = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide([harness.sharedLayer, failingAnalyticsPeal, capture.layer]),
          );
          expect(failedAnalyticsResult).toEqual({ eventsTrimmed: 0, forgotten: 0, ok: false });

          // Failing listDistinctWorkspaces reports ok: false so Meta deletion completion holds off.
          const failingDiscoveryStore = Layer.succeed(OperationalStore, {
            ...harness.opStore,
            listDistinctWorkspaces: Effect.fail(
              new OperationalStoreError({ reason: "Simulated workspace discovery outage" }),
            ),
          });
          const failedDiscoveryResult = yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide([harness.sharedLayer, failingDiscoveryStore, capture.layer]),
          );
          expect(failedDiscoveryResult.ok).toBe(false);
        }),
      ),
  );

  it.effect(
    "uses pre-discovered analyticsWorkspaces or Postgres discovery when provided without calling listDistinctWorkspaces",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makeHarness({ fetchNativePosts: () => Effect.succeed([]) });
          const nowMs = yield* Clock.currentTimeMillis;

          let listDistinctCalls = 0;
          const countingStore = Layer.succeed(OperationalStore, {
            ...harness.opStore,
            listDistinctWorkspaces: Effect.suspend(() => {
              listDistinctCalls += 1;

              return harness.opStore.listDistinctWorkspaces;
            }),
          });

          // 1. Passing analyticsWorkspaces directly skips listDistinctWorkspaces
          yield* pruneDomainOrganicMetricsOnce(nowMs, [harness.workspaceId]).pipe(
            Effect.provide([harness.sharedLayer, countingStore]),
          );
          expect(listDistinctCalls).toBe(0);

          // 2. Providing SqlClient uses Postgres discovery without calling listDistinctWorkspaces
          let sqlDiscoveryRuns = 0;
          const stubSql = yield* SqlClient.make({
            acquirer: Effect.succeed({
              execute: () => {
                sqlDiscoveryRuns += 1;

                return Effect.succeed([
                  { view_kind: "analytics", workspace_id: harness.workspaceId },
                ]);
              },
              executeRaw: () => Effect.succeed([]),
              executeStream: () => {
                throw new Error("unused");
              },
              executeUnprepared: () => Effect.succeed([]),
              executeValues: () => Effect.succeed([]),
              executeValuesUnprepared: () => Effect.succeed([]),
            }),
            compiler: PgClient.makeCompiler(),
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          yield* pruneDomainOrganicMetricsOnce(nowMs).pipe(
            Effect.provide([
              harness.sharedLayer,
              countingStore,
              Layer.succeed(SqlClient.SqlClient, stubSql),
            ]),
          );
          expect(sqlDiscoveryRuns).toBe(1);
          expect(listDistinctCalls).toBe(0);
        }),
      ),
  );
});
