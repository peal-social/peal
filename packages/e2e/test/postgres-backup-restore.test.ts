import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  MarkMediaReady,
  PealApi,
  PostMetricKey,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  ReserveMediaUpload,
  SchedulePost,
} from "@peal/domain";
import {
  AdAdapterRegistryLive,
  AdCredentialStoreVaultLive,
  AuthService,
  AuthServiceLive,
  ErasureCascadeLive,
  MailerMemory,
  MediaStorageMemory,
  OperationalStore,
  OperationalStorePostgres,
  PealBetterAuthLive,
  PealRuntimePostgres,
  PlatformStore,
  PlatformStoreLive,
  PostHogServiceMemory,
  PublicHttpFake,
  PublishDispatcherLive,
  ReconnectAlertsLive,
  ServerConfigTest,
  SessionLive,
  SocialAdapterRegistryLive,
  TokenVault,
  TokenVaultLive,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePostgresSqlLayer,
} from "@peal/server";
import { BackupPlatformLayer, runBackupOnce } from "@peal/server/backup/Backup";
import {
  parsePostgresConnection,
  withPostgresDatabase,
} from "@peal/server/backup/BackupConfig";
import {
  decryptBytes,
  decryptFileVerified,
  encryptBytes,
} from "@peal/server/backup/BackupCrypto";
import type { BackupManifest } from "@peal/server/backup/BackupManifest";
import {
  backupObjectKeys,
  decodeBackupManifest,
  encodeBackupManifest,
  formatBackupId,
} from "@peal/server/backup/BackupManifest";
import { makeDirectoryBackupStore } from "@peal/server/backup/BackupStore";
import { restoreBackup } from "@peal/server/backup/Restore";
import {
  AdAccountId,
  AdCampaignId,
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim();

const describePostgres = describe.skipIf(
  postgresUrl === undefined || postgresUrl.length === 0
);

const BACKUP_ENCRYPTION_KEY = Redacted.make(
  "synthetic-e2e-backup-key-0123456789abcdef0123456789"
);

const PATH_ENV =
  process.env["PATH"] ??
  "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

const buildPostgresStackLayer = (databaseUrl: string) => {
  const redactedUrl = Redacted.make(databaseUrl);

  const cfg = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: false,
    databaseUrl: Option.some(redactedUrl),
  });

  const sqlLayer = makePostgresSqlLayer(redactedUrl, 6);
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const payments = makePaymentProviderMemory();
  const adExec = makeAdExecutorMemory();

  const baseInfra = Layer.mergeAll(
    cfg,
    sqlLayer,
    fakeHttp,
    OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
    PlatformStoreLive.pipe(Layer.provide(sqlLayer)),
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp))
  );

  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra))
  );

  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(
      Layer.provide(Layer.mergeAll(baseInfra, authAndVault))
    ),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault))
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    payments.layer,
    PublishDispatcherLive,
    adExec.layer
  ).pipe(Layer.provide(fullInfra));

  return Layer.mergeAll(
    fullInfra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sqlLayer, externals)))
  );
};

const waitForWorkspaceAnalyticsViews = (
  peal: (typeof PealApi.Client)["Service"],
  workspaceId: WorkspaceId,
  headers: Headers.Headers,
  metricKey: PostMetricKey,
  expectedViews: number
) =>
  Effect.gen(function* pollWorkspaceAnalyticsViews() {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const view = yield* peal.WorkspaceAnalytics.get(workspaceId, { headers });

      if (view?.organicPosts[metricKey]?.views === expectedViews) {
        return view;
      }

      yield* Effect.sleep(Duration.millis(50));
    }

    return yield* peal.WorkspaceAnalytics.get(workspaceId, { headers });
  });

describePostgres(
  "PostgreSQL 18 encrypted backup and restore proof (T4)",
  () => {
    it.live(
      "excludes YouTube/X metrics from both decrypted parts, preserves delta_seq, restores posts & tokens, re-syncs analytics twice, and refuses non-empty target",
      () =>
        Effect.gen(function* runPostgresBackupRestoreProof() {
          if (postgresUrl === undefined || postgresUrl.length === 0) {
            return;
          }

          const suffix = `${Date.now().toString(36)}_${Math.floor(Math.random() * 1000).toString(36)}`;
          const sourceDbName = `peal_bak_src_${suffix}`;
          const restoredDbName = `peal_bak_dst_${suffix}`;
          const baseRedacted = Redacted.make(postgresUrl);

          const maintenanceUrl = yield* withPostgresDatabase(
            baseRedacted,
            "postgres"
          );

          const sourceUrl = yield* withPostgresDatabase(
            baseRedacted,
            sourceDbName
          );

          const restoredUrl = yield* withPostgresDatabase(
            baseRedacted,
            restoredDbName
          );

          const tempRoot = mkdtempSync(path.join(tmpdir(), "peal-backup-e2e-"));
          const storeDir = path.join(tempRoot, "store");
          const workDir = path.join(tempRoot, "work");
          const inspectDir = path.join(tempRoot, "inspect");

          const dropTestDatabases = Effect.scoped(
            Effect.gen(function* dropTestDatabases() {
              const sql = yield* SqlClient;
              yield* sql.unsafe(
                `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${sourceDbName}', '${restoredDbName}') AND pid <> pg_backend_pid()`
              );
              yield* sql.unsafe(`DROP DATABASE IF EXISTS "${sourceDbName}"`);
              yield* sql.unsafe(`DROP DATABASE IF EXISTS "${restoredDbName}"`);
            }).pipe(Effect.provide(makePostgresSqlLayer(maintenanceUrl, 2)))
          ).pipe(Effect.ignore);

          // Create isolated source database
          yield* Effect.scoped(
            Effect.gen(function* createSourceDatabase() {
              const sql = yield* SqlClient;
              yield* sql.unsafe(`CREATE DATABASE "${sourceDbName}"`);
            }).pipe(Effect.provide(makePostgresSqlLayer(maintenanceUrl, 2)))
          );

          const workspaceId = WorkspaceId.make(`ws_bak_${suffix}`);
          const ownerId = UserId.make(`usr_bak_${suffix}`);
          const postId = PostId.make(`post_bak_${suffix}`);
          const targetId = PostTargetId.make(`tgt_bak_${suffix}`);
          const ytAccountId = SocialAccountId.make(`soc_yt_${suffix}`);
          const xAccountId = SocialAccountId.make(`soc_x_${suffix}`);
          const igAccountId = SocialAccountId.make(`soc_ig_${suffix}`);

          const ytMetricKey = PostMetricKey.make(
            `${ytAccountId}:yt_video_${suffix}`
          );

          const distinctiveViews = 876_543_219;
          const ytAccessToken = `synthetic_yt_access_token_${suffix}`;

          let maxSeqBeforeBackup = 0;

          try {
            // 1. Seed source database via PealRuntimePostgres
            yield* Effect.scoped(
              Effect.gen(function* seedSourceDatabase() {
                const auth = yield* AuthService;
                const store = yield* OperationalStore;
                const platform = yield* PlatformStore;
                const vault = yield* TokenVault;
                const peal = yield* PealApi.Client;

                yield* store.upsertMembership({
                  email: `backup-owner-${suffix}@peal.example`,
                  mfaEnabled: true,
                  name: "Backup Owner",
                  role: "owner",
                  userId: ownerId,
                  workspaceId,
                });
                yield* auth.registerSession({
                  secondFactor: true,
                  token: `bak_person_${suffix}`,
                  userId: ownerId,
                });
                yield* auth.registerSession({
                  role: "owner",
                  secondFactor: true,
                  token: `bak_owner_${suffix}`,
                  userId: ownerId,
                  workspaceId,
                });

                const personHeaders = Headers.fromInput({
                  authorization: `Bearer bak_person_${suffix}`,
                });

                const ownerHeaders = Headers.fromInput({
                  authorization: `Bearer bak_owner_${suffix}`,
                });

                const sysHeaders =
                  yield* auth.internalSystemHeaders("backup-e2e-seed");

                yield* peal.CreateWorkspace(
                  new CreateWorkspace({
                    name: "Backup Proof Co",
                    ownerId,
                    slug: `backup-proof-${suffix.replaceAll("_", "-")}`,
                    timeZone: TimeZone.make("UTC"),
                    workspaceId,
                  }),
                  { consistency: "strong", headers: personHeaders }
                );

                for (const acct of [
                  {
                    displayName: "YouTube Channel",
                    externalAccountId: `yt_chan_${suffix}`,
                    handle: `@yt_${suffix}`,
                    platform: "youtube" as const,
                    socialAccountId: ytAccountId,
                    token: ytAccessToken,
                  },
                  {
                    displayName: "X Handle",
                    externalAccountId: `x_user_${suffix}`,
                    handle: `@x_${suffix}`,
                    platform: "x" as const,
                    socialAccountId: xAccountId,
                    token: `synthetic_x_token_${suffix}`,
                  },
                  {
                    displayName: "Instagram Page",
                    externalAccountId: `ig_page_${suffix}`,
                    handle: `@ig_${suffix}`,
                    platform: "instagram" as const,
                    socialAccountId: igAccountId,
                    token: `synthetic_ig_token_${suffix}`,
                  },
                ]) {
                  yield* peal.ConnectSocialAccount(
                    new ConnectSocialAccount({
                      displayName: acct.displayName,
                      externalAccountId: acct.externalAccountId,
                      handle: acct.handle,
                      loginKind: null,
                      platform: acct.platform,
                      socialAccountId: acct.socialAccountId,
                      tokenExpiresAt: null,
                      vaultRef: `vault/${acct.socialAccountId}`,
                      workspaceId,
                    }),
                    { consistency: "strong", headers: ownerHeaders }
                  );
                  yield* vault.storeSocialCredential({
                    accountRefId: acct.socialAccountId,
                    credentials: {
                      accessToken: Redacted.make(acct.token),
                      externalAccountId: acct.externalAccountId,
                      handle: acct.handle,
                    },
                    expiresAtMs: null,
                    platform: acct.platform,
                    refreshToken: null,
                    scopes: "read",
                    workspaceId,
                    xAnalyticsOptIn: true,
                  });
                }

                const igMediaId = MediaAssetId.make(`med_ig_${suffix}`);

                yield* peal.ReserveMediaUpload(
                  new ReserveMediaUpload({
                    byteSize: 1024,
                    contentType: "image/jpeg",
                    fileName: "backup-proof.jpg",
                    mediaId: igMediaId,
                    storageKey: `workspaces/${workspaceId}/media/${igMediaId}/backup-proof.jpg`,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );
                yield* peal.MarkMediaReady(
                  new MarkMediaReady({
                    byteSize: 1024,
                    durationMs: null,
                    height: 1080,
                    mediaId: igMediaId,
                    sha256: `sha_bak_${suffix}`,
                    width: 1080,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );

                yield* peal.CreatePost(
                  new CreatePost({
                    idempotencyKey: `idem_bak_${suffix}`,
                    parts: [
                      {
                        mediaIds: [igMediaId],
                        text: "Scheduled post surviving backup restore",
                      },
                    ],
                    postId,
                    targets: [
                      {
                        platform: "instagram",
                        socialAccountId: igAccountId,
                        targetId,
                      },
                    ],
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );
                yield* peal.SchedulePost(
                  new SchedulePost({
                    postId,
                    revision: 0,
                    scheduledAt: DateTime.makeUnsafe("2027-01-15T12:00:00Z"),
                    timeZone: TimeZone.make("UTC"),
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );

                const nowIso = new Date().toISOString();

                const snapResult = yield* platform.recordAnalyticsSnapshots(
                  workspaceId,
                  [
                    {
                      adAccountId: null,
                      connectionId: ytAccountId,
                      entityKey: `yt_video_${suffix}`,
                      payloadJson: JSON.stringify({
                        platformPostId: `yt_video_${suffix}`,
                        syncedAt: nowIso,
                        views: distinctiveViews,
                      }),
                      platformOrNetwork: "youtube",
                      profileId: null,
                      scope: "organic_post",
                      syncedAt: nowIso,
                    },
                    {
                      adAccountId: null,
                      connectionId: xAccountId,
                      entityKey: `x_tweet_${suffix}`,
                      payloadJson: JSON.stringify({
                        platformPostId: `x_tweet_${suffix}`,
                        syncedAt: nowIso,
                        views: distinctiveViews,
                      }),
                      platformOrNetwork: "x",
                      profileId: null,
                      scope: "organic_post",
                      syncedAt: nowIso,
                    },
                  ]
                );

                maxSeqBeforeBackup = snapResult.latestSeq ?? 0;
                expect(maxSeqBeforeBackup).toBeGreaterThanOrEqual(2);

                yield* peal.RecordOrganicPostMetrics(
                  new RecordOrganicPostMetrics({
                    clicks: 42,
                    comments: 11,
                    externalPostId: `yt_video_${suffix}`,
                    impressions: distinctiveViews,
                    likes: 999,
                    metricKey: ytMetricKey,
                    platform: "youtube",
                    postId: null,
                    publishedAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
                    saves: 3,
                    shares: 5,
                    socialAccountId: ytAccountId,
                    source: "native",
                    syncedAt: DateTime.makeUnsafe("2026-12-22T10:00:00Z"),
                    views: distinctiveViews,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );
                yield* peal.RecordPaidCampaignSnapshot(
                  new RecordPaidCampaignSnapshot({
                    row: {
                      adAccountId: AdAccountId.make(`ad_meta_${suffix}`),
                      attributionWindow: "1d_view_7d_click",
                      campaignId: AdCampaignId.make(`camp_${suffix}`),
                      clicks: 120,
                      conversionAction: "signup",
                      conversions: 10,
                      currency: "USD",
                      impressions: 5000,
                      linkedPostId: null,
                      network: "meta",
                      spendCents: 15_000,
                    },
                    syncedAt: DateTime.makeUnsafe("2026-12-22T10:00:00Z"),
                    workspaceId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );

                const seededAnalytics = yield* waitForWorkspaceAnalyticsViews(
                  peal,
                  workspaceId,
                  ownerHeaders,
                  ytMetricKey,
                  distinctiveViews
                );

                expect(seededAnalytics?.organicPosts[ytMetricKey]?.views).toBe(
                  distinctiveViews
                );
              }).pipe(
                Effect.provide(
                  buildPostgresStackLayer(Redacted.value(sourceUrl))
                )
              )
            );

            // 2. Back up to directory-backed test store, then restore into new database
            const dirStore = yield* makeDirectoryBackupStore(storeDir);

            const backupResult = yield* runBackupOnce({
              databaseUrl: sourceUrl,
              encryptionKey: BACKUP_ENCRYPTION_KEY,
              pathEnv: PATH_ENV,
              store: dirStore,
              workDir,
            });

            expect(
              backupResult.manifest.tableCounts["peal_analytics_snapshots"]
            ).toBe(0);

            const restoreResult = yield* restoreBackup({
              backupId: backupResult.backupId,
              databaseUrl: sourceUrl,
              encryptionKey: BACKUP_ENCRYPTION_KEY,
              pathEnv: PATH_ENV,
              store: dirStore,
              targetDatabase: restoredDbName,
              workDir,
            });

            expect(restoreResult.tablesVerified).toBeGreaterThan(0);

            // 3. Decrypt BOTH parts and verify distinctive metric & OrganicPostMetricsRecorded appear in NEITHER
            const keys = backupObjectKeys(backupResult.backupId);
            Bun.spawnSync(["mkdir", "-p", inspectDir]);
            const dumpAgeLocal = path.join(inspectDir, "database.dump.age");

            const domainAgeLocal = path.join(
              inspectDir,
              "domain-objects.copy.age"
            );

            const dumpPlainLocal = path.join(inspectDir, "database.dump");

            const domainPlainLocal = path.join(
              inspectDir,
              "domain-objects.copy"
            );

            yield* dirStore.downloadToFile(keys.database, dumpAgeLocal);
            yield* dirStore.downloadToFile(keys.domainObjects, domainAgeLocal);
            yield* decryptFileVerified({
              expectedSha256: backupResult.manifest.parts.database.sha256,
              inputPath: dumpAgeLocal,
              key: BACKUP_ENCRYPTION_KEY,
              outputPath: dumpPlainLocal,
            });
            yield* decryptFileVerified({
              expectedSha256: backupResult.manifest.parts.domainObjects.sha256,
              inputPath: domainAgeLocal,
              key: BACKUP_ENCRYPTION_KEY,
              outputPath: domainPlainLocal,
            });

            const pgRestoreSql = Bun.spawnSync(
              ["pg_restore", "-f", "-", dumpPlainLocal],
              {
                env: { PATH: PATH_ENV },
              }
            );

            expect(pgRestoreSql.exitCode).toBe(0);
            const dumpSqlText = pgRestoreSql.stdout.toString("utf-8");
            const domainCopyText = readFileSync(domainPlainLocal, "utf-8");

            expect(dumpSqlText).not.toContain(String(distinctiveViews));
            expect(dumpSqlText).not.toContain("OrganicPostMetricsRecorded");
            expect(domainCopyText).not.toContain(String(distinctiveViews));
            expect(domainCopyText).not.toContain("OrganicPostMetricsRecorded");
            expect(domainCopyText).not.toContain(
              "Peal.PostMetricSnapshotAggregate/"
            );
            expect(domainCopyText).not.toContain(
              "Peal.AdCampaignSnapshotAggregate/"
            );
            expect(domainCopyText).not.toMatch(
              /Peal\.WorkspaceAnalyticsView(?:V\d+)?\//u
            );

            // 4. Verify peal_analytics_snapshots is empty and delta_seq continues strictly above previous max
            yield* Effect.scoped(
              Effect.gen(function* verifySnapshotsAndSequence() {
                const sql = yield* SqlClient;

                const countRows = yield* sql<{ readonly cnt: string }>`
                SELECT count(*)::text AS cnt FROM public.peal_analytics_snapshots
              `;

                expect(Number(countRows[0]?.cnt ?? "-1")).toBe(0);

                const seqRows = yield* sql<{ readonly next_val: string }>`
                SELECT nextval(pg_get_serial_sequence('public.peal_analytics_snapshots', 'delta_seq'))::text AS next_val
              `;

                expect(Number(seqRows[0]?.next_val ?? "0")).toBeGreaterThan(
                  maxSeqBeforeBackup
                );
              }).pipe(Effect.provide(makePostgresSqlLayer(restoredUrl, 2)))
            );

            // 5 & 6. Boot Peal on restored DB: post, connections & decrypted OAuth token intact;
            //        recording metrics TWICE updates WorkspaceAnalytics both times (2000 -> 2001)
            yield* Effect.scoped(
              Effect.gen(function* verifyRestoredRuntimeAndAnalytics() {
                const auth = yield* AuthService;
                const vault = yield* TokenVault;
                const peal = yield* PealApi.Client;

                yield* auth.registerSession({
                  role: "owner",
                  secondFactor: true,
                  token: `bak_owner_restored_${suffix}`,
                  userId: ownerId,
                  workspaceId,
                });

                const ownerHeaders = Headers.fromInput({
                  authorization: `Bearer bak_owner_restored_${suffix}`,
                });

                const sysHeaders =
                  yield* auth.internalSystemHeaders("backup-e2e-resync");

                const postsView = yield* peal.WorkspacePosts.get(workspaceId, {
                  headers: ownerHeaders,
                });

                expect(postsView?.posts[postId]?.status).toBe("scheduled");

                const connectionsView = yield* peal.WorkspaceConnections.get(
                  workspaceId,
                  {
                    headers: ownerHeaders,
                  }
                );

                expect(
                  connectionsView?.connections[ytAccountId]?.platform
                ).toBe("youtube");
                expect(connectionsView?.connections[xAccountId]?.platform).toBe(
                  "x"
                );
                expect(
                  connectionsView?.connections[igAccountId]?.platform
                ).toBe("instagram");

                const decryptedToken = yield* vault.getSocialCredential(
                  ytAccountId,
                  { workspaceId }
                );

                expect(
                  Redacted.value(decryptedToken.credentials.accessToken)
                ).toBe(ytAccessToken);

                // Record metrics twice: WorkspaceAnalytics MUST reflect 2000 and then 2001
                yield* peal.RecordOrganicPostMetrics(
                  new RecordOrganicPostMetrics({
                    clicks: 50,
                    comments: 15,
                    externalPostId: `yt_video_${suffix}`,
                    impressions: 2000,
                    likes: 100,
                    metricKey: ytMetricKey,
                    platform: "youtube",
                    postId: null,
                    publishedAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
                    saves: 4,
                    shares: 6,
                    socialAccountId: ytAccountId,
                    source: "native",
                    syncedAt: DateTime.makeUnsafe("2026-12-22T14:00:00Z"),
                    views: 2000,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );

                const firstSync = yield* waitForWorkspaceAnalyticsViews(
                  peal,
                  workspaceId,
                  ownerHeaders,
                  ytMetricKey,
                  2000
                );

                expect(firstSync?.organicPosts[ytMetricKey]?.views).toBe(2000);

                yield* peal.RecordOrganicPostMetrics(
                  new RecordOrganicPostMetrics({
                    clicks: 55,
                    comments: 16,
                    externalPostId: `yt_video_${suffix}`,
                    impressions: 2001,
                    likes: 101,
                    metricKey: ytMetricKey,
                    platform: "youtube",
                    postId: null,
                    publishedAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
                    saves: 5,
                    shares: 7,
                    socialAccountId: ytAccountId,
                    source: "native",
                    syncedAt: DateTime.makeUnsafe("2026-12-22T15:00:00Z"),
                    views: 2001,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );

                const secondSync = yield* waitForWorkspaceAnalyticsViews(
                  peal,
                  workspaceId,
                  ownerHeaders,
                  ytMetricKey,
                  2001
                );

                expect(secondSync?.organicPosts[ytMetricKey]?.views).toBe(2001);
              }).pipe(
                Effect.provide(
                  buildPostgresStackLayer(Redacted.value(restoredUrl))
                )
              )
            );

            // 7. Restoring into a database that already exists / has tables is refused
            const refuseExit = yield* restoreBackup({
              backupId: backupResult.backupId,
              databaseUrl: sourceUrl,
              encryptionKey: BACKUP_ENCRYPTION_KEY,
              pathEnv: PATH_ENV,
              store: dirStore,
              targetDatabase: restoredDbName,
              workDir,
            }).pipe(Effect.exit);

            expect(Exit.isFailure(refuseExit)).toBe(true);

            if (Exit.isFailure(refuseExit)) {
              expect(String(refuseExit.cause)).toContain("already exists");
            }

            // Sanity-check parsePostgresConnection stays valid
            const parsed = yield* parsePostgresConnection(restoredUrl);
            expect(parsed.database).toBe(restoredDbName);
          } finally {
            yield* dropTestDatabases;
            rmSync(tempRoot, { force: true, recursive: true });
          }
        }).pipe(Effect.provide(BackupPlatformLayer)),
      60_000
    );

    it.live(
      "keeps every row of an existing target, and drops the database it created when a restore fails midway",
      () =>
        Effect.gen(function* runRestoreRollbackProof() {
          if (postgresUrl === undefined || postgresUrl.length === 0) {
            return;
          }

          const suffix = `${Date.now().toString(36)}_${Math.floor(Math.random() * 1000).toString(36)}`;
          const sourceDbName = `peal_rb_src_${suffix}`;
          const existingDbName = `peal_rb_keep_${suffix}`;
          const failedDbName = `peal_rb_fail_${suffix}`;
          const baseUrl = Redacted.make(postgresUrl);
          const tempRoot = mkdtempSync(path.join(tmpdir(), "peal-backup-rb-"));
          const workDir = path.join(tempRoot, "work");

          const runSql = (database: string, statements: readonly string[]) =>
            Effect.gen(function* runSqlStatements() {
              const url = yield* withPostgresDatabase(baseUrl, database);

              return yield* Effect.scoped(
                Effect.gen(function* executeStatements() {
                  const sql = yield* SqlClient;

                  return yield* Effect.all(
                    statements.map((statement) => sql.unsafe(statement)),
                    { concurrency: 1 }
                  );
                }).pipe(Effect.provide(makePostgresSqlLayer(url, 1)))
              );
            });

          const databaseExists = (database: string) =>
            runSql("postgres", [
              `SELECT datname FROM pg_database WHERE datname = '${database}'`,
            ]).pipe(Effect.map(([rows]) => (rows?.length ?? 0) > 0));

          const readKeptRows = runSql(existingDbName, [
            "SELECT id, name FROM public.customers ORDER BY id",
          ]);

          try {
            yield* runSql("postgres", [
              `CREATE DATABASE "${sourceDbName}"`,
              `CREATE DATABASE "${existingDbName}"`,
            ]);
            yield* runSql(sourceDbName, [
              "CREATE TABLE public.customers (id int PRIMARY KEY, name text NOT NULL)",
              "INSERT INTO public.customers VALUES (1, 'source one'), (2, 'source two')",
              "CREATE TABLE public.alchemy_domain_objects (object text, key text, value text, at bigint)",
              "INSERT INTO public.alchemy_domain_objects VALUES ('Peal.Post/p1', 'event/1', '{}', 1)",
            ]);
            yield* runSql(existingDbName, [
              "CREATE TABLE public.customers (id int PRIMARY KEY, name text NOT NULL)",
              "INSERT INTO public.customers VALUES (7, 'kept one'), (8, 'kept two'), (9, 'kept three')",
            ]);

            const store = yield* makeDirectoryBackupStore(
              path.join(tempRoot, "store")
            );

            const sourceUrl = yield* withPostgresDatabase(
              baseUrl,
              sourceDbName
            );

            const backup = yield* runBackupOnce({
              databaseUrl: sourceUrl,
              encryptionKey: BACKUP_ENCRYPTION_KEY,
              pathEnv: PATH_ENV,
              store,
              workDir,
            });

            const restoreInto = (backupId: string, targetDatabase: string) =>
              restoreBackup({
                backupId,
                databaseUrl: sourceUrl,
                encryptionKey: BACKUP_ENCRYPTION_KEY,
                pathEnv: PATH_ENV,
                store,
                targetDatabase,
                workDir,
              }).pipe(Effect.flip);

            // (a) An existing database is refused and left exactly as it was
            const rowsBefore = yield* readKeptRows;

            const refused = yield* restoreInto(backup.backupId, existingDbName);

            expect(refused.message).toContain("Refusing to restore");
            expect(yield* readKeptRows).toEqual(rowsBefore);
            expect(rowsBefore[0]).toHaveLength(3);

            // Copies the good backup under a new ID, with a changed part or manifest
            const goodKeys = backupObjectKeys(backup.backupId);

            const writeBrokenBackup = (
              backupId: string,
              change: {
                readonly domainCopy?: string;
                readonly tableCounts?: Readonly<Record<string, number>>;
              }
            ) =>
              Effect.gen(function* copyBackupWithChange() {
                const keys = backupObjectKeys(backupId);
                const database = yield* store.getBytes(goodKeys.database);

                const domainObjects =
                  change.domainCopy === undefined
                    ? yield* store.getBytes(goodKeys.domainObjects)
                    : yield* encryptBytes(
                        new TextEncoder().encode(change.domainCopy),
                        BACKUP_ENCRYPTION_KEY
                      );

                const goodManifest = yield* store
                  .getBytes(goodKeys.manifest)
                  .pipe(
                    Effect.flatMap((bytes) =>
                      decryptBytes(bytes, BACKUP_ENCRYPTION_KEY)
                    ),
                    Effect.flatMap(decodeBackupManifest)
                  );

                const manifest: BackupManifest = {
                  ...goodManifest,
                  backupId,
                  parts: {
                    database: {
                      ...goodManifest.parts.database,
                      key: keys.database,
                    },
                    domainObjects: {
                      bytes: domainObjects.byteLength,
                      key: keys.domainObjects,
                      sha256: new Bun.CryptoHasher("sha256")
                        .update(domainObjects)
                        .digest("hex"),
                    },
                  },
                  tableCounts: change.tableCounts ?? goodManifest.tableCounts,
                };

                yield* store.putBytes(keys.database, database);
                yield* store.putBytes(keys.domainObjects, domainObjects);
                yield* store.putBytes(
                  keys.manifest,
                  yield* encodeBackupManifest(manifest).pipe(
                    Effect.flatMap((bytes) =>
                      encryptBytes(bytes, BACKUP_ENCRYPTION_KEY)
                    )
                  )
                );
              });

            // (b) Both failures happen after CREATE DATABASE and pg_restore, so real tables exist by then
            const brokenCopyId = formatBackupId(
              DateTime.makeUnsafe("2026-12-01T00:00:00Z")
            );

            const wrongCountId = formatBackupId(
              DateTime.makeUnsafe("2026-12-02T00:00:00Z")
            );

            yield* writeBrokenBackup(brokenCopyId, {
              domainCopy: "Peal.Post/p1\tevent/1\t{}\tnot-a-number\n",
            });
            yield* writeBrokenBackup(wrongCountId, {
              tableCounts: { ...backup.manifest.tableCounts, customers: 3 },
            });

            const copyFailure = yield* restoreInto(brokenCopyId, failedDbName);
            expect(copyFailure.message).toContain("alchemy_domain_objects");
            expect(yield* databaseExists(failedDbName)).toBe(false);

            const countFailure = yield* restoreInto(wrongCountId, failedDbName);
            expect(countFailure.message).toContain(
              "Restore verification failed for public.customers: expected 3 rows, got 2"
            );
            expect(yield* databaseExists(failedDbName)).toBe(false);

            // The rollback touches nothing else
            expect(yield* databaseExists(sourceDbName)).toBe(true);
            expect(yield* readKeptRows).toEqual(rowsBefore);
          } finally {
            yield* runSql(
              "postgres",
              [sourceDbName, existingDbName, failedDbName].map(
                (name) => `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`
              )
            ).pipe(Effect.ignore);
            rmSync(tempRoot, { force: true, recursive: true });
          }
        }).pipe(Effect.provide(BackupPlatformLayer)),
      60_000
    );
  }
);
