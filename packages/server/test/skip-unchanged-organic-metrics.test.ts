import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  Forbidden,
  ForgetOrganicPostMetrics,
  PealApi,
  PostMetricKey,
} from "@peal/domain";
import { OrganicPostMetricSnapshot } from "@peal/shared/Analytics";
import { PostId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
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
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";

const BASE_MS = Date.UTC(2026, 11, 25, 10, 0, 0);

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

const makeOrganicPost = (
  externalPostId: string,
  overrides: Partial<NativePostMetricRow> = {},
): NativePostMetricRow => ({
  avgWatchTimeMs: null,
  clicks: null,
  comments: 4,
  completionRate: null,
  externalPostId,
  impressions: 120,
  likes: 18,
  permalink: `https://example.test/posts/${externalPostId}`,
  platform: "instagram",
  publishedAtIso: "2026-12-24T12:00:00.000Z",
  reach: 95,
  saves: 3,
  shares: 2,
  source: "native",
  views: 210,
  watchTimeMs: null,
  ...overrides,
});

type FetchHandler = (input: {
  readonly credentials: SocialCredentials;
  readonly platform: SocialPlatform;
}) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;

const makeHarness = (fetchNativePosts: FetchHandler) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(BASE_MS);

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const socialRegistryLayer = Layer.succeed(SocialAdapterRegistry, {
      all: [],
      get: (platform): SocialPlatformAdapter => ({
        fetchNativePosts: (credentials) => fetchNativePosts({ credentials, platform }),
        platform,
        publish: () =>
          Effect.fail(
            new SocialAdapterError({
              kind: "pre_publish_error",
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
      }),
    });

    const adRegistryLayer = Layer.succeed(AdAdapterRegistry, {
      get: (network) => ({
        applyAndVerify: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
        fetchCampaignSnapshots: () => Effect.succeed([]),
        network,
        readCampaignBudget: () =>
          Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 0 }),
        rollbackChange: () =>
          Effect.fail(new AdAdapterError({ kind: "unknown", network, reason: "unused" })),
      }),
    });

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: false,
      }),
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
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

    const workspaceId = WorkspaceId.make("ws_skip_unchanged");
    const ownerId = UserId.make("usr_skip_unchanged");

    const { auth, opStore, peal, platformStore, vault } = yield* Effect.gen(function* () {
      return {
        auth: yield* AuthService,
        opStore: yield* OperationalStore,
        peal: yield* PealApi.Client,
        platformStore: yield* PlatformStore,
        vault: yield* TokenVault,
      };
    }).pipe(Effect.provide(sharedLayer));

    yield* opStore.upsertMembership({
      email: "owner@skip-unchanged.example",
      mfaEnabled: true,
      name: "Skip Unchanged Owner",
      role: "owner",
      userId: ownerId,
      workspaceId,
    });
    yield* auth.registerSession({
      secondFactor: true,
      token: "tok_person_skip",
      userId: ownerId,
    });
    yield* auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: "tok_owner_skip",
      userId: ownerId,
      workspaceId,
    });

    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person_skip" });
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner_skip" });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Skip Unchanged Workspace",
        ownerId,
        slug: "skip-unchanged",
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers: personHeaders },
    );
    yield* runtime.control.drain;

    const connectSocial = (accountId: string, platform: SocialPlatform) =>
      Effect.gen(function* () {
        const socialAccountId = SocialAccountId.make(accountId);
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: `Account ${accountId}`,
            externalAccountId: `ext_${accountId}`,
            handle: `@${accountId}`,
            loginKind: null,
            platform,
            socialAccountId,
            tokenExpiresAt: null,
            vaultRef: `vault/${accountId}`,
            workspaceId,
          }),
          { headers: ownerHeaders },
        );
        yield* vault.storeSocialCredential({
          accountRefId: accountId,
          credentials: {
            accessToken: Redacted.make(`tok_${accountId}`),
            externalAccountId: `ext_${accountId}`,
            handle: `@${accountId}`,
          },
          expiresAtMs: null,
          platform,
          refreshToken: null,
          scopes: "read write",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* runtime.control.drain;

        return socialAccountId;
      });

    return {
      auth,
      connectSocial,
      drain: runtime.control.drain,
      opStore,
      ownerHeaders,
      peal,
      platformStore,
      sharedLayer,
      vault,
      workspaceId,
    };
  });

type RecordedOrganicCommand = Parameters<
  (typeof PealApi.Client)["Service"]["RecordOrganicPostMetrics"]
>[0];

const makePealSpy = (
  peal: (typeof PealApi.Client)["Service"],
  overrides?: {
    readonly workspaceOrganicAnalyticsGet?: (typeof PealApi.Client)["Service"]["WorkspaceOrganicAnalytics"]["get"];
  },
) => {
  const recordedCommands: RecordedOrganicCommand[] = [];
  let organicViewReads = 0;

  const layer = Layer.succeed(PealApi.Client, {
    ...peal,
    RecordOrganicPostMetrics: (command, options) => {
      recordedCommands.push(command);

      return peal.RecordOrganicPostMetrics(command, options);
    },
    WorkspaceOrganicAnalytics: {
      ...peal.WorkspaceOrganicAnalytics,
      get: (id, options) => {
        organicViewReads += 1;

        return overrides?.workspaceOrganicAnalyticsGet !== undefined
          ? overrides.workspaceOrganicAnalyticsGet(id, options)
          : peal.WorkspaceOrganicAnalytics.get(id, options);
      },
    },
  });

  return {
    layer,
    organicViewReads: () => organicViewReads,
    recordedCommands,
    reset: () => {
      recordedCommands.length = 0;
      organicViewReads = 0;
    },
  };
};

describe("W2 — Skip unchanged RecordOrganicPostMetrics commands during metrics sync", () => {
  it.effect(
    "skips all 10 unchanged posts on repeat sweep (10 -> 0 commands), reads WorkspaceOrganicAnalytics once per account, keeps organicPostsSynced, snapshots, and webhooks, and records changed posts",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPosts: readonly NativePostMetricRow[] = Array.from(
            { length: 10 },
            (_, index) =>
              makeOrganicPost(`ig_post_${String(index + 1)}`, {
                comments: index + 1,
                impressions: null,
                likes: 20 + index,
                reach: 100 + index,
                saves: 2 + index,
                shares: 1 + index,
                views: 300 + index,
              }),
          );

          const harness = yield* makeHarness(() => Effect.succeed(currentPosts));
          const accountId = yield* harness.connectSocial("sa_ig_batch", "instagram");
          yield* harness.opStore.saveWebhookEndpoint({
            createdAtIso: "2026-12-25T09:00:00.000Z",
            events: ["analytics.synced"],
            id: "wh_skip_1",
            revoked: false,
            secretCiphertext: "synthetic_encrypted_secret_1",
            url: "https://hooks.skip-unchanged.example/analytics",
            workspaceId: harness.workspaceId,
          });

          const spy = makePealSpy(harness.peal);

          // Sweep 1: brand-new posts -> 10 commands sent, 1 view read
          const summary1 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary1.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(10);
          const sweep1ViewReads = spy.organicViewReads();

          const initialWebhookJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 20,
          });
          expect(initialWebhookJobs).toHaveLength(1);

          // Sweep 2: exact same 10 posts (except snapshot-only `reach` changes on post 1)
          // Domain commands must drop to 0, while snapshots & analytics.synced webhook still update.
          spy.reset();
          currentPosts = currentPosts.map((post, index) =>
            index === 0 ? { ...post, reach: (post.reach ?? 0) + 50 } : post,
          );
          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary2.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(0);
          expect(sweep1ViewReads).toBe(1);
          expect(spy.organicViewReads()).toBe(1);

          const snapsAfterSkip = yield* harness.platformStore.listAnalyticsSnapshots({
            connectionId: accountId,
            limit: 50,
            scope: "organic_post",
            workspaceId: harness.workspaceId,
          });
          expect(snapsAfterSkip.items).toHaveLength(10);
          const firstSnap = snapsAfterSkip.items.find((item) =>
            item.entityKey.includes(":ig_post_1:"),
          );
          expect(firstSnap).toBeDefined();
          const decodedSnap = yield* Schema.decodeEffect(
            Schema.fromJsonString(OrganicPostMetricSnapshot),
          )(firstSnap?.payloadJson ?? "{}");
          expect(decodedSnap.reach).toBe(150);

          const secondWebhookJobs = yield* harness.opStore.claimDueJobs("webhookDelivery", {
            limit: 20,
          });
          expect(secondWebhookJobs).toHaveLength(1);

          // Sweep 3: 1 post's likes increments by +1 -> only 1 command sent, all 10 counted as synced
          spy.reset();
          currentPosts = currentPosts.map((post, index) =>
            index === 4 ? { ...post, likes: (post.likes ?? 0) + 1 } : post,
          );
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(10);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.externalPostId).toBe("ig_post_5");
          expect(spy.recordedCommands[0]?.likes).toBe(25);
          expect(spy.organicViewReads()).toBe(1);

          const viewAfterChange = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterChange?.organicPosts[`${accountId}:ig_post_5`]?.likes).toBe(25);
        }),
      ),
  );

  it.effect(
    "normalizes counts via toDomainCount before comparing and sends a command when any comparable field differs",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPost = makeOrganicPost("ig_norm_1", {
            clicks: null,
            comments: 4,
            impressions: 0,
            likes: 12,
            saves: 0,
            shares: 2,
            source: "native",
            views: 90,
          });

          const harness = yield* makeHarness(() => Effect.succeed([currentPost]));
          const accountId = yield* harness.connectSocial("sa_ig_norm", "instagram");
          const spy = makePealSpy(harness.peal);

          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);

          // Fractional, negative, and null inputs that clamp to the exact same domain counts must skip.
          spy.reset();
          currentPost = makeOrganicPost("ig_norm_1", {
            clicks: null,
            comments: 4.9,
            impressions: -7,
            likes: 12.4,
            saves: null,
            shares: 2.8,
            source: "native",
            views: 90.2,
          });
          const normSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(normSummary.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(0);

          // Changing any single comparable field must trigger RecordOrganicPostMetrics.
          const mutations: readonly Partial<NativePostMetricRow>[] = [
            { comments: 5 },
            { impressions: 1 },
            { likes: 13 },
            { saves: 1 },
            { shares: 3 },
            { views: 91 },
            { source: "peal" },
          ];

          for (const mutation of mutations) {
            spy.reset();
            currentPost = { ...currentPost, ...mutation };
            const summary = yield* syncWorkspaceMetricsOnce({
              workspaceId: harness.workspaceId,
            }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
            yield* harness.drain;

            expect(summary.organicPostsSynced).toBe(1);
            expect(spy.recordedCommands).toHaveLength(1);
          }

          // Existing view row with a mismatched platform, missing socialAccountId, or non-null postId must NOT skip.
          const metricKey = `${accountId}:ig_norm_1`;
          const baseExisting = {
            comments: 5,
            impressions: 1,
            likes: 13,
            platform: "instagram" as const,
            postId: null,
            saves: 1,
            shares: 3,
            socialAccountId: accountId,
            source: "peal" as const,
            syncedAt: DateTime.makeUnsafe(BASE_MS),
            views: 91,
          };

          const mismatchedViewRows = [
            { ...baseExisting, platform: "threads" as const },
            { ...baseExisting, postId: PostId.make("post_existing_1") },
            {
              comments: baseExisting.comments,
              impressions: baseExisting.impressions,
              likes: baseExisting.likes,
              platform: baseExisting.platform,
              postId: baseExisting.postId,
              saves: baseExisting.saves,
              shares: baseExisting.shares,
              source: baseExisting.source,
              views: baseExisting.views,
            },
          ];

          for (const row of mismatchedViewRows) {
            const customSpy = makePealSpy(harness.peal, {
              workspaceOrganicAnalyticsGet: () =>
                Effect.succeed({
                  organicPosts: { [metricKey]: row },
                }),
            });
            const summary = yield* syncWorkspaceMetricsOnce({
              workspaceId: harness.workspaceId,
            }).pipe(Effect.provide([harness.sharedLayer, customSpy.layer]));

            expect(summary.organicPostsSynced).toBe(1);
            expect(customSpy.recordedCommands).toHaveLength(1);
          }
        }),
      ),
  );

  it.effect(
    "never skips LinkedIn posts when post.clicks !== null (click-only updates and clicks=0 still record)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let currentPost = makeOrganicPost("urn:li:share:101", {
            clicks: 41,
            comments: 9,
            impressions: 2800,
            likes: 110,
            platform: "linkedin",
            reach: 1950,
            saves: null,
            shares: 18,
            views: null,
          });

          const harness = yield* makeHarness(() => Effect.succeed([currentPost]));
          yield* harness.connectSocial("sa_li_clicks", "linkedin");
          const spy = makePealSpy(harness.peal);

          // Sweep 1: initial record with clicks = 41
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(41);

          // Sweep 2: click-only change (41 -> 42), every field stored in WorkspaceOrganicAnalytics is identical
          spy.reset();
          currentPost = { ...currentPost, clicks: 42 };
          const summary2 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary2.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(42);

          // Sweep 3: clicks = 0 (non-null) still sends RecordOrganicPostMetrics
          spy.reset();
          currentPost = { ...currentPost, clicks: 0 };
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          expect(spy.recordedCommands[0]?.clicks).toBe(0);
        }),
      ),
  );

  it.effect(
    "falls back cleanly and records all posts when WorkspaceOrganicAnalytics.get fails or defects",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const posts = [makeOrganicPost("ig_fallback_1"), makeOrganicPost("ig_fallback_2")];
          const harness = yield* makeHarness(() => Effect.succeed(posts));
          yield* harness.connectSocial("sa_ig_fallback", "instagram");

          // Sweep 1: populate WorkspaceOrganicAnalytics
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide(harness.sharedLayer));
          yield* harness.drain;

          // Sweep 2: typed view read failure -> warns and falls back to sending all 2 commands
          const typedLogCapture = makeLogCapture();
          const failingSpy = makePealSpy(harness.peal, {
            workspaceOrganicAnalyticsGet: () =>
              Effect.fail(new Forbidden({ reason: "Simulated view read failure" })),
          });
          const summaryFail = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, failingSpy.layer, typedLogCapture.layer]));

          expect(summaryFail.organicPostsSynced).toBe(2);
          expect(failingSpy.recordedCommands).toHaveLength(2);
          expect(
            typedLogCapture.entries.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "workspace_organic_analytics_get",
            ),
          ).toBe(true);

          // Sweep 3: unexpected defect in view read -> warns and falls back to sending all 2 commands
          const defectLogCapture = makeLogCapture();
          const defectSpy = makePealSpy(harness.peal, {
            workspaceOrganicAnalyticsGet: () => Effect.die(new Error("simulated_view_defect")),
          });
          const summaryDefect = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, defectSpy.layer, defectLogCapture.layer]));

          expect(summaryDefect.organicPostsSynced).toBe(2);
          expect(defectSpy.recordedCommands).toHaveLength(2);
          expect(
            defectLogCapture.entries.some(
              (entry) =>
                entry.level === "Warn" &&
                entry.annotations["operation"] === "workspace_organic_analytics_get" &&
                entry.annotations["errorTag"] === "WorkerDefect",
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "records a forgotten post again on the next sweep once absent from WorkspaceOrganicAnalytics",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const post = makeOrganicPost("ig_forgotten_1");
          const harness = yield* makeHarness(() => Effect.succeed([post]));
          const accountId = yield* harness.connectSocial("sa_ig_forgotten", "instagram");
          const spy = makePealSpy(harness.peal);

          // Sweep 1: record post
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;
          expect(spy.recordedCommands).toHaveLength(1);

          // Sweep 2: unchanged -> skipped
          spy.reset();
          yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(spy.recordedCommands).toHaveLength(0);

          // Forget post from domain aggregate & view
          const sysHeaders = yield* harness.auth.internalSystemHeaders("skip-unchanged-test");
          const metricKey = PostMetricKey.make(`${accountId}:${post.externalPostId}`);
          yield* harness.peal.ForgetOrganicPostMetrics(
            new ForgetOrganicPostMetrics({
              metricKey,
              workspaceId: harness.workspaceId,
            }),
            { headers: sysHeaders },
          );
          yield* harness.drain;

          const viewAfterForget = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterForget?.organicPosts[metricKey]).toBeUndefined();

          // Sweep 3: absent from view -> recorded again
          spy.reset();
          const summary3 = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          yield* harness.drain;

          expect(summary3.organicPostsSynced).toBe(1);
          expect(spy.recordedCommands).toHaveLength(1);
          const viewAfterRerecord = yield* harness.peal.WorkspaceOrganicAnalytics.get(
            harness.workspaceId,
            { headers: harness.ownerHeaders },
          );
          expect(viewAfterRerecord?.organicPosts[metricKey]?.likes).toBe(post.likes);
        }),
      ),
  );

  it.effect(
    "does not read WorkspaceOrganicAnalytics when upstream returns 0 posts or when the account disconnects mid-fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let disconnectMidFetch = false;
          let disconnectEffect: Effect.Effect<void> = Effect.void;
          let postsToReturn: readonly NativePostMetricRow[] = [];

          const harness = yield* makeHarness(() =>
            Effect.gen(function* () {
              if (disconnectMidFetch) {
                yield* disconnectEffect;
              }

              return postsToReturn;
            }),
          );
          const accountId = yield* harness.connectSocial("sa_ig_skip_read", "instagram");
          const spy = makePealSpy(harness.peal);

          // 0 posts -> no WorkspaceOrganicAnalytics.get read
          const emptySummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(emptySummary.organicPostsSynced).toBe(0);
          expect(spy.organicViewReads()).toBe(0);
          expect(spy.recordedCommands).toHaveLength(0);

          // Disconnected mid-fetch -> verifySocialConnectionAfterFetch stops before reading WorkspaceOrganicAnalytics
          postsToReturn = [makeOrganicPost("ig_mid_disconnect_1")];
          disconnectMidFetch = true;
          disconnectEffect = Effect.gen(function* () {
            yield* harness.peal.DisconnectSocialAccount(
              new DisconnectSocialAccount({
                socialAccountId: accountId,
                workspaceId: harness.workspaceId,
              }),
              { headers: harness.ownerHeaders },
            );
            yield* harness.vault.deleteCredential(harness.workspaceId, accountId);
            yield* harness.drain;
          }).pipe(Effect.orDie);

          const disconnectedSummary = yield* syncWorkspaceMetricsOnce({
            workspaceId: harness.workspaceId,
          }).pipe(Effect.provide([harness.sharedLayer, spy.layer]));
          expect(disconnectedSummary.organicPostsSynced).toBe(0);
          expect(spy.organicViewReads()).toBe(0);
          expect(spy.recordedCommands).toHaveLength(0);
        }),
      ),
  );
});
