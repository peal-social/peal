import { describe, expect, test } from "bun:test";
import type { RunningDailyBudget } from "@peal/domain";
import { ConfigureAdAccountWrites, ConnectAdAccount, PealApi } from "@peal/domain";
import { AdAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type { AdNetworkAdapter } from "../src/adapters/ads/AdAdapter.ts";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
import { SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";

const workspaceId = WorkspaceId.make("ws_running_budgets");
const adAccountId = AdAccountId.make("ad_running");
const headers = { authorization: "Bearer sess_running" };

const unused = Effect.fail(
  new AdAdapterError({ kind: "unknown", network: "meta", reason: "unused" }),
);

const running = (
  dailyBudgetCents: number,
): Effect.Effect<readonly RunningDailyBudget[], AdAdapterError> =>
  Effect.succeed([{ dailyBudgetCents, targetRef: "camp_running" }]);

const makeWorld = () => {
  const network = {
    campaigns: Effect.succeed([]) as ReturnType<AdNetworkAdapter["fetchCampaignSnapshots"]>,
    monthSpend: Effect.succeed(0) as Effect.Effect<number, AdAdapterError>,
    runningBudgets: running(80_000),
  };
  const runtime = makePealRuntimeInMemory({ manual: true });
  const base = Layer.mergeAll(
    AuthServiceMemory,
    OperationalStoreMemory,
    PlatformStoreMemory,
    MailerMemory,
    PostHogServiceMemory,
    PublicHttpFake(() => ({ body: "{}", status: 200 })),
    ServerConfigTest({}),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(base));
  const adapter: AdNetworkAdapter = {
    applyAndVerify: () => unused,
    fetchRunningBudgets: () => Effect.suspend(() => network.runningBudgets),
    fetchCampaignSnapshots: () => Effect.suspend(() => network.campaigns),
    fetchMonthSpend: () => Effect.suspend(() => network.monthSpend),
    network: "meta",
    readCampaignBudget: () => unused,
    rollbackChange: () => unused,
  };
  const layer = Layer.mergeAll(
    base,
    externals,
    TokenVaultLive.pipe(Layer.provide(base)),
    SocialAdapterRegistryLive.pipe(Layer.provide(base)),
    Layer.succeed(AdAdapterRegistry, { get: () => adapter }),
    runtime.layer.pipe(Layer.provide(externals)),
  );

  const connect = Effect.gen(function* () {
    const auth = yield* AuthService;
    const vault = yield* TokenVault;
    const peal = yield* PealApi.Client;
    yield* auth.registerSession({
      email: "owner@peal.example",
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: "sess_running",
      userId: UserId.make("usr_running"),
      workspaceId,
    });
    yield* peal.ConnectAdAccount(
      new ConnectAdAccount({
        adAccountId,
        currency: "USD",
        defaultAttributionWindow: "7d_click",
        displayName: "Synthetic Ads",
        externalAccountId: "act_running",
        network: "meta",
        vaultRef: "vault:ad_running",
        workspaceId,
      }),
      { headers },
    );
    yield* vault.storeAdCredential({
      accountRefId: adAccountId,
      credentials: {
        accessToken: Redacted.make("synthetic"),
        currency: "USD",
        externalAccountId: "act_running",
      },
      expiresAtMs: null,
      network: "meta",
      refreshToken: null,
      workspaceId,
    });
    yield* runtime.control.drain;
  });

  /** One sweep of the metrics worker, and the ad account as the workspace then sees it. */
  const syncAndRead = Effect.gen(function* () {
    yield* syncWorkspaceMetricsOnce({ workspaceId });
    yield* runtime.control.drain;
    const peal = yield* PealApi.Client;
    const ads = yield* peal.WorkspaceAds.get(workspaceId, { headers });

    return ads?.accounts[adAccountId];
  });

  return { connect, layer, network, syncAndRead };
};

describe("metrics sync of ad accounts", () => {
  test("counts the budgets that already run, and keeps the last total when they can't be read", async () => {
    const world = makeWorld();
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* world.connect;
        expect((yield* world.syncAndRead)?.committedDailyBudgetCents).toBe(80_000);

        world.network.runningBudgets = unused;
        expect((yield* world.syncAndRead)?.committedDailyBudgetCents).toBe(80_000);

        world.network.runningBudgets = running(30_000);
        expect((yield* world.syncAndRead)?.committedDailyBudgetCents).toBe(30_000);
      }).pipe(Effect.provide(world.layer)),
    );
  });

  test("counts all the account spent this month, not only what the listed campaigns did", async () => {
    const world = makeWorld();
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* world.connect;
        world.network.monthSpend = Effect.succeed(500_000);
        expect((yield* world.syncAndRead)?.currentMonthSpendCents).toBe(500_000);

        world.network.monthSpend = unused;
        expect((yield* world.syncAndRead)?.currentMonthSpendCents).toBe(500_000);
      }).pipe(Effect.provide(world.layer)),
    );
  });

  test("hands limits saved before the ad account enforced them to it, once", async () => {
    const world = makeWorld();
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* PlatformStore;
        const peal = yield* PealApi.Client;
        yield* world.connect;
        yield* store.upsertAdAccountSafety(workspaceId, {
          adAccountId,
          currency: "USD",
          dailyBudgetCapMinorUnits: 5000,
          enableWrites: false,
          learningPhaseWarnDeltaPct: 20,
          max24hBudgetDeltaPct: 15,
          maxCampaignsCreatedPer24h: 3,
          monthlySpendCeilingMinorUnits: 50_000,
          status: "connectedReadOnly",
        });

        // Even when nothing can be read from the network.
        world.network.campaigns = unused;
        const adopted = yield* world.syncAndRead;
        expect(adopted?.changeLimits).toMatchObject({
          max24hBudgetDeltaPct: 15,
          maxCampaignsCreatedPer24h: 3,
        });
        // Only the change limits move: the account stays read-only with its caps at zero.
        expect(adopted?.status).toBe("connectedReadOnly");
        expect(adopted?.ceiling.dailyBudgetCapCents).toBe(0);

        yield* peal.ConfigureAdAccountWrites(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: 5000,
            enableWrites: true,
            max24hBudgetDeltaPct: 25,
            monthlySpendCeilingCents: 50_000,
            workspaceId,
          }),
          { headers },
        );
        expect((yield* world.syncAndRead)?.changeLimits).toMatchObject({
          max24hBudgetDeltaPct: 25,
          maxCampaignsCreatedPer24h: 3,
        });
      }).pipe(Effect.provide(world.layer)),
    );
  });
});
