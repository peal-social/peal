import { PgClient } from "@effect/sql-pg";
import { describe, expect, it } from "@effect/vitest";
import {
  ConnectAdAccount,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  SyncAdAccountMonthSpend,
  workspacePaidCampaignKey,
} from "@peal/domain";
import { AdAccountId, AdCampaignId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { AuthService } from "../src/auth/AuthService.ts";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore, OperationalStoreError } from "../src/db/OperationalStore.ts";
import { pruneDomainPaidDataOnce } from "../src/workers/DomainPaidRetention.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { readUntil } from "./support/domain-rows.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { buildPostgresRuntime } from "./support/postgres-runtime.ts";

const WORKSPACE_COUNT = 10;

describe.skipIf(postgresUrl.length === 0)(
  "hourly domain retention narrowing on PostgreSQL 18",
  () => {
    it.live(
      "only sweeps workspaces with persisted domain views, runs discovery once, and batches ad-token lookup",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const runtime = buildPostgresRuntime(databaseUrl);
          const nowMs = yield* Clock.currentTimeMillis;

          const analyticsWs = WorkspaceId.make("ws_narrow_0");
          const adsWs = WorkspaceId.make("ws_narrow_1");
          const workspaces: readonly WorkspaceId[] = [
            analyticsWs,
            adsWs,
            ...Array.from({ length: WORKSPACE_COUNT - 2 }, (_, index) =>
              WorkspaceId.make(`ws_narrow_${String(index + 2)}`),
            ),
          ];
          const socialAcctForAnalytics = SocialAccountId.make("sa_narrow_0");
          const adAccountId = AdAccountId.make("ad_narrow_1");

          // Seed 10 workspaces with memberships, billing, and social tokens;
          // only 1 has a WorkspaceAnalyticsView snapshot and only 1 has a WorkspaceAdsView snapshot.
          yield* Effect.gen(function* () {
            const store = yield* OperationalStore;
            const vault = yield* TokenVault;
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const headers = yield* auth.internalSystemHeaders("narrow-seed");

            for (const [index, workspaceId] of workspaces.entries()) {
              yield* store.upsertMembership({
                email: `owner_${String(index)}@narrow.example`,
                mfaEnabled: true,
                name: `Owner ${String(index)}`,
                role: "owner",
                userId: UserId.make(`usr_narrow_${String(index)}`),
                workspaceId,
              });
              yield* store.upsertWorkspaceBilling({
                billingEnabled: true,
                byoXAppConfigured: false,
                stripeCustomerId: null,
                stripeSubscriptionId: null,
                tier: "free",
                workspaceId,
              });
              yield* vault.storeSocialCredential({
                accountRefId: SocialAccountId.make(`sa_narrow_${String(index)}`),
                credentials: {
                  accessToken: Redacted.make(`tok_narrow_${String(index)}`),
                  externalAccountId: `did:plc:narrow_${String(index)}`,
                  handle: `@narrow_${String(index)}`,
                },
                expiresAtMs: null,
                platform: "bluesky",
                refreshToken: null,
                scopes: "",
                workspaceId,
                xAnalyticsOptIn: false,
              });
            }

            // Only workspace 0 gets a WorkspaceAnalyticsView snapshot
            yield* peal.RecordOrganicPostMetrics(
              new RecordOrganicPostMetrics({
                clicks: 0,
                comments: 0,
                externalPostId: "post_narrow_0",
                impressions: 10,
                likes: 2,
                metricKey: PostMetricKey.make(`${socialAcctForAnalytics}:post_narrow_0`),
                platform: "bluesky",
                postId: null,
                publishedAt: DateTime.makeUnsafe(nowMs),
                saves: 0,
                shares: 0,
                socialAccountId: socialAcctForAnalytics,
                source: "native",
                syncedAt: DateTime.makeUnsafe(nowMs),
                views: 10,
                workspaceId: analyticsWs,
              }),
              { headers },
            );

            // Only workspace 1 gets a WorkspaceAdsView snapshot
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId,
                defaultAttributionWindow: "7d_click",
                displayName: "Narrow Ads",
                externalAccountId: "act_narrow_1",
                network: "meta",
                vaultRef: `vault/${adAccountId}`,
                workspaceId: adsWs,
              }),
              { headers },
            );
            yield* peal.SyncAdAccountMonthSpend(
              new SyncAdAccountMonthSpend({
                adAccountId,
                currency: "USD",
                currentMonthSpendCents: 500,
                workspaceId: adsWs,
              }),
              { headers },
            );

            yield* readUntil(
              peal.WorkspaceAnalytics.get(analyticsWs, { headers }),
              (view) => view !== null && Object.keys(view.organicPosts).length === 1,
            );
            yield* readUntil(
              peal.WorkspaceAds.get(adsWs, { headers }),
              (view) => view !== null && view.accounts[adAccountId] !== undefined,
            );
          }).pipe(Effect.provide(runtime), Effect.scoped);

          // Run one hourly retention cycle in a fresh runtime and count discovery, ad-token, and view-hydration calls
          yield* Effect.gen(function* () {
            const baseStore = yield* OperationalStore;
            const basePeal = yield* PealApi.Client;
            const baseSql = yield* SqlClient.SqlClient;

            const counts = {
              adTokenBatchQueries: 0,
              adTokenWorkspaceQueries: 0,
              domainDiscoveryQueries: 0,
              listDistinctWorkspacesCalls: 0,
              workspaceAdsGets: 0,
              workspaceAdsGetsOnEmpty: 0,
              workspaceAnalyticsGets: 0,
              workspaceAnalyticsGetsOnEmpty: 0,
            };

            const recordDiscoveryQuery = (queryText: string): void => {
              if (
                queryText.includes("alchemy_domain_objects") &&
                queryText.includes("split_part(object, '/', 2)") &&
                queryText.includes("AS view_kind")
              ) {
                counts.domainDiscoveryQueries += 1;
              }
            };

            const countingSql = yield* SqlClient.make({
              acquirer: Effect.map(baseSql.reserve, (connection) => ({
                ...connection,
                execute: (sql, params, transformRows) => {
                  recordDiscoveryQuery(sql);

                  return connection.execute(sql, params, transformRows);
                },
                executeRaw: (sql, params) => {
                  recordDiscoveryQuery(sql);

                  return connection.executeRaw(sql, params);
                },
              })),
              compiler: PgClient.makeCompiler(),
              driver: baseSql.driver,
              spanAttributes: [],
            }).pipe(Effect.provide(Reactivity.layer));

            const countingStore = {
              ...baseStore,
              listAllAdTokenAccountRefs: Effect.suspend(() => {
                counts.adTokenBatchQueries += 1;

                return baseStore.listAllAdTokenAccountRefs;
              }),
              listDistinctWorkspaces: Effect.suspend(() => {
                counts.listDistinctWorkspacesCalls += 1;

                return baseStore.listDistinctWorkspaces;
              }),
              listWorkspaceTokens: (workspaceId: string, accountKind?: "social" | "ad") => {
                if (accountKind === "ad") {
                  counts.adTokenWorkspaceQueries += 1;
                }

                return baseStore.listWorkspaceTokens(workspaceId, accountKind);
              },
            };

            const countingPeal = {
              ...basePeal,
              WorkspaceAds: {
                ...basePeal.WorkspaceAds,
                get: (
                  wsId: Parameters<typeof basePeal.WorkspaceAds.get>[0],
                  options?: Parameters<typeof basePeal.WorkspaceAds.get>[1],
                ) => {
                  counts.workspaceAdsGets += 1;
                  if (wsId !== adsWs) {
                    counts.workspaceAdsGetsOnEmpty += 1;
                  }

                  return basePeal.WorkspaceAds.get(wsId, options);
                },
              },
              WorkspaceAnalytics: {
                ...basePeal.WorkspaceAnalytics,
                get: (
                  wsId: Parameters<typeof basePeal.WorkspaceAnalytics.get>[0],
                  options?: Parameters<typeof basePeal.WorkspaceAnalytics.get>[1],
                ) => {
                  counts.workspaceAnalyticsGets += 1;
                  if (wsId !== analyticsWs) {
                    counts.workspaceAnalyticsGetsOnEmpty += 1;
                  }

                  return basePeal.WorkspaceAnalytics.get(wsId, options);
                },
              },
            };

            const instrumented = Layer.mergeAll(
              Layer.succeed(SqlClient.SqlClient, countingSql),
              Layer.succeed(OperationalStore, countingStore),
              Layer.succeed(PealApi.Client, countingPeal),
            );

            yield* runScheduledJobRetentionOnce().pipe(Effect.provide(instrumented));

            const totalDiscoveryQueries =
              counts.listDistinctWorkspacesCalls + counts.domainDiscoveryQueries;
            expect(totalDiscoveryQueries).toBe(1);
            expect(counts.listDistinctWorkspacesCalls).toBe(0);
            expect(counts.domainDiscoveryQueries).toBe(1);
            expect(counts.adTokenWorkspaceQueries).toBe(0);
            expect(counts.adTokenBatchQueries).toBe(1);
            expect(counts.workspaceAdsGets).toBe(1);
            expect(counts.workspaceAdsGetsOnEmpty).toBe(0);
            expect(counts.workspaceAnalyticsGets).toBe(2);
            expect(counts.workspaceAnalyticsGetsOnEmpty).toBe(0);
          }).pipe(Effect.provide(runtime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );

    it.live(
      "fails closed when batched ad-token discovery errors and guards against TOCTOU mid-sweep ad connects",
      () =>
        Effect.gen(function* () {
          const databaseUrl = yield* ownDatabase;
          const runtime = buildPostgresRuntime(databaseUrl);
          const nowMs = yield* Clock.currentTimeMillis;

          const workspaceId = WorkspaceId.make("ws_guard_pg");
          const activeAcct = AdAccountId.make("ad_guard_active");
          const raceAcct = AdAccountId.make("ad_guard_race");
          const activeCamp = AdCampaignId.make("cmp_guard_active");
          const raceCamp = AdCampaignId.make("cmp_guard_race");

          yield* Effect.gen(function* () {
            const peal = yield* PealApi.Client;
            const auth = yield* AuthService;
            const vault = yield* TokenVault;
            const baseStore = yield* OperationalStore;
            const headers = yield* auth.internalSystemHeaders("guard-seed");

            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId: activeAcct,
                defaultAttributionWindow: "7d_click",
                displayName: "Guard Active Ads",
                externalAccountId: "act_guard_active",
                network: "meta",
                vaultRef: `vault/${activeAcct}`,
                workspaceId,
              }),
              { headers },
            );
            yield* vault.storeAdCredential({
              accountRefId: activeAcct,
              credentials: {
                accessToken: Redacted.make("tok_guard_active"),
                currency: "USD",
                externalAccountId: "act_guard_active",
              },
              expiresAtMs: null,
              network: "meta",
              refreshToken: null,
              workspaceId,
            });

            for (const [adAccountId, campaignId, spendCents] of [
              [activeAcct, activeCamp, 4000],
              [raceAcct, raceCamp, 6000],
            ] as const) {
              yield* peal.RecordPaidCampaignSnapshot(
                new RecordPaidCampaignSnapshot({
                  row: {
                    adAccountId,
                    attributionWindow: "7d_click",
                    campaignId,
                    clicks: 10,
                    conversionAction: "purchase",
                    conversions: 1,
                    currency: "USD",
                    impressions: 500,
                    linkedPostId: null,
                    network: "meta",
                    spendCents,
                  },
                  syncedAt: DateTime.makeUnsafe(nowMs),
                  workspaceId,
                }),
                { headers },
              );
            }

            yield* readUntil(
              peal.WorkspaceAnalytics.get(workspaceId, { headers }),
              (view) => view !== null && Object.keys(view.paidCampaigns).length === 2,
            );

            // 1. Fail closed: error in listAllAdTokenAccountRefs aborts with 0 purges (even for raceAcct which has no token yet!)
            const failingBatchStore = Layer.succeed(OperationalStore, {
              ...baseStore,
              listAllAdTokenAccountRefs: Effect.fail(
                new OperationalStoreError({ reason: "Simulated Postgres timeout" }),
              ),
            });

            const failedSummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
              Effect.provide(failingBatchStore),
            );
            expect(failedSummary).toEqual({
              disconnectedAdAccountsScrubbed: 0,
              domainPaidCampaignsPurged: 0,
              leftoverAdTokensDeleted: 0,
              ok: false,
            });

            // 2. TOCTOU guard: raceAcct connects AFTER listAllAdTokenAccountRefs runs -> protected by getEncryptedToken re-check!
            let tokenInsertedAfterSnapshot = false;
            const raceStore = Layer.succeed(OperationalStore, {
              ...baseStore,
              listAllAdTokenAccountRefs: baseStore.listAllAdTokenAccountRefs.pipe(
                Effect.tap(() =>
                  vault
                    .storeAdCredential({
                      accountRefId: raceAcct,
                      credentials: {
                        accessToken: Redacted.make("tok_guard_race"),
                        currency: "USD",
                        externalAccountId: "act_guard_race",
                      },
                      expiresAtMs: null,
                      network: "meta",
                      refreshToken: null,
                      workspaceId,
                    })
                    .pipe(
                      Effect.tap(() =>
                        Effect.sync(() => {
                          tokenInsertedAfterSnapshot = true;
                        }),
                      ),
                      Effect.orDie,
                    ),
                ),
              ),
            });

            const toctouSummary = yield* pruneDomainPaidDataOnce(nowMs).pipe(
              Effect.provide(raceStore),
            );
            expect(tokenInsertedAfterSnapshot).toBe(true);
            expect(toctouSummary.ok).toBe(true);
            expect(toctouSummary.domainPaidCampaignsPurged).toBe(0);

            const analyticsAfterToctou = yield* peal.WorkspaceAnalytics.get(workspaceId, {
              headers,
            });
            expect(
              analyticsAfterToctou?.paidCampaigns[workspacePaidCampaignKey(activeAcct, activeCamp)]
                ?.spendCents,
            ).toBe(4000);
            expect(
              analyticsAfterToctou?.paidCampaigns[workspacePaidCampaignKey(raceAcct, raceCamp)]
                ?.spendCents,
            ).toBe(6000);

            // 3. Steady state: deleting raceAcct's token now causes its campaign to be purged while activeAcct stays
            yield* vault.deleteCredential(workspaceId, raceAcct);
            const purgeSummary = yield* pruneDomainPaidDataOnce(nowMs);
            expect(purgeSummary.ok).toBe(true);
            expect(purgeSummary.domainPaidCampaignsPurged).toBe(1);

            const analyticsAfterPurge = yield* readUntil(
              peal.WorkspaceAnalytics.get(workspaceId, { headers }),
              (view) => view !== null && Object.keys(view.paidCampaigns).length === 1,
            );
            expect(Object.keys(analyticsAfterPurge?.paidCampaigns ?? {})).toEqual([
              workspacePaidCampaignKey(activeAcct, activeCamp),
            ]);
          }).pipe(Effect.provide(runtime), Effect.scoped);
        }).pipe(Effect.scoped),
      60_000,
    );
  },
);
