import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import {
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  PealApi,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import { AdAccountId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type { AdCampaignMetricRow, AdNetworkAdapter } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import type {
  NativePostMetricRow,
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
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import type { MetricsSyncSummary } from "../src/workers/MetricsSyncWorker.ts";
import {
  runMetricsSyncAllWorkspacesOnce,
  syncWorkspaceMetricsOnce,
  syncWorkspaceMetricsUnserialized,
} from "../src/workers/MetricsSyncWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";

const WS_ID = WorkspaceId.make("ws_tear_sync");
const OWNER_ID = UserId.make("usr_tear_owner");
const SOC_LI_ID = SocialAccountId.make("soc_tear_li");
const SOC_X_ID = SocialAccountId.make("soc_tear_x");
const AD_META_ID = AdAccountId.make("ad_tear_meta");
const BASE_EPOCH_MS = 1_767_225_600_000;
const PUBLISHED_AT_ISO = "2026-01-01T00:00:00.000Z";
const PLANTED_BUG_NAME = "unserialized-workspace-sync";

const HeldFetchGate = Context.Reference<Deferred.Deferred<void> | null>("Tear/HeldFetchGate", {
  defaultValue: () => null,
});

type SocialFaultMode = "network_error" | "ok" | "rate_limited";
type AdFaultMode = "ok" | "outage_503" | "rate_limited";
type SocialAccountKind = "soc_li" | "soc_x";

type Act =
  | { readonly op: "syncWorkspace"; readonly worker: "w1" | "w2" }
  | { readonly op: "syncAll" }
  | { readonly op: "startHeldSync" }
  | { readonly op: "releaseHeldSync" }
  | {
      readonly adSpendBumpCents: number;
      readonly op: "advanceMetrics";
      readonly organicBump: number;
    }
  | { readonly mode: SocialFaultMode; readonly op: "setSocialFault" }
  | { readonly mode: AdFaultMode; readonly op: "setAdFault" }
  | { readonly enabled: boolean; readonly op: "toggleXOptIn"; readonly syncVault: boolean }
  | { readonly account: SocialAccountKind; readonly op: "disconnectSocial" }
  | { readonly account: SocialAccountKind; readonly op: "reconnectSocial" }
  | { readonly op: "disconnectAd" }
  | { readonly op: "reconnectAd" }
  | { readonly op: "pruneSnapshots" };

const ReplySchema = Schema.Union([
  Schema.Struct({
    adAccountsSpendSynced: Schema.Int,
    kind: Schema.Literal("sync"),
    organicPostsSynced: Schema.Int,
    paidCampaignRowsSynced: Schema.Int,
    workspacesScanned: Schema.Int,
    xAccountsSkippedOptOut: Schema.Int,
  }),
  Schema.Struct({
    kind: Schema.Literal("mutated"),
    op: Schema.String,
  }),
]);

interface Snap {
  readonly adFault: AdFaultMode;
  readonly adMonthSpendCents: number | null;
  readonly adStatus: string | null;
  readonly camp1SpendCents: number | null;
  readonly liConnected: boolean;
  readonly liImpressions: number | null;
  readonly liLikes: number | null;
  readonly liSnapshotCount: number;
  readonly maxConcurrentAdFetches: number;
  readonly maxConcurrentLiFetches: number;
  readonly organicKeys: readonly string[];
  readonly paidKeys: readonly string[];
  readonly socialFault: SocialFaultMode;
  readonly syncHeld: boolean;
  readonly xConnected: boolean;
  readonly xDomainOptIn: boolean;
  readonly xFetchCalls: number;
  readonly xImpressions: number | null;
  readonly xLikes: number | null;
  readonly xSnapshotCount: number;
  readonly xVaultOptIn: boolean | null;
}

interface State {
  adDisconnectedBeforeStep: boolean;
  adDisconnectedInStep: boolean;
  adFaultBeforeStep: AdFaultMode;
  adReconnectedInStep: boolean;
  adSetOkInStep: boolean;
  camp1SpendBeforeStep: number | null;
  highCamp1SpendCents: number;
  highLiImpressions: number;
  highLiLikes: number;
  highMonthSpendCents: number;
  highXImpressions: number;
  highXLikes: number;
  lastStep: number;
  liDisconnectedBeforeStep: boolean;
  liImpressionsBeforeStep: number | null;
  liReconnectedInStep: boolean;
  prevXFetchCalls: number;
  prunedInStep: boolean;
  releasedHeldInStep: boolean;
  syncHeldBeforeStep: boolean;
  xBlockedBeforeStep: boolean;
  xDisconnectedBeforeStep: boolean;
  xDomainOptInBeforeStep: boolean;
  xEnabledInStep: boolean;
  xImpressionsBeforeStep: number | null;
  xReconnectedInStep: boolean;
}

interface ExternalPlatformState {
  activeAdFetches: number;
  activeLiFetches: number;
  adFault: AdFaultMode;
  camp1Clicks: number;
  camp1Impressions: number;
  camp1SpendCents: number;
  heldFiber: Fiber.Fiber<MetricsSyncSummary, never> | null;
  heldGate: Deferred.Deferred<void> | null;
  liClicks: number;
  liImpressions: number;
  liLikes: number;
  maxConcurrentAdFetches: number;
  maxConcurrentLiFetches: number;
  socialFault: SocialFaultMode;
  xFetchCalls: number;
  xImpressions: number;
  xLikes: number;
}

type SyncAppServices =
  | OperationalStore
  | PlatformStore
  | TokenVault
  | SocialAdapterRegistry
  | AdAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier;

interface SyncApp {
  readonly ownerHeaders: Headers.Headers;
  readonly plantUnserializedBug: boolean;
  readonly platform: ExternalPlatformState;
  readonly runtimeControl: { readonly drain: Effect.Effect<void> };
  readonly scheduler: EffectHostScheduler;
  readonly scope: Scope.Closeable;
  readonly services: Context.Context<SyncAppServices>;
  snapshot: Snap;
}

const initialSnap = (): Snap => ({
  adFault: "ok",
  adMonthSpendCents: 0,
  adStatus: "writesApproved",
  camp1SpendCents: null,
  liConnected: true,
  liImpressions: null,
  liLikes: null,
  liSnapshotCount: 0,
  maxConcurrentAdFetches: 0,
  maxConcurrentLiFetches: 0,
  organicKeys: [],
  paidKeys: [],
  socialFault: "ok",
  syncHeld: false,
  xConnected: true,
  xDomainOptIn: false,
  xFetchCalls: 0,
  xImpressions: null,
  xLikes: null,
  xSnapshotCount: 0,
  xVaultOptIn: false,
});

const makeVaultRunner = (scheduler: EffectHostScheduler) => {
  const runExit = Effect.runPromiseExitWith(Context.make(Clock.Clock, scheduler.runtime.clock));

  return <A, E>(eff: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    scheduler
      .localIo(() => runExit(eff), "vault")
      .pipe(
        Effect.flatMap((exit) =>
          Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause),
        ),
      );
};

const wrapLocalIoVault = (
  scheduler: EffectHostScheduler,
): Layer.Layer<TokenVault, never, TokenVault> => {
  const runVault = makeVaultRunner(scheduler);

  return Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const inner = yield* TokenVault;

      return {
        connectAdCredential: (input) => runVault(inner.connectAdCredential(input)),
        connectSocialCredential: (input, max) =>
          runVault(inner.connectSocialCredential(input, max)),
        deleteByoXAppCredentials: (ws) => runVault(inner.deleteByoXAppCredentials(ws)),
        deleteCredential: (ws, id) => runVault(inner.deleteCredential(ws, id)),
        getAdCredential: (id, exp) => runVault(inner.getAdCredential(id, exp)),
        getByoXAppCredentials: (ws) => runVault(inner.getByoXAppCredentials(ws)),
        getSocialCredential: (id, exp) => runVault(inner.getSocialCredential(id, exp)),
        listWorkspaceAdCredentials: (ws) => runVault(inner.listWorkspaceAdCredentials(ws)),
        listWorkspaceSocialCredentials: (ws, scope) =>
          runVault(inner.listWorkspaceSocialCredentials(ws, scope)),
        replaceAdCredential: (input) => runVault(inner.replaceAdCredential(input)),
        storeAdCredential: (input) => runVault(inner.storeAdCredential(input)),
        storeByoXAppCredentials: (input) => runVault(inner.storeByoXAppCredentials(input)),
        storeSocialCredential: (input) => runVault(inner.storeSocialCredential(input)),
        updateAdAccountCurrency: (ws, id, currency) =>
          runVault(inner.updateAdAccountCurrency(ws, id, currency)),
        updateSocialAccountHandle: (ws, id, handle) =>
          runVault(inner.updateSocialAccountHandle(ws, id, handle)),
        updateXAnalyticsOptIn: (ws, id, enabled) =>
          runVault(inner.updateXAnalyticsOptIn(ws, id, enabled)),
      };
    }),
  );
};

const makeFakeSocialAdapter = (
  platform: SocialPlatform,
  state: ExternalPlatformState,
): SocialPlatformAdapter => ({
  fetchNativePosts: () =>
    Effect.gen(function* () {
      if (platform === "linkedin") {
        state.activeLiFetches += 1;
        if (state.activeLiFetches > state.maxConcurrentLiFetches) {
          state.maxConcurrentLiFetches = state.activeLiFetches;
        }
      }
      if (platform === "x") {
        state.xFetchCalls += 1;
      }

      const capturedFault = state.socialFault;
      const capturedLiImpressions = state.liImpressions;
      const capturedLiLikes = state.liLikes;
      const capturedLiClicks = state.liClicks;
      const capturedXImpressions = state.xImpressions;
      const capturedXLikes = state.xLikes;

      return yield* Effect.ensuring(
        Effect.gen(function* () {
          // Realistic async network boundary where concurrent sweeps & mutations interleave.
          yield* Effect.yieldNow;
          const gate = yield* HeldFetchGate;
          if (gate !== null) {
            yield* Deferred.await(gate);
          }
          yield* Effect.yieldNow;

          if (capturedFault === "rate_limited") {
            return yield* new SocialAdapterError({
              kind: "rate_limited",
              platform,
              reason: "429 Too Many Requests",
            });
          }

          if (capturedFault === "network_error") {
            return yield* new SocialAdapterError({
              kind: "network_error",
              platform,
              reason: "503 Upstream timeout",
            });
          }

          if (platform === "linkedin") {
            const rows: readonly NativePostMetricRow[] = [
              {
                clicks: capturedLiClicks,
                comments: 2,
                externalPostId: "ext_li_1",
                impressions: capturedLiImpressions,
                likes: capturedLiLikes,
                permalink: "https://linkedin.example/posts/ext_li_1",
                platform: "linkedin",
                publishedAtIso: PUBLISHED_AT_ISO,
                reach: null,
                saves: null,
                shares: 1,
                source: "native",
                views: null,
              },
            ];

            return rows;
          }

          if (platform === "x") {
            const rows: readonly NativePostMetricRow[] = [
              {
                clicks: 5,
                comments: 1,
                externalPostId: "ext_x_1",
                impressions: capturedXImpressions,
                likes: capturedXLikes,
                permalink: "https://x.example/status/ext_x_1",
                platform: "x",
                publishedAtIso: PUBLISHED_AT_ISO,
                reach: null,
                saves: null,
                shares: 1,
                source: "native",
                views: null,
              },
            ];

            return rows;
          }

          return [];
        }),
        Effect.sync(() => {
          if (platform === "linkedin") {
            state.activeLiFetches = Math.max(0, state.activeLiFetches - 1);
          }
        }),
      );
    }),
  platform,
  publish: () =>
    Effect.fail(
      new SocialAdapterError({
        kind: "content_rejected",
        platform,
        reason: "Not used by MetricsSyncWorker",
      }),
    ),
  verifyLive: () =>
    Effect.fail(
      new SocialAdapterError({
        kind: "verification_unconfirmed",
        platform,
        reason: "Not used by MetricsSyncWorker",
      }),
    ),
});

const makeFakeSocialRegistryLayer = (
  state: ExternalPlatformState,
): Layer.Layer<SocialAdapterRegistry> => {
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
  for (const p of platforms) {
    adapters.set(p, makeFakeSocialAdapter(p, state));
  }

  return Layer.succeed(SocialAdapterRegistry, {
    all: [...adapters.values()],
    get: (platform) => adapters.get(platform) ?? makeFakeSocialAdapter(platform, state),
  });
};

const makeFakeAdRegistryLayer = (state: ExternalPlatformState): Layer.Layer<AdAdapterRegistry> => {
  const makeAdapter = (network: "google" | "meta"): AdNetworkAdapter => ({
    applyAndVerify: () =>
      Effect.fail(
        new AdAdapterError({
          kind: "unknown",
          network,
          reason: "Not used by MetricsSyncWorker",
        }),
      ),
    fetchCampaignSnapshots: ({ attributionWindow, conversionAction }) =>
      Effect.gen(function* () {
        if (network === "meta") {
          state.activeAdFetches += 1;
          if (state.activeAdFetches > state.maxConcurrentAdFetches) {
            state.maxConcurrentAdFetches = state.activeAdFetches;
          }
        }

        const capturedFault = state.adFault;
        const capturedSpend = state.camp1SpendCents;
        const capturedImpressions = state.camp1Impressions;
        const capturedClicks = state.camp1Clicks;

        return yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            const gate = yield* HeldFetchGate;
            if (gate !== null) {
              yield* Deferred.await(gate);
            }
            yield* Effect.yieldNow;

            if (capturedFault !== "ok") {
              return yield* new AdAdapterError({
                kind: capturedFault === "rate_limited" ? "rate_limited" : "network_error",
                network,
                reason:
                  capturedFault === "rate_limited"
                    ? "429 Ad API rate limit exceeded"
                    : "503 Meta Ads insights unavailable",
              });
            }

            const rows: readonly AdCampaignMetricRow[] = [
              {
                attributionWindow,
                campaignName: "Launch Campaign",
                clicks: capturedClicks,
                conversionAction,
                conversionValueUsdCents: capturedSpend * 2,
                conversions: 4,
                externalCampaignId: "camp_1",
                impressions: capturedImpressions,
                network,
                spendUsdCents: capturedSpend,
              },
            ];

            return rows;
          }),
          Effect.sync(() => {
            if (network === "meta") {
              state.activeAdFetches = Math.max(0, state.activeAdFetches - 1);
            }
          }),
        );
      }),
    network,
    readCampaignBudget: () =>
      Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 5000 }),
    rollbackChange: () =>
      Effect.fail(
        new AdAdapterError({
          kind: "unknown",
          network,
          reason: "Not used by MetricsSyncWorker",
        }),
      ),
  });

  const meta = makeAdapter("meta");
  const google = makeAdapter("google");

  return Layer.succeed(AdAdapterRegistry, {
    get: (network) => (network === "meta" ? meta : google),
  });
};

const refreshSnapshot = (app: SyncApp): Effect.Effect<void, never, SyncAppServices> =>
  Effect.gen(function* () {
    yield* app.runtimeControl.drain;
    const peal = yield* PealApi.Client;
    const store = yield* OperationalStore;
    const platformStore = yield* PlatformStore;

    const [analytics, ads, connections, xVaultRow, snapshots] = yield* Effect.all(
      [
        peal.WorkspaceAnalytics.get(WS_ID, { headers: app.ownerHeaders }).pipe(
          Effect.orElseSucceed(() => null),
        ),
        peal.WorkspaceAds.get(WS_ID, { headers: app.ownerHeaders }).pipe(
          Effect.orElseSucceed(() => null),
        ),
        peal.WorkspaceConnections.get(WS_ID, { headers: app.ownerHeaders }).pipe(
          Effect.orElseSucceed(() => null),
        ),
        store.getEncryptedToken(SOC_X_ID).pipe(Effect.orElseSucceed(() => null)),
        platformStore
          .listAnalyticsSnapshots({ limit: 100, scope: "organic_post", workspaceId: WS_ID })
          .pipe(Effect.orElseSucceed(() => ({ items: [], nextCursor: null }))),
      ],
      { concurrency: 5 },
    );

    const liRow = analytics?.organicPosts[`${SOC_LI_ID}:ext_li_1`];
    const xRow = analytics?.organicPosts[`${SOC_X_ID}:ext_x_1`];
    const camp1 = analytics?.paidCampaigns[`${AD_META_ID}:camp_1`];
    const adAccount = ads?.accounts[AD_META_ID];
    const liConn = connections?.connections[SOC_LI_ID];
    const xConn = connections?.connections[SOC_X_ID];
    const liSnapshotCount = snapshots.items.filter((row) => row.connectionId === SOC_LI_ID).length;
    const xSnapshotCount = snapshots.items.filter((row) => row.connectionId === SOC_X_ID).length;

    app.snapshot = {
      adFault: app.platform.adFault,
      adMonthSpendCents: adAccount?.currentMonthSpendCents ?? null,
      adStatus: adAccount?.status ?? null,
      camp1SpendCents: camp1?.spendCents ?? null,
      liConnected: liConn !== undefined && liConn.status !== "disconnected",
      liImpressions: liRow?.impressions ?? null,
      liLikes: liRow?.likes ?? null,
      liSnapshotCount,
      maxConcurrentAdFetches: app.platform.maxConcurrentAdFetches,
      maxConcurrentLiFetches: app.platform.maxConcurrentLiFetches,
      organicKeys: Object.keys(analytics?.organicPosts ?? {}).toSorted(),
      paidKeys: Object.keys(analytics?.paidCampaigns ?? {}).toSorted(),
      socialFault: app.platform.socialFault,
      syncHeld: app.platform.heldFiber !== null,
      xConnected: xConn !== undefined && xConn.status !== "disconnected",
      xDomainOptIn: xConn?.xAnalyticsOptIn ?? false,
      xFetchCalls: app.platform.xFetchCalls,
      xImpressions: xRow?.impressions ?? null,
      xLikes: xRow?.likes ?? null,
      xSnapshotCount,
      xVaultOptIn: xVaultRow !== null ? xVaultRow.xAnalyticsOptIn : null,
    };
  });

const runOnApp = <A>(
  app: SyncApp,
  label: string,
  effect: Effect.Effect<A, never, SyncAppServices>,
): Promise<A> =>
  app.scheduler.run(
    effect.pipe(Effect.provideContext(Context.merge(app.services, app.scheduler.runtime.context))),
    { label },
  );

const syncHost = host<SyncApp, Act, typeof ReplySchema.Type, Snap>({
  act: (app, action) =>
    Match.value(action).pipe(
      Match.when({ op: "syncWorkspace" }, (a) =>
        runOnApp(
          app,
          `syncWorkspace:${a.worker}`,
          Effect.gen(function* () {
            const summary = yield* app.plantUnserializedBug
              ? syncWorkspaceMetricsUnserialized({ workspaceId: WS_ID })
              : syncWorkspaceMetricsOnce({ workspaceId: WS_ID });
            yield* refreshSnapshot(app);

            return {
              adAccountsSpendSynced: summary.adAccountsSpendSynced,
              kind: "sync" as const,
              organicPostsSynced: summary.organicPostsSynced,
              paidCampaignRowsSynced: summary.paidCampaignRowsSynced,
              workspacesScanned: 1,
              xAccountsSkippedOptOut: summary.xAccountsSkippedOptOut,
            };
          }),
        ),
      ),
      Match.when({ op: "syncAll" }, () =>
        runOnApp(
          app,
          "syncAll",
          Effect.gen(function* () {
            const summary = yield* app.plantUnserializedBug
              ? syncWorkspaceMetricsUnserialized({ workspaceId: WS_ID }).pipe(
                  Effect.map((s) => ({ ...s, workspacesScanned: 1 })),
                )
              : runMetricsSyncAllWorkspacesOnce();
            yield* refreshSnapshot(app);

            return {
              adAccountsSpendSynced: summary.adAccountsSpendSynced,
              kind: "sync" as const,
              organicPostsSynced: summary.organicPostsSynced,
              paidCampaignRowsSynced: summary.paidCampaignRowsSynced,
              workspacesScanned: summary.workspacesScanned,
              xAccountsSkippedOptOut: summary.xAccountsSkippedOptOut,
            };
          }),
        ),
      ),
      Match.when({ op: "startHeldSync" }, () =>
        runOnApp(
          app,
          "startHeldSync",
          Effect.gen(function* () {
            if (app.platform.heldFiber !== null) {
              yield* refreshSnapshot(app);

              return { kind: "mutated" as const, op: "startHeldSync" };
            }

            const gate = yield* Deferred.make<void>();
            let finished = false;
            const sweepEffect = (
              app.plantUnserializedBug
                ? syncWorkspaceMetricsUnserialized({ workspaceId: WS_ID })
                : syncWorkspaceMetricsOnce({ workspaceId: WS_ID })
            ).pipe(
              Effect.provideService(HeldFetchGate, gate),
              Effect.ensuring(
                Effect.sync(() => {
                  finished = true;
                }),
              ),
            );

            const fiber = yield* Effect.forkDetach(sweepEffect);
            // Let the forked sweep enter fetchNativePosts / fetchCampaignSnapshots and park on gate.
            for (let i = 0; i < 8; i += 1) {
              yield* Effect.yieldNow;
            }

            if (!finished) {
              app.platform.heldGate = gate;
              app.platform.heldFiber = fiber;
            }

            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: "startHeldSync" };
          }),
        ),
      ),
      Match.when({ op: "releaseHeldSync" }, () =>
        runOnApp(
          app,
          "releaseHeldSync",
          Effect.gen(function* () {
            const gate = app.platform.heldGate;
            const fiber = app.platform.heldFiber;
            if (gate === null || fiber === null) {
              yield* refreshSnapshot(app);

              return { kind: "mutated" as const, op: "releaseHeldSync" };
            }

            app.platform.heldGate = null;
            app.platform.heldFiber = null;
            yield* Deferred.succeed(gate, undefined);
            const exit = yield* Fiber.await(fiber);
            yield* refreshSnapshot(app);

            if (Exit.isSuccess(exit)) {
              const summary = exit.value;

              return {
                adAccountsSpendSynced: summary.adAccountsSpendSynced,
                kind: "sync" as const,
                organicPostsSynced: summary.organicPostsSynced,
                paidCampaignRowsSynced: summary.paidCampaignRowsSynced,
                workspacesScanned: 1,
                xAccountsSkippedOptOut: summary.xAccountsSkippedOptOut,
              };
            }

            return { kind: "mutated" as const, op: "releaseHeldSync" };
          }),
        ),
      ),
      Match.when({ op: "advanceMetrics" }, (a) =>
        runOnApp(
          app,
          "advanceMetrics",
          Effect.gen(function* () {
            app.scheduler.runtime.advanceClockByMs(60_000);
            app.platform.liImpressions += a.organicBump * 10;
            app.platform.liLikes += a.organicBump;
            app.platform.liClicks += a.organicBump;
            app.platform.xImpressions += a.organicBump * 5;
            app.platform.xLikes += a.organicBump;
            app.platform.camp1SpendCents += a.adSpendBumpCents;
            app.platform.camp1Impressions += a.organicBump * 20;
            app.platform.camp1Clicks += a.organicBump * 2;
            yield* Effect.yieldNow;
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "setSocialFault" }, (a) =>
        runOnApp(
          app,
          "setSocialFault",
          Effect.gen(function* () {
            app.platform.socialFault = a.mode;
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "setAdFault" }, (a) =>
        runOnApp(
          app,
          "setAdFault",
          Effect.gen(function* () {
            app.platform.adFault = a.mode;
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "toggleXOptIn" }, (a) =>
        runOnApp(
          app,
          "toggleXOptIn",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;

            yield* peal
              .SetXAnalyticsOptIn(
                new SetXAnalyticsOptIn({
                  enabled: a.enabled,
                  socialAccountId: SOC_X_ID,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;

            if (a.syncVault) {
              yield* vault.updateXAnalyticsOptIn(WS_ID, SOC_X_ID, a.enabled).pipe(Effect.ignore);
            }

            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "disconnectSocial" }, (a) =>
        runOnApp(
          app,
          `disconnectSocial:${a.account}`,
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;
            const accountId = a.account === "soc_li" ? SOC_LI_ID : SOC_X_ID;

            yield* peal
              .DisconnectSocialAccount(
                new DisconnectSocialAccount({
                  socialAccountId: accountId,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault.deleteCredential(WS_ID, accountId).pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "reconnectSocial" }, (a) =>
        runOnApp(
          app,
          `reconnectSocial:${a.account}`,
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;
            const isLi = a.account === "soc_li";
            const accountId = isLi ? SOC_LI_ID : SOC_X_ID;

            yield* peal
              .ConnectSocialAccount(
                new ConnectSocialAccount({
                  displayName: isLi ? "Tear LinkedIn" : "Tear X",
                  externalAccountId: isLi ? "li_ext_acct" : "x_ext_acct",
                  handle: isLi ? "@tear_li" : "@tear_x",
                  loginKind: null,
                  platform: isLi ? "linkedin" : "x",
                  socialAccountId: accountId,
                  tokenExpiresAt: null,
                  vaultRef: `vault/${a.account}`,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault
              .storeSocialCredential({
                accountRefId: accountId,
                credentials: {
                  accessToken: Redacted.make(`${a.account}_token`),
                  externalAccountId: isLi ? "li_ext_acct" : "x_ext_acct",
                  handle: isLi ? "@tear_li" : "@tear_x",
                },
                expiresAtMs: null,
                platform: isLi ? "linkedin" : "x",
                refreshToken: null,
                scopes: isLi ? "r_member_social" : "tweet.read",
                workspaceId: WS_ID,
                xAnalyticsOptIn: false,
              })
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "disconnectAd" }, (a) =>
        runOnApp(
          app,
          "disconnectAd",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;

            yield* peal
              .DisconnectAdAccount(
                new DisconnectAdAccount({
                  adAccountId: AD_META_ID,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault.deleteCredential(WS_ID, AD_META_ID).pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "reconnectAd" }, (a) =>
        runOnApp(
          app,
          "reconnectAd",
          Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const vault = yield* TokenVault;

            yield* peal
              .ConnectAdAccount(
                new ConnectAdAccount({
                  adAccountId: AD_META_ID,
                  currency: "USD",
                  defaultAttributionWindow: "1d_view_7d_click",
                  displayName: "Tear Meta Ads",
                  externalAccountId: "act_tear_1",
                  network: "meta",
                  vaultRef: "vault/meta/1",
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* peal
              .ConfigureAdAccountWrites(
                new ConfigureAdAccountWrites({
                  adAccountId: AD_META_ID,
                  dailyBudgetCapCents: 100_000,
                  enableWrites: true,
                  monthlySpendCeilingCents: 500_000,
                  workspaceId: WS_ID,
                }),
                { headers: app.ownerHeaders },
              )
              .pipe(Effect.ignore);
            yield* app.runtimeControl.drain;
            yield* vault
              .storeAdCredential({
                accountRefId: AD_META_ID,
                credentials: {
                  accessToken: Redacted.make("meta_ads_token"),
                  currency: "USD",
                  externalAccountId: "act_tear_1",
                },
                expiresAtMs: null,
                network: "meta",
                refreshToken: null,
                workspaceId: WS_ID,
              })
              .pipe(Effect.ignore);
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.when({ op: "pruneSnapshots" }, (a) =>
        runOnApp(
          app,
          "pruneSnapshots",
          Effect.gen(function* () {
            yield* runScheduledJobRetentionOnce();
            yield* refreshSnapshot(app);

            return { kind: "mutated" as const, op: a.op };
          }),
        ),
      ),
      Match.exhaustive,
    ),
  close: async (app) => {
    const gate = app.platform.heldGate;
    app.platform.heldGate = null;
    app.platform.heldFiber = null;
    if (gate !== null) {
      await Effect.runPromise(Deferred.succeed(gate, undefined));
    }
    await Effect.runPromise(Scope.close(app.scope, Exit.void));
    app.scheduler.teardown();
  },
  observe: (app) => app.snapshot,
  open: async (ctx) => {
    const scheduler = new EffectHostScheduler({
      autoAdvance: false,
      maxOpsBeforeYield: 2048,
      runtime: {
        epochMillis: BASE_EPOCH_MS,
        seedWallClockAndCrypto: true,
      },
      seed: ctx.seed,
    });

    const platform: ExternalPlatformState = {
      activeAdFetches: 0,
      activeLiFetches: 0,
      adFault: "ok",
      camp1Clicks: 40,
      camp1Impressions: 1_000,
      camp1SpendCents: 10_000,
      heldFiber: null,
      heldGate: null,
      liClicks: 12,
      liImpressions: 100,
      liLikes: 10,
      maxConcurrentAdFetches: 0,
      maxConcurrentLiFetches: 0,
      socialFault: "ok",
      xFetchCalls: 0,
      xImpressions: 50,
      xLikes: 5,
    };

    const nowMs = () => BASE_EPOCH_MS + Number(scheduler.runtime.nowNs() / 1_000_000n);
    const runtimeHarness = makePealRuntimeInMemory({ manual: true, now: nowMs });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const baseInfra = Layer.mergeAll(
      ServerConfigTest(),
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      makeFakeSocialRegistryLayer(platform),
      makeFakeAdRegistryLayer(platform),
    );
    const vaultRaw = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const vaultLayer = wrapLocalIoVault(scheduler).pipe(Layer.provide(vaultRaw));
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
      runtimeHarness.layer.pipe(Layer.provide(externals)),
    ).pipe(Layer.provideMerge(Layer.succeed(Clock.Clock, scheduler.runtime.clock)));

    const scope = await Effect.runPromise(Scope.make());
    const services = await Effect.runPromise(Layer.buildWithScope(fullLayer, scope));
    const ownerHeaders = Headers.fromInput({ authorization: "Bearer tok_owner" });
    const personHeaders = Headers.fromInput({ authorization: "Bearer tok_person" });

    const app: SyncApp = {
      ownerHeaders,
      plantUnserializedBug: ctx.bug === PLANTED_BUG_NAME,
      platform,
      runtimeControl: runtimeHarness.control,
      scheduler,
      scope,
      services,
      snapshot: initialSnap(),
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* AuthService;
        const store = yield* OperationalStore;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;

        yield* store.upsertMembership({
          email: "owner@tear.example",
          mfaEnabled: true,
          name: "Tear Owner",
          role: "owner",
          userId: OWNER_ID,
          workspaceId: WS_ID,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: "tok_person",
          userId: OWNER_ID,
        });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: "tok_owner",
          userId: OWNER_ID,
          workspaceId: WS_ID,
        });

        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Tear Sync Workspace",
            ownerId: OWNER_ID,
            slug: "tear-sync",
            timeZone: TimeZone.make("UTC"),
            workspaceId: WS_ID,
          }),
          { headers: personHeaders },
        );
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Tear LinkedIn",
            externalAccountId: "li_ext_acct",
            handle: "@tear_li",
            loginKind: null,
            platform: "linkedin",
            socialAccountId: SOC_LI_ID,
            tokenExpiresAt: DateTime.makeUnsafe(BASE_EPOCH_MS + 86_400_000),
            vaultRef: "vault/soc_li",
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.ConnectSocialAccount(
          new ConnectSocialAccount({
            displayName: "Tear X",
            externalAccountId: "x_ext_acct",
            handle: "@tear_x",
            loginKind: null,
            platform: "x",
            socialAccountId: SOC_X_ID,
            tokenExpiresAt: null,
            vaultRef: "vault/soc_x",
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: AD_META_ID,
            currency: "USD",
            defaultAttributionWindow: "1d_view_7d_click",
            displayName: "Tear Meta Ads",
            externalAccountId: "act_tear_1",
            network: "meta",
            vaultRef: "vault/meta/1",
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId: AD_META_ID,
            dailyBudgetCapCents: 100_000,
            enableWrites: true,
            monthlySpendCeilingCents: 500_000,
            workspaceId: WS_ID,
          }),
          { headers: ownerHeaders },
        );

        yield* vault.storeSocialCredential({
          accountRefId: SOC_LI_ID,
          credentials: {
            accessToken: Redacted.make("soc_li_token"),
            externalAccountId: "li_ext_acct",
            handle: "@tear_li",
          },
          expiresAtMs: BASE_EPOCH_MS + 86_400_000,
          platform: "linkedin",
          refreshToken: null,
          scopes: "r_member_social",
          workspaceId: WS_ID,
          xAnalyticsOptIn: false,
        });
        yield* vault.storeSocialCredential({
          accountRefId: SOC_X_ID,
          credentials: {
            accessToken: Redacted.make("soc_x_token"),
            externalAccountId: "x_ext_acct",
            handle: "@tear_x",
          },
          expiresAtMs: null,
          platform: "x",
          refreshToken: null,
          scopes: "tweet.read",
          workspaceId: WS_ID,
          xAnalyticsOptIn: false,
        });
        yield* vault.storeAdCredential({
          accountRefId: AD_META_ID,
          credentials: {
            accessToken: Redacted.make("meta_ads_token"),
            currency: "USD",
            externalAccountId: "act_tear_1",
          },
          expiresAtMs: null,
          network: "meta",
          refreshToken: null,
          workspaceId: WS_ID,
        });

        yield* refreshSnapshot(app);
      }).pipe(Effect.provideContext(services)),
    );

    return app;
  },
  scheduler: (app) => app.scheduler,
});

export default test<Act, State, { readonly sync: typeof syncHost }>({
  act(w, action) {
    if (w.state.lastStep !== w.step) {
      const snap = w.snapshots.sync;
      w.state.lastStep = w.step;
      w.state.prevXFetchCalls = snap.xFetchCalls;
      w.state.prunedInStep = false;
      w.state.xDomainOptInBeforeStep = snap.xDomainOptIn;
      w.state.xBlockedBeforeStep = !snap.xConnected || !snap.xDomainOptIn;
      w.state.xDisconnectedBeforeStep = !snap.xConnected;
      w.state.xImpressionsBeforeStep = snap.xImpressions;
      w.state.xEnabledInStep = false;
      w.state.xReconnectedInStep = false;
      w.state.liDisconnectedBeforeStep = !snap.liConnected;
      w.state.liImpressionsBeforeStep = snap.liImpressions;
      w.state.liReconnectedInStep = false;
      w.state.adDisconnectedBeforeStep = snap.adStatus === "disconnected";
      w.state.adDisconnectedInStep = false;
      w.state.camp1SpendBeforeStep = snap.camp1SpendCents;
      w.state.adReconnectedInStep = false;
      w.state.adFaultBeforeStep = snap.adFault;
      w.state.adSetOkInStep = false;
      w.state.syncHeldBeforeStep = snap.syncHeld;
      w.state.releasedHeldInStep = false;
    }

    if (action.op === "toggleXOptIn" && action.enabled) {
      w.state.xEnabledInStep = true;
    }
    if (action.op === "reconnectSocial" && action.account === "soc_li") {
      w.state.liReconnectedInStep = true;
    }
    if (action.op === "reconnectSocial" && action.account === "soc_x") {
      w.state.xReconnectedInStep = true;
    }
    if (action.op === "pruneSnapshots") {
      w.state.prunedInStep = true;
    }
    if (action.op === "disconnectAd") {
      w.state.adDisconnectedInStep = true;
    }
    if (action.op === "reconnectAd") {
      w.state.adReconnectedInStep = true;
    }
    if (action.op === "setAdFault" && action.mode === "ok") {
      w.state.adSetOkInStep = true;
    }
    if (action.op === "releaseHeldSync") {
      w.state.releasedHeldInStep = true;
    }

    w.hosts.sync.send(action);
  },
  bug: PLANTED_BUG_NAME,
  check(w) {
    const snap = w.snapshots.sync;

    if (snap.liImpressions !== null) {
      assert(
        snap.liImpressions >= w.state.highLiImpressions,
        "organic-li-impressions-monotonic",
        `LinkedIn impressions regressed from ${String(w.state.highLiImpressions)} to ${String(snap.liImpressions)}`,
      );
    }

    if (snap.liLikes !== null) {
      assert(
        snap.liLikes >= w.state.highLiLikes,
        "organic-li-likes-monotonic",
        `LinkedIn likes regressed from ${String(w.state.highLiLikes)} to ${String(snap.liLikes)}`,
      );
    }

    if (snap.xImpressions !== null) {
      assert(
        snap.xImpressions >= w.state.highXImpressions,
        "organic-x-impressions-monotonic",
        `X impressions regressed from ${String(w.state.highXImpressions)} to ${String(snap.xImpressions)}`,
      );
    }

    if (snap.xLikes !== null) {
      assert(
        snap.xLikes >= w.state.highXLikes,
        "organic-x-likes-monotonic",
        `X likes regressed from ${String(w.state.highXLikes)} to ${String(snap.xLikes)}`,
      );
    }

    if (snap.camp1SpendCents !== null) {
      assert(
        snap.camp1SpendCents >= w.state.highCamp1SpendCents,
        "paid-campaign-spend-monotonic",
        `Campaign spend regressed from ${String(w.state.highCamp1SpendCents)} to ${String(snap.camp1SpendCents)}`,
      );
    }

    if (snap.adMonthSpendCents !== null) {
      assert(
        snap.adMonthSpendCents >= w.state.highMonthSpendCents,
        "ad-account-month-spend-monotonic",
        `Authoritative AdAccount month spend regressed from ${String(w.state.highMonthSpendCents)} to ${String(snap.adMonthSpendCents)}`,
      );

      if (snap.camp1SpendCents !== null && snap.adStatus !== "disconnected") {
        assert(
          snap.adMonthSpendCents >= snap.camp1SpendCents,
          "ad-month-spend-covers-campaign-spend",
          `Authoritative AdAccount month spend (${String(snap.adMonthSpendCents)}) dropped below synced campaign spend (${String(snap.camp1SpendCents)})`,
        );
      }
    }

    for (const key of snap.organicKeys) {
      assert(
        !key.includes("camp_"),
        "organic-map-excludes-paid-campaigns",
        `Paid campaign key leaked into organicPosts: ${key}`,
      );
    }

    for (const key of snap.paidKeys) {
      assert(
        !key.includes("ext_"),
        "paid-map-excludes-organic-posts",
        `Organic post key leaked into paidCampaigns: ${key}`,
      );
    }

    assert(
      snap.organicKeys.length <= 2,
      "organic-post-metrics-deduped",
      `Expected at most 2 deduped organic post keys, got ${String(snap.organicKeys.length)}`,
    );
    assert(
      snap.paidKeys.length <= 1,
      "paid-campaign-snapshots-deduped",
      `Expected at most 1 deduped paid campaign key, got ${String(snap.paidKeys.length)}`,
    );

    if (!w.state.xDomainOptInBeforeStep && !w.state.xEnabledInStep) {
      expect(snap.xFetchCalls, "x-opt-out-blocks-paid-fetch").toEqual(w.state.prevXFetchCalls);
    }

    if (w.state.liDisconnectedBeforeStep && !w.state.liReconnectedInStep) {
      if (w.state.prunedInStep) {
        expect(snap.liSnapshotCount, "disconnected-li-no-snapshots-survive-prune").toEqual(0);
        expect(snap.liImpressions, "disconnected-li-no-domain-metrics-survive-prune").toEqual(null);
      } else {
        expect(snap.liImpressions, "disconnected-li-no-post-disconnect-metrics").toEqual(
          w.state.liImpressionsBeforeStep,
        );
      }
    }

    if (w.state.xDisconnectedBeforeStep && !w.state.xReconnectedInStep && w.state.prunedInStep) {
      expect(snap.xSnapshotCount, "disconnected-x-no-snapshots-survive-prune").toEqual(0);
      expect(snap.xImpressions, "disconnected-x-no-domain-metrics-survive-prune").toEqual(null);
    }

    if (w.state.xBlockedBeforeStep && !w.state.xEnabledInStep) {
      if (w.state.prunedInStep) {
        expect(snap.xImpressions, "blocked-x-no-domain-metrics-survive-prune").toEqual(null);
      } else {
        expect(snap.xImpressions, "blocked-x-no-post-optout-metrics").toEqual(
          w.state.xImpressionsBeforeStep,
        );
      }
    }

    if (w.state.adDisconnectedBeforeStep && !w.state.adReconnectedInStep) {
      if (w.state.prunedInStep) {
        expect(snap.camp1SpendCents, "disconnected-ad-no-campaign-metrics-survive-prune").toEqual(
          null,
        );
        expect(snap.adMonthSpendCents, "disconnected-ad-month-spend-scrubbed-on-prune").toEqual(0);
      } else {
        expect(snap.camp1SpendCents, "disconnected-ad-no-post-disconnect-campaign-write").toEqual(
          w.state.camp1SpendBeforeStep,
        );
      }
    }

    assert(
      snap.maxConcurrentLiFetches <= 1,
      "no-concurrent-duplicate-social-fetches",
      `Overlapping social fetches ran concurrently for the same workspace (${String(snap.maxConcurrentLiFetches)})`,
    );

    assert(
      snap.maxConcurrentAdFetches <= 1,
      "no-concurrent-duplicate-ad-fetches",
      `Overlapping ad fetches ran concurrently for the same workspace (${String(snap.maxConcurrentAdFetches)})`,
    );
  },
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.sync;
    const list: Choice<Act>[] = [
      choice<Act>({ adSpendBumpCents: 2_500, op: "advanceMetrics", organicBump: 5 }, 3),
      choice<Act>({ mode: "ok", op: "setSocialFault" }),
      choice<Act>({ mode: "rate_limited", op: "setSocialFault" }),
      choice<Act>({ mode: "network_error", op: "setSocialFault" }),
      choice<Act>({ mode: "ok", op: "setAdFault" }, 2),
      choice<Act>({ mode: "rate_limited", op: "setAdFault" }),
      choice<Act>({ mode: "outage_503", op: "setAdFault" }),
      choice<Act>({ op: "pruneSnapshots" }, 3),
    ];

    if (snap.syncHeld) {
      list.push(choice<Act>({ op: "releaseHeldSync" }, 4));
    } else {
      list.push(choice<Act>({ op: "syncWorkspace", worker: "w1" }, 3));
      list.push(choice<Act>({ op: "syncWorkspace", worker: "w2" }, 3));
      list.push(choice<Act>({ op: "syncAll" }, 2));
      if (
        snap.socialFault === "ok" &&
        snap.adFault === "ok" &&
        (snap.liConnected || snap.xDomainOptIn || snap.adStatus !== "disconnected")
      ) {
        list.push(choice<Act>({ op: "startHeldSync" }, 3));
      }
    }

    if (snap.liConnected) {
      list.push(choice<Act>({ account: "soc_li", op: "disconnectSocial" }, 2));
    } else {
      list.push(choice<Act>({ account: "soc_li", op: "reconnectSocial" }, 2));
    }

    if (snap.xConnected) {
      list.push(choice<Act>({ account: "soc_x", op: "disconnectSocial" }));
      list.push(
        choice<Act>({ enabled: !snap.xDomainOptIn, op: "toggleXOptIn", syncVault: false }, 2),
      );
      list.push(
        choice<Act>({ enabled: !snap.xDomainOptIn, op: "toggleXOptIn", syncVault: true }, 2),
      );
    } else {
      list.push(choice<Act>({ account: "soc_x", op: "reconnectSocial" }, 2));
    }

    if (snap.adStatus === "disconnected") {
      list.push(choice<Act>({ op: "reconnectAd" }, 2));
    } else {
      list.push(choice<Act>({ op: "disconnectAd" }, 2));
    }

    return list;
  },
  concurrency: 3,
  hosts: { sync: syncHost },
  id: "metrics-sync-worker-concurrency",
  maxSteps: 16,
  reply(w, sent, rawReply) {
    const decoded = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(decoded)) {
      return;
    }

    const reply = decoded.value;
    const snap = w.snapshots.sync;

    if (snap.liImpressions !== null && snap.liImpressions > w.state.highLiImpressions) {
      w.state.highLiImpressions = snap.liImpressions;
    }
    if (snap.liLikes !== null && snap.liLikes > w.state.highLiLikes) {
      w.state.highLiLikes = snap.liLikes;
    }
    if (snap.xImpressions !== null && snap.xImpressions > w.state.highXImpressions) {
      w.state.highXImpressions = snap.xImpressions;
    }
    if (snap.xLikes !== null && snap.xLikes > w.state.highXLikes) {
      w.state.highXLikes = snap.xLikes;
    }
    if (snap.camp1SpendCents !== null && snap.camp1SpendCents > w.state.highCamp1SpendCents) {
      w.state.highCamp1SpendCents = snap.camp1SpendCents;
    }
    if (
      sent.action.op === "pruneSnapshots" &&
      (w.state.adDisconnectedBeforeStep || w.state.adDisconnectedInStep) &&
      snap.adMonthSpendCents === 0
    ) {
      w.state.highMonthSpendCents = 0;
    }

    if (snap.adMonthSpendCents !== null && snap.adMonthSpendCents > w.state.highMonthSpendCents) {
      w.state.highMonthSpendCents = snap.adMonthSpendCents;
    }

    if (reply.kind === "sync") {
      if (w.state.adDisconnectedBeforeStep && !w.state.adReconnectedInStep) {
        expect(reply.adAccountsSpendSynced, "disconnected-ad-never-counted-synced").toEqual(0);
      }

      if (
        w.state.adFaultBeforeStep !== "ok" &&
        !w.state.adSetOkInStep &&
        sent.action.op !== "releaseHeldSync"
      ) {
        expect(reply.adAccountsSpendSynced, "ad-outage-never-reports-spend-synced").toEqual(0);
      }

      if (
        w.state.syncHeldBeforeStep &&
        !w.state.releasedHeldInStep &&
        (sent.action.op === "syncWorkspace" || sent.action.op === "syncAll")
      ) {
        assert(
          reply.organicPostsSynced === 0 &&
            reply.paidCampaignRowsSynced === 0 &&
            reply.adAccountsSpendSynced === 0,
          "busy-workspace-sync-skips-cleanly",
          `Concurrent ${sent.action.op} did not skip while workspace sync was already held in flight`,
        );
      }
    }
  },
  state: () => ({
    adDisconnectedBeforeStep: false,
    adDisconnectedInStep: false,
    adFaultBeforeStep: "ok",
    adReconnectedInStep: false,
    adSetOkInStep: false,
    camp1SpendBeforeStep: null,
    highCamp1SpendCents: 0,
    highLiImpressions: 0,
    highLiLikes: 0,
    highMonthSpendCents: 0,
    highXImpressions: 0,
    highXLikes: 0,
    lastStep: -1,
    liDisconnectedBeforeStep: false,
    liImpressionsBeforeStep: null,
    liReconnectedInStep: false,
    prevXFetchCalls: 0,
    prunedInStep: false,
    releasedHeldInStep: false,
    syncHeldBeforeStep: false,
    xBlockedBeforeStep: true,
    xDisconnectedBeforeStep: false,
    xDomainOptInBeforeStep: false,
    xEnabledInStep: false,
    xImpressionsBeforeStep: null,
    xReconnectedInStep: false,
  }),
});
