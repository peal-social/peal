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
import { AdAccountId, AdCampaignId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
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
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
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
import { removeHiddenLoginsOnce } from "../src/workers/HiddenLogins.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";

const makeLogCapture = () => {
  const entries: {
    readonly annotations: Readonly<Record<string, string>>;
    readonly level: string;
    readonly message: string;
  }[] = [];

  const logger = Logger.make(({ fiber, logLevel, message }) => {
    const normalized: Record<string, string> = {};
    for (const [k, v] of Object.entries(fiber.getRef(References.CurrentLogAnnotations))) {
      normalized[k] = String(v);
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

    const createWs = (wsId: WorkspaceId, userId: UserId, slug: string, tokenPrefix: string) =>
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

    const ownerHeaders = yield* createWs(workspaceId, ownerId, "paid-ret-1", "tok_pr1");
    const otherOwnerHeaders = yield* createWs(
      otherWorkspaceId,
      otherOwnerId,
      "paid-ret-2",
      "tok_pr2",
    );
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
          const h = yield* makePaidRetentionHarness();

          const metaDisc = AdAccountId.make("ad_meta_disc");
          const googleDisc = AdAccountId.make("ad_google_disc");
          const tiktokDisc = AdAccountId.make("ad_tiktok_disc");
          const metaKeep = AdAccountId.make("ad_meta_keep");
          const otherWsAcct = AdAccountId.make("ad_other_ws");

          yield* h.seedAdAccount({
            adAccountId: metaDisc,
            campaignId: AdCampaignId.make("cmp_meta_disc"),
            displayName: "Secret Meta Brand",
            externalAccountId: "act_meta_disc_1",
            headers: h.ownerHeaders,
            network: "meta",
            spendCents: 11_000,
            workspaceId: h.workspaceId,
          });
          yield* h.seedAdAccount({
            adAccountId: googleDisc,
            campaignId: AdCampaignId.make("cmp_google_disc"),
            displayName: "Secret Google Brand",
            externalAccountId: "123-456-7890",
            headers: h.ownerHeaders,
            network: "google",
            spendCents: 22_000,
            workspaceId: h.workspaceId,
          });
          yield* h.seedAdAccount({
            adAccountId: tiktokDisc,
            campaignId: AdCampaignId.make("cmp_tiktok_disc"),
            displayName: "Secret TikTok Brand",
            externalAccountId: "777888999",
            headers: h.ownerHeaders,
            network: "tiktok",
            spendCents: 33_000,
            workspaceId: h.workspaceId,
          });
          yield* h.seedAdAccount({
            adAccountId: metaKeep,
            campaignId: AdCampaignId.make("cmp_meta_keep"),
            displayName: "Active Meta Account",
            externalAccountId: "act_meta_keep_1",
            headers: h.ownerHeaders,
            network: "meta",
            spendCents: 44_000,
            workspaceId: h.workspaceId,
          });
          yield* h.seedAdAccount({
            adAccountId: otherWsAcct,
            campaignId: AdCampaignId.make("cmp_other_ws"),
            displayName: "Other Workspace Account",
            externalAccountId: "act_other_ws_1",
            headers: h.otherOwnerHeaders,
            network: "tiktok",
            spendCents: 55_000,
            workspaceId: h.otherWorkspaceId,
          });

          // Disconnect one account of each network (Meta, Google, TikTok) and delete their tokens
          for (const acctId of [metaDisc, googleDisc, tiktokDisc]) {
            yield* h.peal.DisconnectAdAccount(
              new DisconnectAdAccount({ adAccountId: acctId, workspaceId: h.workspaceId }),
              { headers: h.ownerHeaders },
            );
            yield* h.vault.deleteCredential(h.workspaceId, acctId);
          }
          yield* h.drain;

          const summary = yield* runScheduledJobRetentionOnce().pipe(Effect.provide(h.sharedLayer));
          yield* h.drain;

          expect(summary.domainPaidCampaignsPurged).toBe(3);
          expect(summary.disconnectedAdAccountsScrubbed).toBe(3);
          expect(summary.leftoverAdTokensDeleted).toBe(0);

          const analytics = yield* h.peal.WorkspaceAnalytics.get(h.workspaceId, {
            headers: h.ownerHeaders,
          });
          expect(Object.keys(analytics?.paidCampaigns ?? {})).toEqual([
            workspacePaidCampaignKey(metaKeep, AdCampaignId.make("cmp_meta_keep")),
          ]);

          const ads = yield* h.peal.WorkspaceAds.get(h.workspaceId, { headers: h.ownerHeaders });
          for (const acctId of [metaDisc, googleDisc, tiktokDisc]) {
            expect(ads?.accounts[acctId]?.status).toBe("disconnected");
            expect(ads?.accounts[acctId]?.displayName).toBe("Disconnected ad account");
            expect(ads?.accounts[acctId]?.currentMonthSpendCents).toBe(0);
            const aggState = yield* h.adAccounts.get(acctId);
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
          const keepAgg = yield* h.adAccounts.get(metaKeep);
          expect(keepAgg._tag).toBe("Connected");
          if (keepAgg._tag === "Connected") {
            expect(keepAgg.externalAccountId).toBe("act_meta_keep_1");
          }

          // Other workspace untouched
          const otherAnalytics = yield* h.peal.WorkspaceAnalytics.get(h.otherWorkspaceId, {
            headers: h.otherOwnerHeaders,
          });
          expect(
            otherAnalytics?.paidCampaigns[
              workspacePaidCampaignKey(otherWsAcct, AdCampaignId.make("cmp_other_ws"))
            ]?.spendCents,
          ).toBe(55_000);

          // Second sweep on the next UTC day does NOT re-scrub already-scrubbed accounts
          yield* TestClock.adjust(Duration.hours(25));
          const summaryDay2 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide(h.sharedLayer),
          );
          yield* h.drain;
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
          const h = yield* makePaidRetentionHarness();
          const leftoverId = AdAccountId.make("ad_leftover_tok");
          const campaignId = AdCampaignId.make("cmp_leftover");
          const nowMs = yield* Clock.currentTimeMillis;
          const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

          yield* h.seedAdAccount({
            adAccountId: leftoverId,
            campaignId,
            displayName: "Leftover Token Ads",
            externalAccountId: "act_leftover_1",
            headers: h.ownerHeaders,
            network: "meta",
            spendCents: 9900,
            workspaceId: h.workspaceId,
          });

          // Seed a daily `paid_ad` snapshot row in PlatformStore
          yield* h.platformStore.recordAnalyticsSnapshots(h.workspaceId, [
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
          yield* h.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: leftoverId, workspaceId: h.workspaceId }),
            { headers: h.ownerHeaders },
          );
          yield* h.drain;
          yield* h.vault.storeAdCredential({
            accountRefId: leftoverId,
            credentials: {
              accessToken: Redacted.make(`tok_${leftoverId}`),
              currency: "USD",
              externalAccountId: "act_leftover_1",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: h.workspaceId,
          });
          const leftoverTokenBefore = yield* h.opStore.getEncryptedToken(leftoverId);
          expect(leftoverTokenBefore).not.toBeNull();

          // ONE retention run deletes the leftover token FIRST, purges domain data, AND deletes paid_ad rows!
          const summary = yield* runScheduledJobRetentionOnce().pipe(Effect.provide(h.sharedLayer));
          yield* h.drain;

          expect(summary.leftoverAdTokensDeleted).toBe(1);
          expect(summary.domainPaidCampaignsPurged).toBe(1);
          expect(summary.disconnectedAdAccountsScrubbed).toBe(1);
          expect(summary.analyticsSnapshotsPruned).toBe(1);
          const leftoverTokenAfter = yield* h.opStore.getEncryptedToken(leftoverId);
          expect(leftoverTokenAfter).toBeNull();

          const remainingSnaps = yield* h.platformStore.listAnalyticsSnapshots({
            adAccountId: leftoverId,
            limit: 50,
            scope: "paid_ad",
            workspaceId: h.workspaceId,
          });
          expect(remainingSnaps.items).toHaveLength(0);
        }),
      ),
  );

  it.effect("deletes nothing when token lookup fails during domain paid retention", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const h = yield* makePaidRetentionHarness();
        const capture = makeLogCapture();
        const acctId = AdAccountId.make("ad_err_keep");
        const campId = AdCampaignId.make("cmp_err_keep");

        yield* h.seedAdAccount({
          adAccountId: acctId,
          campaignId: campId,
          displayName: "Keep On DB Error",
          externalAccountId: "act_err_keep",
          headers: h.ownerHeaders,
          network: "google",
          spendCents: 12_345,
          workspaceId: h.workspaceId,
        });

        const failingTokensStore = Layer.succeed(OperationalStore, {
          ...h.opStore,
          listWorkspaceTokens: () =>
            Effect.fail(new OperationalStoreError({ reason: "Simulated Postgres timeout" })),
        });

        const summary = yield* runScheduledJobRetentionOnce().pipe(
          Effect.provide([h.sharedLayer, failingTokensStore, capture.layer]),
        );
        yield* h.drain;

        expect(summary.domainPaidCampaignsPurged).toBe(0);
        expect(summary.disconnectedAdAccountsScrubbed).toBe(0);
        expect(
          capture.entries.some(
            (entry) => entry.annotations["operation"] === "list_ad_tokens_for_domain_retention",
          ),
        ).toBe(true);

        const analytics = yield* h.peal.WorkspaceAnalytics.get(h.workspaceId, {
          headers: h.ownerHeaders,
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
          const h = yield* makePaidRetentionHarness();
          const retryAcct = AdAccountId.make("ad_retry_purge");
          const retryCamp = AdCampaignId.make("cmp_retry_purge");
          const pendingViewAcct = AdAccountId.make("ad_pending_view");
          const pendingViewCamp = AdCampaignId.make("cmp_pending_view");
          const overlapAcct = AdAccountId.make("ad_overlap_sync");
          const overlapCamp = AdCampaignId.make("cmp_overlap_sync");

          // 1. Disconnected account whose campaign purge will fail on sweep 1
          yield* h.seedAdAccount({
            adAccountId: retryAcct,
            campaignId: retryCamp,
            displayName: "Retry Purge Ads",
            externalAccountId: "act_retry_1",
            headers: h.ownerHeaders,
            network: "meta",
            spendCents: 7000,
            workspaceId: h.workspaceId,
          });
          yield* h.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: retryAcct, workspaceId: h.workspaceId }),
            { headers: h.ownerHeaders },
          );
          yield* h.vault.deleteCredential(h.workspaceId, retryAcct);

          // 2. Account with an active token in vault, but NOT yet in WorkspaceAds view -> must be KEPT
          yield* h.vault.storeAdCredential({
            accountRefId: pendingViewAcct,
            credentials: {
              accessToken: Redacted.make("tok_pending_view"),
              currency: "USD",
              externalAccountId: "act_pending_view",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: h.workspaceId,
          });
          const pendingSyncedAtMs = yield* Clock.currentTimeMillis;
          yield* h.peal.RecordPaidCampaignSnapshot(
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
              workspaceId: h.workspaceId,
            }),
            { headers: h.sysHeaders },
          );

          // 3. Account disconnected, then a late overlapping sync writes a campaign row after disconnect
          yield* h.seedAdAccount({
            adAccountId: overlapAcct,
            campaignId: AdCampaignId.make("cmp_initial_overlap"),
            displayName: "Overlap Sync Ads",
            externalAccountId: "act_overlap_1",
            headers: h.ownerHeaders,
            network: "tiktok",
            spendCents: 3000,
            workspaceId: h.workspaceId,
          });
          yield* h.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: overlapAcct, workspaceId: h.workspaceId }),
            { headers: h.ownerHeaders },
          );
          yield* h.vault.deleteCredential(h.workspaceId, overlapAcct);
          yield* h.drain;

          // Sweep 1: fail purge for retryCamp once
          const targetKey = adCampaignSnapshotKey(h.workspaceId, retryAcct, retryCamp);
          const failOnceSnapshots = Layer.succeed(AdCampaignSnapshot, {
            ...h.campaignSnapshots,
            rewrite: (target, rewrite, opts) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              if (id === targetKey) {
                return Effect.die(new Error("Simulated transient purge failure"));
              }
              return h.campaignSnapshots.rewrite(target, rewrite, opts);
            },
          });

          const sweep1 = yield* runScheduledJobRetentionOnce().pipe(
            Effect.provide([h.sharedLayer, failOnceSnapshots]),
          );
          yield* h.drain;

          // overlapAcct's initial campaign was purged; retryCamp stayed because purge failed
          expect(sweep1.domainPaidCampaignsPurged).toBe(1);
          const analyticsAfterSweep1 = yield* h.peal.WorkspaceAnalytics.get(h.workspaceId, {
            headers: h.ownerHeaders,
          });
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
          yield* h.peal.RecordPaidCampaignSnapshot(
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
              workspaceId: h.workspaceId,
            }),
            { headers: h.sysHeaders },
          );
          yield* h.drain;

          // Sweep 2 (healthy): retries retryCamp AND purges the late overlapping row; keeps pendingViewAcct!
          const sweep2 = yield* runScheduledJobRetentionOnce().pipe(Effect.provide(h.sharedLayer));
          yield* h.drain;

          expect(sweep2.domainPaidCampaignsPurged).toBe(2);
          const analyticsAfterSweep2 = yield* h.peal.WorkspaceAnalytics.get(h.workspaceId, {
            headers: h.ownerHeaders,
          });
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
          const h = yield* makePaidRetentionHarness();
          const capture = makeLogCapture();

          // 1. Account already named "Disconnected ad account" with real externalAccountId -> still scrubs externalAccountId
          const nameAlreadyScrubbed = AdAccountId.make("ad_partial_name");
          yield* h.seedAdAccount({
            adAccountId: nameAlreadyScrubbed,
            campaignId: AdCampaignId.make("cmp_partial_name"),
            displayName: "Disconnected ad account",
            externalAccountId: "act_still_real",
            headers: h.ownerHeaders,
            network: "meta",
            spendCents: 0,
            workspaceId: h.workspaceId,
          });
          // 2. Account with externalAccountId "removed" and real displayName -> still scrubs displayName
          const extAlreadyScrubbed = AdAccountId.make("ad_partial_ext");
          yield* h.seedAdAccount({
            adAccountId: extAlreadyScrubbed,
            campaignId: AdCampaignId.make("cmp_partial_ext"),
            displayName: "Still Real Brand Name",
            externalAccountId: "removed",
            headers: h.ownerHeaders,
            network: "google",
            spendCents: 0,
            workspaceId: h.workspaceId,
          });

          for (const id of [nameAlreadyScrubbed, extAlreadyScrubbed]) {
            yield* h.peal.DisconnectAdAccount(
              new DisconnectAdAccount({ adAccountId: id, workspaceId: h.workspaceId }),
              { headers: h.ownerHeaders },
            );
          }
          yield* h.drain;

          // Re-seed a leftover token on extAlreadyScrubbed and fail deleteEncryptedToken
          yield* h.vault.storeAdCredential({
            accountRefId: extAlreadyScrubbed,
            credentials: {
              accessToken: Redacted.make("tok_fail_del"),
              currency: "USD",
              externalAccountId: "removed",
            },
            expiresAtMs: null,
            network: "google",
            refreshToken: null,
            workspaceId: h.workspaceId,
          });

          const failingDeleteStore = Layer.succeed(OperationalStore, {
            ...h.opStore,
            deleteEncryptedToken: () =>
              Effect.fail(new OperationalStoreError({ reason: "Simulated delete failure" })),
          });

          const seenRewriteIds: { readonly id: string; readonly rewriteId: string | undefined }[] =
            [];
          const spyAdAccounts = Layer.succeed(AdAccount, {
            ...h.adAccounts,
            rewrite: (target, rewrite, opts) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              seenRewriteIds.push({ id, rewriteId: opts?.rewriteId });
              return h.adAccounts.rewrite(target, rewrite, opts);
            },
          });

          const targetKey = adCampaignSnapshotKey(
            h.workspaceId,
            nameAlreadyScrubbed,
            AdCampaignId.make("cmp_partial_name"),
          );
          const failingPurge = Layer.succeed(AdCampaignSnapshot, {
            ...h.campaignSnapshots,
            rewrite: (target, rewrite, opts) => {
              const id = Schema.is(Schema.String)(target) ? target : target.id;
              if (id === targetKey) {
                return Effect.die(new Error("Simulated purge failure"));
              }
              return h.campaignSnapshots.rewrite(target, rewrite, opts);
            },
          });

          const nowMs = yield* Clock.currentTimeMillis;
          const summary1 = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([
              h.sharedLayer,
              failingDeleteStore,
              spyAdAccounts,
              failingPurge,
              capture.layer,
            ]),
          );
          yield* h.drain;

          // Failed deleteEncryptedToken does NOT increment leftoverAdTokensDeleted, yet disconnected campaign STILL purges!
          expect(summary1.leftoverAdTokensDeleted).toBe(0);
          expect(summary1.domainPaidCampaignsPurged).toBe(1);
          expect(summary1.disconnectedAdAccountsScrubbed).toBe(2);

          // nameAlreadyScrubbed looked scrubbed in view -> received daily rewriteId; extAlreadyScrubbed did not -> undefined rewriteId
          const nameCall = seenRewriteIds.find((c) => c.id === nameAlreadyScrubbed);
          const extCall = seenRewriteIds.find((c) => c.id === extAlreadyScrubbed);
          expect(nameCall?.rewriteId).toBe("scrub_disconnected:2026-12-22");
          expect(extCall?.rewriteId).toBeUndefined();

          const aggName = yield* h.adAccounts.get(nameAlreadyScrubbed);
          const aggExt = yield* h.adAccounts.get(extAlreadyScrubbed);
          expect(aggName._tag === "Connected" && aggName.externalAccountId).toBe("removed");
          expect(aggExt._tag === "Connected" && aggExt.displayName).toBe("Disconnected ad account");

          // Client-only context without AdCampaignSnapshot / AdAccount services still deletes the
          // leftover token from OperationalStore while skipping aggregate rewrites cleanly.
          const clientOnlyLayer = Layer.mergeAll(
            Layer.succeed(OperationalStore, h.opStore),
            Layer.succeed(AuthService, h.auth),
            Layer.succeed(PealApi.Client, h.peal),
          );
          const clientOnlySummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(clientOnlyLayer),
          );
          expect(clientOnlySummary).toEqual({
            disconnectedAdAccountsScrubbed: 0,
            domainPaidCampaignsPurged: 0,
            leftoverAdTokensDeleted: 1,
          });
        }),
      ),
  );

  it.effect(
    "deletes a leftover ad token for a disconnected AdAccount while keeping active, absent, and cross-workspace tokens untouched when WorkspaceAds returns null",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const h = yield* makePaidRetentionHarness();
          const noViewAdId = AdAccountId.make("ad_no_view_disc");
          const activeAdId = AdAccountId.make("ad_no_view_active");
          const absentAdId = AdAccountId.make("ad_no_view_absent");
          const foreignWorkspaceId = WorkspaceId.make("ws_foreign_ad_owner");
          const foreignAdId = AdAccountId.make("ad_foreign_disc");

          yield* h.peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: noViewAdId,
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "No View Disconnected Ads",
              externalAccountId: "act_no_view_1",
              network: "meta",
              vaultRef: `vault/${noViewAdId}`,
              workspaceId: h.workspaceId,
            }),
            { headers: h.ownerHeaders },
          );
          yield* h.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: noViewAdId, workspaceId: h.workspaceId }),
            { headers: h.ownerHeaders },
          );
          yield* h.peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: activeAdId,
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "No View Still Active Ads",
              externalAccountId: "act_no_view_active",
              network: "meta",
              vaultRef: `vault/${activeAdId}`,
              workspaceId: h.workspaceId,
            }),
            { headers: h.ownerHeaders },
          );
          // Disconnected AdAccount belonging to another workspace not listed in OperationalStore.
          yield* h.peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId: foreignAdId,
              currency: "USD",
              defaultAttributionWindow: "7d_click",
              displayName: "Foreign Disconnected Ads",
              externalAccountId: "act_foreign_disc",
              network: "meta",
              vaultRef: `vault/${foreignAdId}`,
              workspaceId: foreignWorkspaceId,
            }),
            { headers: h.sysHeaders },
          );
          yield* h.peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId: foreignAdId, workspaceId: foreignWorkspaceId }),
            { headers: h.sysHeaders },
          );
          yield* h.drain;
          for (const id of [noViewAdId, activeAdId, absentAdId, foreignAdId]) {
            yield* h.vault.storeAdCredential({
              accountRefId: id,
              credentials: {
                accessToken: Redacted.make(`tok_${id}`),
                currency: "USD",
                externalAccountId: `act_${id}`,
              },
              expiresAtMs: null,
              network: "meta",
              refreshToken: null,
              workspaceId: h.workspaceId,
            });
          }

          const nullAdsViewLayer = Layer.succeed(PealApi.Client, {
            ...h.peal,
            WorkspaceAds: {
              ...h.peal.WorkspaceAds,
              get: () => Effect.succeed(null),
            },
          });

          const nowMs = yield* Clock.currentTimeMillis;
          const summary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([h.sharedLayer, nullAdsViewLayer]),
          );
          yield* h.drain;

          expect(summary.leftoverAdTokensDeleted).toBe(1);
          expect(summary.disconnectedAdAccountsScrubbed).toBe(1);
          const leftoverToken = yield* h.opStore.getEncryptedToken(noViewAdId);
          const activeToken = yield* h.opStore.getEncryptedToken(activeAdId);
          const absentToken = yield* h.opStore.getEncryptedToken(absentAdId);
          const foreignToken = yield* h.opStore.getEncryptedToken(foreignAdId);
          expect(leftoverToken).toBeNull();
          expect(activeToken).not.toBeNull();
          expect(absentToken).not.toBeNull();
          expect(foreignToken).not.toBeNull();
          const agg = yield* h.adAccounts.get(noViewAdId);
          expect(agg._tag).toBe("Connected");
          if (agg._tag === "Connected") {
            expect(agg.displayName).toBe("Disconnected ad account");
            expect(agg.externalAccountId).toBe("removed");
          }
          const foreignAgg = yield* h.adAccounts.get(foreignAdId);
          expect(foreignAgg._tag).toBe("Connected");
          if (foreignAgg._tag === "Connected") {
            expect(foreignAgg.displayName).toBe("Foreign Disconnected Ads");
            expect(foreignAgg.externalAccountId).toBe("act_foreign_disc");
          }

          // Without AdAccount service, null WorkspaceAds skips aggregate lookups cleanly.
          const clientOnlyLayer = Layer.mergeAll(
            Layer.succeed(OperationalStore, h.opStore),
            Layer.succeed(AuthService, h.auth),
            nullAdsViewLayer,
          );
          const clientOnlySummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide(clientOnlyLayer),
          );
          expect(clientOnlySummary).toEqual({
            disconnectedAdAccountsScrubbed: 0,
            domainPaidCampaignsPurged: 0,
            leftoverAdTokensDeleted: 0,
          });
        }),
      ),
  );

  it.effect(
    "scopes SQL paid discovery to persisted views/tokens, skips absent views, and fails safe on partial SQL errors",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const h = yield* makePaidRetentionHarness();
          const makeSqlErr = (message: string) =>
            new SqlError.SqlError({
              reason: new SqlError.ConnectionError({ cause: new Error(message), message }),
            });

          const makeMockSqlLayer = (
            responder: (
              sqlText: string,
              params: readonly unknown[],
            ) => Effect.Effect<readonly { readonly workspace_id: string }[], SqlError.SqlError>,
          ) => {
            const execute = (sqlText: string, params: readonly unknown[]) =>
              responder(sqlText, params).pipe(Effect.map((rows) => [...rows]));
            const unsupported = Effect.fail(makeSqlErr("Unsupported mock SQL op"));
            const connection: Connection = {
              execute,
              executeRaw: execute,
              executeStream: () => Stream.empty,
              executeUnprepared: execute,
              executeValues: () => unsupported,
              executeValuesUnprepared: () => unsupported,
            };

            return Layer.effect(
              SqlClient.SqlClient,
              SqlClient.make({
                acquirer: Effect.succeed(connection),
                compiler: PgClient.makeCompiler(),
                driver: "pg",
                spanAttributes: [],
              }).pipe(Effect.provide(Reactivity.layer)),
            );
          };

          const adsReads: string[] = [];
          const analyticsReads: string[] = [];
          const spyPeal = Layer.succeed(PealApi.Client, {
            ...h.peal,
            WorkspaceAds: {
              ...h.peal.WorkspaceAds,
              get: (key, opts) =>
                Effect.sync(() => {
                  adsReads.push(String(key));
                }).pipe(Effect.andThen(h.peal.WorkspaceAds.get(key, opts))),
            },
            WorkspaceAnalytics: {
              ...h.peal.WorkspaceAnalytics,
              get: (key, opts) =>
                Effect.sync(() => {
                  analyticsReads.push(String(key));
                }).pipe(Effect.andThen(h.peal.WorkspaceAnalytics.get(key, opts))),
            },
          });

          const nowMs = yield* Clock.currentTimeMillis;

          // Case 1: workspaceId has only WorkspaceAds, otherWorkspaceId has only WorkspaceAnalytics.
          const scopedSql = makeMockSqlLayer((sqlText, params) => {
            if (sqlText.includes("peal_oauth_tokens")) {
              return Effect.succeed([]);
            }
            if (params[0] === "Peal.WorkspaceAdsView") {
              return Effect.succeed([{ workspace_id: h.workspaceId }]);
            }
            if (params[0] === "Peal.WorkspaceAnalyticsView") {
              return Effect.succeed([{ workspace_id: h.otherWorkspaceId }]);
            }
            return Effect.succeed([]);
          });
          yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([h.sharedLayer, spyPeal, scopedSql]),
          );
          expect(adsReads).toEqual([h.workspaceId]);
          expect(analyticsReads).toEqual([h.otherWorkspaceId]);

          // Case 2: WorkspaceAds discovery query fails -> fails safe to readAdsView=true for analytics candidates.
          adsReads.length = 0;
          analyticsReads.length = 0;
          const failAdsSql = makeMockSqlLayer((sqlText, params) => {
            if (params[0] === "Peal.WorkspaceAdsView") {
              return Effect.fail(makeSqlErr("ads query failed"));
            }
            if (params[0] === "Peal.WorkspaceAnalyticsView") {
              return Effect.succeed([{ workspace_id: h.otherWorkspaceId }]);
            }
            if (sqlText.includes("peal_oauth_tokens")) {
              return Effect.succeed([]);
            }
            return Effect.succeed([]);
          });
          const capture1 = makeLogCapture();
          yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([h.sharedLayer, spyPeal, failAdsSql, capture1.layer]),
          );
          expect(adsReads).toEqual([h.otherWorkspaceId]);
          expect(analyticsReads).toEqual([h.otherWorkspaceId]);
          expect(
            capture1.entries.some(
              (entry) => entry.annotations["operation"] === "list_postgres_ads_workspaces",
            ),
          ).toBe(true);

          // Case 3: WorkspaceAnalytics & ad-token discovery queries fail -> fails safe to readAnalyticsView=true.
          adsReads.length = 0;
          analyticsReads.length = 0;
          const failAnalyticsSql = makeMockSqlLayer((sqlText, params) => {
            if (params[0] === "Peal.WorkspaceAdsView") {
              return Effect.succeed([{ workspace_id: h.workspaceId }]);
            }
            if (params[0] === "Peal.WorkspaceAnalyticsView") {
              return Effect.fail(makeSqlErr("analytics query failed"));
            }
            if (sqlText.includes("peal_oauth_tokens")) {
              return Effect.fail(makeSqlErr("token query failed"));
            }
            return Effect.succeed([]);
          });
          const capture2 = makeLogCapture();
          yield* pruneDomainPaidDataOnce(nowMs).pipe(
            Effect.provide([h.sharedLayer, spyPeal, failAnalyticsSql, capture2.layer]),
          );
          expect(adsReads).toEqual([h.workspaceId]);
          expect(analyticsReads).toEqual([h.workspaceId]);
          expect(
            capture2.entries.some(
              (entry) => entry.annotations["operation"] === "list_postgres_analytics_workspaces",
            ),
          ).toBe(true);
          expect(
            capture2.entries.some(
              (entry) => entry.annotations["operation"] === "list_postgres_ad_token_workspaces",
            ),
          ).toBe(true);
        }),
      ),
  );

  it.effect(
    "HiddenLogins and MetricsSyncWorker only read WorkspaceAds / WorkspaceConnections for account kinds present",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const h = yield* makePaidRetentionHarness();
          const socialId = SocialAccountId.make("sa_guard_only");
          const adId = AdAccountId.make("ad_guard_only");

          // workspaceId has ONLY a social token; otherWorkspaceId has ONLY an ad token.
          yield* h.vault.storeSocialCredential({
            accountRefId: socialId,
            credentials: {
              accessToken: Redacted.make("tok_guard_social"),
              externalAccountId: "did:plc:guard",
              handle: "@guard",
            },
            expiresAtMs: null,
            platform: "bluesky",
            refreshToken: null,
            scopes: "",
            workspaceId: h.workspaceId,
            xAnalyticsOptIn: false,
          });
          yield* h.vault.storeAdCredential({
            accountRefId: adId,
            credentials: {
              accessToken: Redacted.make("tok_guard_ad"),
              currency: "USD",
              externalAccountId: "act_guard_ad",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: h.otherWorkspaceId,
          });

          const adsReads: string[] = [];
          const connReads: string[] = [];
          const spyPeal = Layer.succeed(PealApi.Client, {
            ...h.peal,
            WorkspaceAds: {
              ...h.peal.WorkspaceAds,
              get: (key, opts) =>
                Effect.sync(() => {
                  adsReads.push(String(key));
                }).pipe(Effect.andThen(h.peal.WorkspaceAds.get(key, opts))),
            },
            WorkspaceConnections: {
              ...h.peal.WorkspaceConnections,
              get: (key, opts) =>
                Effect.sync(() => {
                  connReads.push(String(key));
                }).pipe(Effect.andThen(h.peal.WorkspaceConnections.get(key, opts))),
            },
          });

          yield* removeHiddenLoginsOnce.pipe(Effect.provide([h.sharedLayer, spyPeal]));
          expect(connReads).toEqual([h.workspaceId]);
          expect(adsReads).toEqual([h.otherWorkspaceId]);

          adsReads.length = 0;
          connReads.length = 0;
          yield* syncWorkspaceMetricsOnce({
            parts: ["platforms"],
            workspaceId: h.workspaceId,
          }).pipe(Effect.provide([h.sharedLayer, spyPeal]));
          expect(Array.from(new Set(connReads))).toEqual([h.workspaceId]);
          expect(adsReads).toEqual([]);

          adsReads.length = 0;
          connReads.length = 0;
          yield* syncWorkspaceMetricsOnce({
            parts: ["ads"],
            workspaceId: h.otherWorkspaceId,
          }).pipe(Effect.provide([h.sharedLayer, spyPeal]));
          expect(adsReads).toEqual([h.otherWorkspaceId]);
          expect(connReads).toEqual([]);
        }),
      ),
  );
});
