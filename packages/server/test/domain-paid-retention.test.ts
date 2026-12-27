import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  AdAccount,
  AdCampaignSnapshot,
  ConnectAdAccount,
  CreateWorkspace,
  DisconnectAdAccount,
  PealApi,
  RecordPaidCampaignSnapshot,
  SyncAdAccountMonthSpend,
  adCampaignSnapshotKey,
  workspacePaidCampaignKey,
} from "@peal/domain";
import type { AdNetwork } from "@peal/shared/Ads";
import { AdAccountId, AdCampaignId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterError, AdAdapterRegistry } from "../src/adapters/ads/AdAdapter.ts";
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
import { PlatformStore, PlatformStoreMemory } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { pruneDomainPaidDataOnce } from "../src/workers/DomainPaidRetention.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";

const makeLogCapture = () => {
  const entries: {
    readonly annotations: Readonly<Record<string, string>>;
    readonly level: string;
    readonly message: string;
  }[] = [];

  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      normalized[key] = String(value);
    }
    entries.push({
      annotations: normalized,
      level: logLevel,
      message: Array.isArray(message) ? message.map(String).join(" ") : String(message),
    });
  });

  return { entries, layer: Logger.layer([logger]) };
};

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

const makePaidRetentionHarness = () =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    yield* TestClock.setTime(Date.UTC(2026, 11, 22, 12, 0, 0));

    const runtime = makePealRuntimeInMemory({ manual: true });
    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const adExec = makeAdExecutorMemory();

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({ apiUrl: "https://api.peal.example", appUrl: "https://app.peal.example" }),
      OperationalStoreMemory,
      PlatformStoreMemory,
      MailerMemory,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
      StubSocialRegistry,
      StubAdRegistry,
      Layer.succeed(Clock.Clock, clock),
    );
    const infraWithVault = TokenVaultLive.pipe(Layer.provideMerge(baseInfra));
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

    const { adAccounts, auth, campaignSnapshots, opStore, peal, platformStore, vault } =
      yield* Effect.gen(function* () {
        const auth = yield* AuthService;
        const opStore = yield* OperationalStore;
        const platformStore = yield* PlatformStore;
        const vault = yield* TokenVault;
        const peal = yield* PealApi.Client;
        const campaignSnapshots = yield* AdCampaignSnapshot;
        const adAccounts = yield* AdAccount;

        return { adAccounts, auth, campaignSnapshots, opStore, peal, platformStore, vault };
      }).pipe(Effect.provide(sharedLayer));

    const workspaceId = WorkspaceId.make("ws_paid_ret_1");
    const otherWorkspaceId = WorkspaceId.make("ws_paid_ret_2");
    const ownerId = UserId.make("usr_paid_ret_owner");
    const otherOwnerId = UserId.make("usr_paid_ret_other");

    const createWs = (
      wsId: WorkspaceId,
      {
        slug,
        tokenPrefix,
        userId,
      }: { readonly slug: string; readonly tokenPrefix: string; readonly userId: UserId },
    ) =>
      Effect.gen(function* () {
        yield* opStore.upsertMembership({
          email: `${slug}@paid-ret.example`,
          mfaEnabled: true,
          name: `Owner ${slug}`,
          role: "owner",
          userId,
          workspaceId: wsId,
        });
        yield* auth.registerSession({ secondFactor: true, token: `${tokenPrefix}_p`, userId });
        yield* auth.registerSession({
          role: "owner",
          secondFactor: true,
          token: `${tokenPrefix}_o`,
          userId,
          workspaceId: wsId,
        });
        const personHeaders = Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_p` });
        const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${tokenPrefix}_o` });
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: `Workspace ${slug}`,
            ownerId: userId,
            slug,
            timeZone: TimeZone.make("UTC"),
            workspaceId: wsId,
          }),
          { headers: personHeaders },
        );
        yield* runtime.control.drain;

        return ownerHeaders;
      });

    const ownerHeaders = yield* createWs(workspaceId, {
      slug: "paid-ret-1",
      tokenPrefix: "tok_pr1",
      userId: ownerId,
    });
    const otherOwnerHeaders = yield* createWs(otherWorkspaceId, {
      slug: "paid-ret-2",
      tokenPrefix: "tok_pr2",
      userId: otherOwnerId,
    });
    const sysHeaders = yield* auth.internalSystemHeaders("paid-retention-test");

    const seedAdAccount = (input: {
      readonly adAccountId: AdAccountId;
      readonly campaignId: AdCampaignId;
      readonly displayName: string;
      readonly externalAccountId: string;
      readonly headers: Headers.Headers;
      readonly network: AdNetwork;
      readonly spendCents: number;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        yield* peal.ConnectAdAccount(
          new ConnectAdAccount({
            adAccountId: input.adAccountId,
            currency: "USD",
            defaultAttributionWindow: "7d_click",
            displayName: input.displayName,
            externalAccountId: input.externalAccountId,
            network: input.network,
            vaultRef: `vault/${input.adAccountId}`,
            workspaceId: input.workspaceId,
          }),
          { headers: input.headers },
        );
        yield* vault.storeAdCredential({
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
        yield* peal.SyncAdAccountMonthSpend(
          new SyncAdAccountMonthSpend({
            adAccountId: input.adAccountId,
            currency: "USD",
            currentMonthSpendCents: input.spendCents,
            workspaceId: input.workspaceId,
          }),
          { headers: sysHeaders },
        );
        const syncedAtMs = yield* Clock.currentTimeMillis;
        yield* peal.RecordPaidCampaignSnapshot(
          new RecordPaidCampaignSnapshot({
            row: {
              adAccountId: input.adAccountId,
              attributionWindow: "7d_click",
              campaignId: input.campaignId,
              clicks: 42,
              conversionAction: "purchase",
              conversions: 4,
              currency: "USD",
              impressions: 2000,
              linkedPostId: null,
              network: input.network,
              spendCents: input.spendCents,
            },
            syncedAt: DateTime.makeUnsafe(syncedAtMs),
            workspaceId: input.workspaceId,
          }),
          { headers: sysHeaders },
        );
        yield* runtime.control.drain;
      });

    return {
      adAccounts,
      auth,
      campaignSnapshots,
      drain: runtime.control.drain,
      opStore,
      otherOwnerHeaders,
      otherWorkspaceId,
      ownerHeaders,
      peal,
      platformStore,
      seedAdAccount,
      sharedLayer,
      sysHeaders,
      vault,
      workspaceId,
    };
  });

describe("Domain paid data deletion on disconnect (Spec 4D §4)", () => {
  it.effect(
    "purges campaigns and scrubs spend/names/external IDs for disconnected Meta, Google, and TikTok accounts while keeping active accounts and other workspaces untouched",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makePaidRetentionHarness();

          const metaDisc = AdAccountId.make("ad_meta_disc");
          const googleDisc = AdAccountId.make("ad_google_disc");
          const tiktokDisc = AdAccountId.make("ad_tiktok_disc");
          const metaKeep = AdAccountId.make("ad_meta_keep");
          const otherWsAcct = AdAccountId.make("ad_other_ws");

          yield* harness.seedAdAccount({
            adAccountId: metaDisc,
            campaignId: AdCampaignId.make("cmp_meta_disc"),
            displayName: "Secret Meta Brand",
            externalAccountId: "act_meta_disc_1",
            headers: harness.ownerHeaders,
            network: "meta",
            spendCents: 11_000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedAdAccount({
            adAccountId: googleDisc,
            campaignId: AdCampaignId.make("cmp_google_disc"),
            displayName: "Secret Google Brand",
            externalAccountId: "123-456-7890",
            headers: harness.ownerHeaders,
            network: "google",
            spendCents: 22_000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedAdAccount({
            adAccountId: tiktokDisc,
            campaignId: AdCampaignId.make("cmp_tiktok_disc"),
            displayName: "Secret TikTok Brand",
            externalAccountId: "777888999",
            headers: harness.ownerHeaders,
            network: "tiktok",
            spendCents: 33_000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedAdAccount({
            adAccountId: metaKeep,
            campaignId: AdCampaignId.make("cmp_meta_keep"),
            displayName: "Active Meta Account",
            externalAccountId: "act_meta_keep_1",
            headers: harness.ownerHeaders,
            network: "meta",
            spendCents: 44_000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.seedAdAccount({
            adAccountId: otherWsAcct,
            campaignId: AdCampaignId.make("cmp_other_ws"),
            displayName: "Other Workspace Account",
            externalAccountId: "act_other_ws_1",
            headers: harness.otherOwnerHeaders,
            network: "tiktok",
            spendCents: 55_000,
            workspaceId: harness.otherWorkspaceId,
          });

          // Disconnect one account of each network (Meta, Google, TikTok) and delete their tokens
          for (const acctId of [metaDisc, googleDisc, tiktokDisc]) {
            yield* harness.peal.DisconnectAdAccount(
              new DisconnectAdAccount({ adAccountId: acctId, workspaceId: harness.workspaceId }),
              { headers: harness.ownerHeaders },
            );
            yield* harness.vault.deleteCredential(harness.workspaceId, acctId);
          }
          yield* harness.drain;

          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(summary.domainPaidCampaignsPurged).toBe(3);
          expect(summary.disconnectedAdAccountsScrubbed).toBe(3);
          expect(summary.leftoverAdTokensDeleted).toBe(0);

          const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(analytics?.paidCampaigns ?? {})).toEqual([
            workspacePaidCampaignKey(metaKeep, AdCampaignId.make("cmp_meta_keep")),
          ]);

          const ads = yield* harness.peal.WorkspaceAds.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          for (const acctId of [metaDisc, googleDisc, tiktokDisc]) {
            expect(ads?.accounts[acctId]?.status).toBe("disconnected");
            expect(ads?.accounts[acctId]?.displayName).toBe("Disconnected ad account");
            expect(ads?.accounts[acctId]?.currentMonthSpendCents).toBe(0);
            const aggState = yield* harness.adAccounts.get(acctId);
            expect(aggState._tag).toBe("Connected");
            if (aggState._tag === "Connected") {
              expect(aggState.displayName).toBe("Disconnected ad account");
              expect(aggState.externalAccountId).toBe("removed");
              expect(aggState.currency).toBe("USD");
              expect(aggState.currentMonthSpendCents).toBe(0);
            }
          }
          // Active account untouched
          expect(ads?.accounts[metaKeep]?.displayName).toBe("Active Meta Account");
          expect(ads?.accounts[metaKeep]?.currentMonthSpendCents).toBe(44_000);
          const keepAgg = yield* harness.adAccounts.get(metaKeep);
          expect(keepAgg._tag).toBe("Connected");
          if (keepAgg._tag === "Connected") {
            expect(keepAgg.externalAccountId).toBe("act_meta_keep_1");
          }

          // Other workspace untouched
          const otherAnalytics = yield* harness.peal.WorkspaceAnalytics.get(
            harness.otherWorkspaceId,
            {
              headers: harness.otherOwnerHeaders,
            },
          );
          expect(
            otherAnalytics?.paidCampaigns[
              workspacePaidCampaignKey(otherWsAcct, AdCampaignId.make("cmp_other_ws"))
            ]?.spendCents,
          ).toBe(55_000);

          // Second sweep on the next UTC day does NOT re-scrub already-scrubbed accounts
          yield* TestClock.adjust(Duration.hours(25));
          const summaryDay2 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          expect(summaryDay2.domainPaidCampaignsPurged).toBe(0);
          expect(summaryDay2.disconnectedAdAccountsScrubbed).toBe(0);
        }),
      ),
  );

  it.effect(
    "deletes a leftover token for a disconnected account, purges domain paid data, and prunes paid_ad rows in a single retention run",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makePaidRetentionHarness();
          const leftoverId = AdAccountId.make("ad_leftover_tok");
          const campaignId = AdCampaignId.make("cmp_leftover");
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

          yield* harness.seedAdAccount({
            adAccountId: leftoverId,
            campaignId,
            displayName: "Leftover Token Ads",
            externalAccountId: "act_leftover_1",
            headers: harness.ownerHeaders,
            network: "meta",
            spendCents: 9900,
            workspaceId: harness.workspaceId,
          });

          // Seed a daily `paid_ad` snapshot row in PlatformStore
          yield* harness.platformStore.recordAnalyticsSnapshots(harness.workspaceId, [
            {
              adAccountId: leftoverId,
              connectionId: null,
              entityKey: `${leftoverId}:${campaignId}:2026-12-22`,
              payloadJson: JSON.stringify({ spendMinorUnits: 9900 }),
              platformOrNetwork: "meta",
              profileId: null,
              scope: "paid_ad",
              syncedAt: nowIso,
            },
          ]);

          // Disconnect in domain, then simulate a leftover token whose deletion failed during REST disconnect
          yield* harness.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: leftoverId, workspaceId: harness.workspaceId }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.drain;
          yield* harness.vault.storeAdCredential({
            accountRefId: leftoverId,
            credentials: {
              accessToken: Redacted.make(`tok_${leftoverId}`),
              currency: "USD",
              externalAccountId: "act_leftover_1",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });
          const leftoverTokenBefore = yield* harness.opStore.getEncryptedToken(leftoverId);
          expect(leftoverTokenBefore).not.toBeNull();

          // ONE retention run deletes the leftover token FIRST, purges domain data, AND deletes paid_ad rows!
          const summary = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(summary.leftoverAdTokensDeleted).toBe(1);
          expect(summary.domainPaidCampaignsPurged).toBe(1);
          expect(summary.disconnectedAdAccountsScrubbed).toBe(1);
          expect(summary.analyticsSnapshotsPruned).toBe(1);
          const leftoverTokenAfter = yield* harness.opStore.getEncryptedToken(leftoverId);
          expect(leftoverTokenAfter).toBeNull();

          const remainingSnaps = yield* harness.platformStore.listAnalyticsSnapshots({
            adAccountId: leftoverId,
            limit: 50,
            scope: "paid_ad",
            workspaceId: harness.workspaceId,
          });
          expect(remainingSnaps.items).toHaveLength(0);
        }),
      ),
  );

  it.effect("says it is not done while a disconnected account keeps its details", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makePaidRetentionHarness();
        const adAccountId = AdAccountId.make("ad_scrub_fails");
        yield* harness.seedAdAccount({
          adAccountId,
          campaignId: AdCampaignId.make("cmp_scrub_fails"),
          displayName: "Client name",
          externalAccountId: "act_scrub_fails",
          headers: harness.ownerHeaders,
          network: "google",
          spendCents: 100,
          workspaceId: harness.workspaceId,
        });
        yield* harness.peal.DisconnectAdAccount(
          new DisconnectAdAccount({ adAccountId, workspaceId: harness.workspaceId }),
          { headers: harness.ownerHeaders },
        );
        yield* harness.vault.deleteCredential(harness.workspaceId, adAccountId);
        yield* harness.drain;

        const failingScrub = Layer.succeed(AdAccount, {
          ...harness.adAccounts,
          rewrite: () => Effect.die(new Error("Simulated log write failure")),
        });
        const nowMs = yield* Clock.currentTimeMillis;
        const failed = yield* pruneDomainPaidDataOnce(nowMs).pipe(
          Effect.provide([harness.sharedLayer, failingScrub]),
        );
        expect(failed).toMatchObject({ disconnectedAdAccountsScrubbed: 0, ok: false });

        const retried = yield* pruneDomainPaidDataOnce(nowMs).pipe(
          Effect.provide(harness.sharedLayer),
        );
        expect(retried).toMatchObject({ disconnectedAdAccountsScrubbed: 1, ok: true });
      }),
    ),
  );

  it.effect("deletes nothing when token lookup fails during domain paid retention", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makePaidRetentionHarness();
        const capture = makeLogCapture();
        const acctId = AdAccountId.make("ad_err_keep");
        const campId = AdCampaignId.make("cmp_err_keep");

        yield* harness.seedAdAccount({
          adAccountId: acctId,
          campaignId: campId,
          displayName: "Keep On DB Error",
          externalAccountId: "act_err_keep",
          headers: harness.ownerHeaders,
          network: "google",
          spendCents: 12_345,
          workspaceId: harness.workspaceId,
        });

        const failingTokensStore = Layer.succeed(OperationalStore, {
          ...harness.opStore,
          listAllAdTokenAccountRefs: Effect.fail(
            new OperationalStoreError({ reason: "Simulated Postgres timeout" }),
          ),
        });

        const summary = yield* runScheduledJobRetentionOnce().pipe(
          Effect.provide([harness.sharedLayer, failingTokensStore, capture.layer]),
        );
        yield* harness.drain;

        expect(summary.domainPaidCampaignsPurged).toBe(0);
        expect(summary.disconnectedAdAccountsScrubbed).toBe(0);
        expect(
          capture.entries.some(
            (entry) => entry.annotations["operation"] === "list_ad_tokens_for_domain_retention",
          ),
        ).toBe(true);

        const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
          headers: harness.ownerHeaders,
        });
        expect(analytics?.paidCampaigns[workspacePaidCampaignKey(acctId, campId)]?.spendCents).toBe(
          12_345,
        );
      }),
    ),
  );

  it.effect(
    "retries a campaign purge that fails once, keeps accounts with a token not yet in WorkspaceAds, and purges rows written by a sync overlapping a disconnect",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makePaidRetentionHarness();
          const retryAcct = AdAccountId.make("ad_retry_purge");
          const retryCamp = AdCampaignId.make("cmp_retry_purge");
          const pendingViewAcct = AdAccountId.make("ad_pending_view");
          const pendingViewCamp = AdCampaignId.make("cmp_pending_view");
          const overlapAcct = AdAccountId.make("ad_overlap_sync");
          const overlapCamp = AdCampaignId.make("cmp_overlap_sync");

          // 1. Disconnected account whose campaign purge will fail on sweep 1
          yield* harness.seedAdAccount({
            adAccountId: retryAcct,
            campaignId: retryCamp,
            displayName: "Retry Purge Ads",
            externalAccountId: "act_retry_1",
            headers: harness.ownerHeaders,
            network: "meta",
            spendCents: 7000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: retryAcct, workspaceId: harness.workspaceId }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.deleteCredential(harness.workspaceId, retryAcct);

          // 2. Account with an active token in vault, but NOT yet in WorkspaceAds view -> must be KEPT
          yield* harness.vault.storeAdCredential({
            accountRefId: pendingViewAcct,
            credentials: {
              accessToken: Redacted.make("tok_pending_view"),
              currency: "USD",
              externalAccountId: "act_pending_view",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });
          const pendingSyncedAtMs = yield* Clock.currentTimeMillis;
          yield* harness.peal.RecordPaidCampaignSnapshot(
            new RecordPaidCampaignSnapshot({
              row: {
                adAccountId: pendingViewAcct,
                attributionWindow: "30d_click",
                campaignId: pendingViewCamp,
                clicks: 10,
                conversionAction: "purchase",
                conversions: 1,
                currency: "USD",
                impressions: 500,
                linkedPostId: null,
                network: "google",
                spendCents: 2500,
              },
              syncedAt: DateTime.makeUnsafe(pendingSyncedAtMs),
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );

          // 3. Account disconnected, then a late overlapping sync writes a campaign row after disconnect
          yield* harness.seedAdAccount({
            adAccountId: overlapAcct,
            campaignId: AdCampaignId.make("cmp_initial_overlap"),
            displayName: "Overlap Sync Ads",
            externalAccountId: "act_overlap_1",
            headers: harness.ownerHeaders,
            network: "tiktok",
            spendCents: 3000,
            workspaceId: harness.workspaceId,
          });
          yield* harness.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: overlapAcct, workspaceId: harness.workspaceId }),
            { headers: harness.ownerHeaders },
          );
          yield* harness.vault.deleteCredential(harness.workspaceId, overlapAcct);
          yield* harness.drain;

          // Sweep 1: fail purge for retryCamp once
          const targetKey = adCampaignSnapshotKey(harness.workspaceId, {
            adAccountId: retryAcct,
            campaignId: retryCamp,
          });
          const failOnceSnapshots = Layer.succeed(AdCampaignSnapshot, {
            ...harness.campaignSnapshots,
            rewrite: (target, rewrite, options) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              if (id === targetKey) {
                return Effect.die(new Error("Simulated transient purge failure"));
              }
              return harness.campaignSnapshots.rewrite(target, rewrite, options);
            },
          });

          const sweep1 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide([harness.sharedLayer, failOnceSnapshots]),
          );
          yield* harness.drain;

          // overlapAcct's initial campaign was purged; retryCamp stayed because purge failed
          expect(sweep1.domainPaidCampaignsPurged).toBe(1);
          const analyticsAfterSweep1 = yield* harness.peal.WorkspaceAnalytics.get(
            harness.workspaceId,
            {
              headers: harness.ownerHeaders,
            },
          );
          expect(
            analyticsAfterSweep1?.paidCampaigns[workspacePaidCampaignKey(retryAcct, retryCamp)],
          ).toBeDefined();
          expect(
            analyticsAfterSweep1?.paidCampaigns[
              workspacePaidCampaignKey(pendingViewAcct, pendingViewCamp)
            ]?.spendCents,
          ).toBe(2500);

          // Simulate a late overlapping sync writing a campaign row for overlapAcct after disconnect
          const overlapSyncedAtMs = yield* Clock.currentTimeMillis;
          yield* harness.peal.RecordPaidCampaignSnapshot(
            new RecordPaidCampaignSnapshot({
              row: {
                adAccountId: overlapAcct,
                attributionWindow: "7d_click",
                campaignId: overlapCamp,
                clicks: 5,
                conversionAction: "purchase",
                conversions: 1,
                currency: "USD",
                impressions: 100,
                linkedPostId: null,
                network: "tiktok",
                spendCents: 1500,
              },
              syncedAt: DateTime.makeUnsafe(overlapSyncedAtMs),
              workspaceId: harness.workspaceId,
            }),
            { headers: harness.sysHeaders },
          );
          yield* harness.drain;

          // Sweep 2 (healthy): retries retryCamp AND purges the late overlapping row; keeps pendingViewAcct!
          const sweep2 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;

          expect(sweep2.domainPaidCampaignsPurged).toBe(2);
          const analyticsAfterSweep2 = yield* harness.peal.WorkspaceAnalytics.get(
            harness.workspaceId,
            {
              headers: harness.ownerHeaders,
            },
          );
          expect(Object.keys(analyticsAfterSweep2?.paidCampaigns ?? {})).toEqual([
            workspacePaidCampaignKey(pendingViewAcct, pendingViewCamp),
          ]);
        }),
      ),
  );

  it.effect(
    "handles typed purge errors, failed leftover token deletion (still purging campaigns), partially-scrubbed accounts, daily rewriteId gating, and missing aggregate services",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makePaidRetentionHarness();
          const capture = makeLogCapture();

          // 1. Account already named "Disconnected ad account" with real externalAccountId -> still scrubs externalAccountId
          const nameAlreadyScrubbed = AdAccountId.make("ad_partial_name");
          yield* harness.seedAdAccount({
            adAccountId: nameAlreadyScrubbed,
            campaignId: AdCampaignId.make("cmp_partial_name"),
            displayName: "Disconnected ad account",
            externalAccountId: "act_still_real",
            headers: harness.ownerHeaders,
            network: "meta",
            spendCents: 0,
            workspaceId: harness.workspaceId,
          });
          // 2. Account with externalAccountId "removed" and real displayName -> still scrubs displayName
          const extAlreadyScrubbed = AdAccountId.make("ad_partial_ext");
          yield* harness.seedAdAccount({
            adAccountId: extAlreadyScrubbed,
            campaignId: AdCampaignId.make("cmp_partial_ext"),
            displayName: "Still Real Brand Name",
            externalAccountId: "removed",
            headers: harness.ownerHeaders,
            network: "google",
            spendCents: 0,
            workspaceId: harness.workspaceId,
          });

          for (const id of [nameAlreadyScrubbed, extAlreadyScrubbed]) {
            yield* harness.peal.DisconnectAdAccount(
              new DisconnectAdAccount({ adAccountId: id, workspaceId: harness.workspaceId }),
              { headers: harness.ownerHeaders },
            );
          }
          yield* harness.drain;

          // Re-seed a leftover token on extAlreadyScrubbed and fail deleteEncryptedToken
          yield* harness.vault.storeAdCredential({
            accountRefId: extAlreadyScrubbed,
            credentials: {
              accessToken: Redacted.make("tok_fail_del"),
              currency: "USD",
              externalAccountId: "removed",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });

          const failingDeleteStore = Layer.succeed(OperationalStore, {
            ...harness.opStore,
            deleteEncryptedToken: () =>
              Effect.fail(new OperationalStoreError({ reason: "Simulated delete failure" })),
          });

          const seenRewriteIds: { readonly id: string; readonly rewriteId: string | undefined }[] =
            [];
          const spyAdAccounts = Layer.succeed(AdAccount, {
            ...harness.adAccounts,
            rewrite: (target, rewrite, options) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              seenRewriteIds.push({ id, rewriteId: options?.rewriteId });
              return harness.adAccounts.rewrite(target, rewrite, options);
            },
          });

          const targetKey = adCampaignSnapshotKey(harness.workspaceId, {
            adAccountId: nameAlreadyScrubbed,
            campaignId: AdCampaignId.make("cmp_partial_name"),
          });
          const failingPurge = Layer.succeed(AdCampaignSnapshot, {
            ...harness.campaignSnapshots,
            rewrite: (target, rewrite, options) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              if (id === targetKey) {
                return Effect.die(new Error("Simulated purge failure"));
              }
              return harness.campaignSnapshots.rewrite(target, rewrite, options);
            },
          });

          const nowMs = yield* Clock.currentTimeMillis;
          const summary1 = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([
              harness.sharedLayer,
              failingDeleteStore,
              spyAdAccounts,
              failingPurge,
              capture.layer,
            ]),
          );
          yield* harness.drain;

          // Failed deleteEncryptedToken does NOT increment leftoverAdTokensDeleted, yet disconnected campaign STILL purges!
          expect(summary1.ok).toBe(false);
          expect(summary1.leftoverAdTokensDeleted).toBe(0);
          expect(summary1.domainPaidCampaignsPurged).toBe(1);
          expect(summary1.disconnectedAdAccountsScrubbed).toBe(2);

          // Healthy retry sweep succeeds for the previously-failing campaign and returns ok: true.
          const summaryRetry = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(harness.sharedLayer),
          );
          yield* harness.drain;
          expect(summaryRetry.ok).toBe(true);
          expect(summaryRetry.domainPaidCampaignsPurged).toBe(1);
          expect(summaryRetry.leftoverAdTokensDeleted).toBe(1);

          // nameAlreadyScrubbed looked scrubbed in view -> received daily rewriteId; extAlreadyScrubbed did not -> undefined rewriteId
          const nameCall = seenRewriteIds.find((seen) => seen.id === nameAlreadyScrubbed);
          const extCall = seenRewriteIds.find((seen) => seen.id === extAlreadyScrubbed);
          expect(nameCall?.rewriteId).toBe("scrub_disconnected:2026-12-22");
          expect(extCall?.rewriteId).toBeUndefined();

          const aggName = yield* harness.adAccounts.get(nameAlreadyScrubbed);
          const aggExt = yield* harness.adAccounts.get(extAlreadyScrubbed);
          expect(aggName._tag === "Connected" && aggName.externalAccountId).toBe("removed");
          expect(aggExt._tag === "Connected" && aggExt.displayName).toBe("Disconnected ad account");

          // Re-seed a leftover token so the client-only context below verifies token cleanup without aggregates.
          yield* harness.vault.storeAdCredential({
            accountRefId: extAlreadyScrubbed,
            credentials: {
              accessToken: Redacted.make("tok_client_only_del"),
              currency: "USD",
              externalAccountId: "removed",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });

          // Client-only context without AdCampaignSnapshot / AdAccount services still deletes the
          // leftover token from OperationalStore while skipping aggregate rewrites cleanly.
          const clientOnlyLayer = Layer.mergeAll(
            Layer.succeed(OperationalStore, harness.opStore),
            Layer.succeed(AuthService, harness.auth),
            Layer.succeed(PealApi.Client, harness.peal),
          );
          const clientOnlySummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(clientOnlyLayer),
          );
          expect(clientOnlySummary).toEqual({
            disconnectedAdAccountsScrubbed: 0,
            domainPaidCampaignsPurged: 0,
            leftoverAdTokensDeleted: 1,
            ok: true,
          });
        }),
      ),
  );

  it.effect(
    "protects campaigns via TOCTOU token re-check, purges orphaned/wrong-kind/wrong-workspace accounts, skips re-check for batched tokens, and honors narrowed discovery",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const harness = yield* makePaidRetentionHarness();
          const capture = makeLogCapture();
          const steadyAcct = AdAccountId.make("ad_steady_batch");
          const steadyCamp = AdCampaignId.make("cmp_steady_batch");
          const raceAcct = AdAccountId.make("ad_toctou_race");
          const raceCamp = AdCampaignId.make("cmp_toctou_race");
          const errAcct = AdAccountId.make("ad_toctou_err");
          const errCamp = AdCampaignId.make("cmp_toctou_err");
          const orphanAcct = AdAccountId.make("ad_toctou_orphan");
          const orphanCamp = AdCampaignId.make("cmp_toctou_orphan");
          const socialKindAcct = AdAccountId.make("ad_toctou_social");
          const socialKindCamp = AdCampaignId.make("cmp_toctou_social");
          const otherWsAcct = AdAccountId.make("ad_toctou_other_ws");
          const otherWsCamp = AdCampaignId.make("cmp_toctou_other_ws");
          const nowMs = yield* Clock.currentTimeMillis;

          // Active account already present before batched discovery -> must NOT trigger getEncryptedToken
          yield* harness.vault.storeAdCredential({
            accountRefId: steadyAcct,
            credentials: {
              accessToken: Redacted.make("tok_steady_batch"),
              currency: "USD",
              externalAccountId: "act_steady_batch",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: harness.workspaceId,
          });
          // Token with wrong kind ("social") and token in another workspace -> neither may protect a campaign in h.workspaceId
          yield* harness.vault.storeSocialCredential({
            accountRefId: socialKindAcct,
            credentials: {
              accessToken: Redacted.make("tok_social_kind"),
              externalAccountId: "ext_social_kind",
              handle: "@social_kind",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "",
            workspaceId: harness.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* harness.vault.storeAdCredential({
            accountRefId: otherWsAcct,
            credentials: {
              accessToken: Redacted.make("tok_other_ws"),
              currency: "USD",
              externalAccountId: "act_other_ws",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: harness.otherWorkspaceId,
          });

          for (const [adAccountId, campaignId, spendCents] of [
            [steadyAcct, steadyCamp, 2100],
            [raceAcct, raceCamp, 3100],
            [errAcct, errCamp, 4200],
            [orphanAcct, orphanCamp, 5300],
            [socialKindAcct, socialKindCamp, 6400],
            [otherWsAcct, otherWsCamp, 7500],
          ] as const) {
            yield* harness.peal.RecordPaidCampaignSnapshot(
              new RecordPaidCampaignSnapshot({
                row: {
                  adAccountId,
                  attributionWindow: "7d_click",
                  campaignId,
                  clicks: 5,
                  conversionAction: "purchase",
                  conversions: 1,
                  currency: "USD",
                  impressions: 200,
                  linkedPostId: null,
                  network: "meta",
                  spendCents,
                },
                syncedAt: DateTime.makeUnsafe(nowMs),
                workspaceId: harness.workspaceId,
              }),
              { headers: harness.sysHeaders },
            );
          }
          yield* harness.drain;

          const recheckedIds: string[] = [];
          let listDistinctCalls = 0;
          const raceAndErrStore = Layer.succeed(OperationalStore, {
            ...harness.opStore,
            getEncryptedToken: (accountRefId) => {
              recheckedIds.push(accountRefId);

              return accountRefId === errAcct
                ? Effect.fail(
                    new OperationalStoreError({ reason: "Simulated token re-check timeout" }),
                  )
                : harness.opStore.getEncryptedToken(accountRefId);
            },
            listAllAdTokenAccountRefs: harness.opStore.listAllAdTokenAccountRefs.pipe(
              Effect.tap(() =>
                harness.vault
                  .storeAdCredential({
                    accountRefId: raceAcct,
                    credentials: {
                      accessToken: Redacted.make("tok_toctou_race"),
                      currency: "USD",
                      externalAccountId: "act_toctou_race",
                    },
                    expiresAtMs: null,
                    network: "meta",
                    refreshToken: null,
                    workspaceId: harness.workspaceId,
                  })
                  .pipe(Effect.orDie),
              ),
            ),
            listDistinctWorkspaces: Effect.suspend(() => {
              listDistinctCalls += 1;

              return harness.opStore.listDistinctWorkspaces;
            }),
          });

          // 1. Pre-discovered workspaces skip listDistinctWorkspaces and protect steady/race/err while purging orphan/social/otherWs
          const summary = yield* pruneDomainPaidDataOnce(nowMs, {
            adsWorkspaces: [],
            analyticsWorkspaces: [harness.workspaceId],
          }).pipe(Effect.provide([harness.sharedLayer, raceAndErrStore, capture.layer]));
          yield* harness.drain;

          expect(listDistinctCalls).toBe(0);
          expect(recheckedIds).not.toContain(steadyAcct);
          expect(summary.ok).toBe(false);
          expect(summary.domainPaidCampaignsPurged).toBe(3);
          expect(
            capture.entries.some(
              (entry) => entry.annotations["operation"] === "recheck_ad_token_for_domain_retention",
            ),
          ).toBe(true);

          const analytics = yield* harness.peal.WorkspaceAnalytics.get(harness.workspaceId, {
            headers: harness.ownerHeaders,
          });
          expect(Object.keys(analytics?.paidCampaigns ?? {}).toSorted()).toEqual(
            [
              workspacePaidCampaignKey(steadyAcct, steadyCamp),
              workspacePaidCampaignKey(raceAcct, raceCamp),
              workspacePaidCampaignKey(errAcct, errCamp),
            ].toSorted(),
          );

          // 2. When SqlClient is present and no pre-discovered lists are passed, uses Postgres discovery instead of listDistinctWorkspaces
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

          yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([
              harness.sharedLayer,
              raceAndErrStore,
              Layer.succeed(SqlClient.SqlClient, stubSql),
            ]),
          );
          expect(sqlDiscoveryRuns).toBe(1);
          expect(listDistinctCalls).toBe(0);
        }),
      ),
  );
});
