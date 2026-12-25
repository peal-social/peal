import { describe, expect, it } from "@effect/vitest";
import {
  AdAccount,
  ChangeQueueSlots,
  CompactPostMetricSnapshot,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  EraseWorkspace,
  ForgetOrganicPostMetrics,
  PealApi,
  PostMetricKey,
  PostMetricSnapshot,
  PurgePostMetricSnapshot,
  RecordOrganicPostMetrics,
  RecordPaidCampaignSnapshot,
  RegisterWebhookEndpoint,
  SchedulePost,
  SyncAdAccountMonthSpend,
  workspacePaidCampaignKey,
} from "@peal/domain";
import {
  AdAdapterRegistryLive,
  AdCredentialStoreVaultLive,
  AuthService,
  AuthServiceLive,
  DOMAIN_REWRITE_RETENTION_MS,
  ErasureCascadeLive,
  MailerMemory,
  MediaStorageMemory,
  OperationalStore,
  OperationalStorePostgres,
  PealBetterAuth,
  PealBetterAuthLive,
  PealFullServerRoutes,
  PealRuntimePostgres,
  PlatformStoreLive,
  PostHogServiceMemory,
  PublicHttpFake,
  PublishDispatcherLive,
  ReconnectAlertsLive,
  SHORT_ANALYTICS_RETENTION_DAYS,
  ANALYTICS_RETENTION_DAYS,
  ServerConfigTest,
  SessionLive,
  SocialAdapterRegistryLive,
  TokenVault,
  TokenVaultLive,
  eraseWorkspaceCascade,
  invalidatePostgresObjectCacheForWorkspace,
  makeAdExecutorMemory,
  makePaymentProviderMemory,
  makePostgresPlatformStore,
  makePostgresSqlLayer,
  pruneDomainOrganicMetricsOnce,
  prunePostgresDomainRetentionOnce,
  runScheduledJobRetentionOnce,
  sha256Base64UrlUnpadded,
} from "@peal/server";
import type { PlatformStore } from "@peal/server";
import {
  AdAccountId,
  AdCampaignId,
  PostId,
  PostTargetId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"]?.trim();

const describePostgres = describe.skipIf(
  postgresUrl === undefined || postgresUrl.length === 0
);

const escapeLike = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

const seedAndFlushTargetViews = (input: {
  readonly auth: (typeof AuthService)["Service"];
  readonly ownerTarget: UserId;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly suffix: string;
  readonly wsTarget: WorkspaceId;
}) =>
  Effect.gen(function* runSeedAndFlushTargetViews() {
    yield* input.auth.registerSession({
      role: "owner",
      secondFactor: true,
      token: `pg_erase_owner_${input.suffix}`,
      userId: input.ownerTarget,
      workspaceId: input.wsTarget,
    });

    const targetOwnerHeaders = Headers.fromInput({
      authorization: `Bearer pg_erase_owner_${input.suffix}`,
    });

    const targetHookId = WebhookEndpointId.make(`wh_erase_${input.suffix}`);

    yield* input.peal.RegisterWebhookEndpoint(
      new RegisterWebhookEndpoint({
        endpointId: targetHookId,
        events: ["post.published"],
        secret: Redacted.make("whsec_synthetic_erase_target_012345"),
        url: "https://hooks.erase-target.example/peal",
        workspaceId: input.wsTarget,
      }),
      { consistency: "strong", headers: targetOwnerHeaders }
    );
    yield* input.peal.ChangeQueueSlots(
      new ChangeQueueSlots({
        add: [
          {
            dayOfWeek: 2,
            time: LocalTime.make({ hour: 11, minute: 0 }),
          },
        ],
        remove: [],
        timeZone: TimeZone.make("UTC"),
        workspaceId: input.wsTarget,
      }),
      { consistency: "strong", headers: targetOwnerHeaders }
    );

    for (let attempt = 0; attempt < 40; attempt += 1) {
      const [whReady, slotsReady] = yield* Effect.all([
        input.peal.WorkspaceWebhooks.get(input.wsTarget, {
          headers: targetOwnerHeaders,
        }),
        input.peal.WorkspaceQueueSlots.get(input.wsTarget, {
          headers: targetOwnerHeaders,
        }),
      ]);

      if (
        whReady?.endpoints[targetHookId] !== undefined &&
        (slotsReady?.slots.length ?? 0) === 1
      ) {
        break;
      }

      yield* Effect.sleep(Duration.millis(25));
    }
  });

const formatIsoFromMs = (ms: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(ms));

const verifyDeterministicAdvisoryLock = (
  platform: PlatformStore["Service"],
  suffix: string
) =>
  Effect.gen(function* runDeterministicLockCheck() {
    const sql = yield* SqlClient;
    const opStore = yield* OperationalStore;
    const detWsId = `ws_pg_snap_det_${suffix}`;
    const detIso = new Date().toISOString();

    const seedResult = yield* platform.recordAnalyticsSnapshots(detWsId, [
      {
        adAccountId: null,
        connectionId: "conn_det_seed",
        entityKey: "det_lock_target",
        payloadJson: JSON.stringify({
          likes: 1,
          platformPostId: "det_lock_target",
          syncedAt: detIso,
        }),
        platformOrNetwork: "instagram",
        profileId: null,
        scope: "organic_post" as const,
        syncedAt: detIso,
      },
    ]);

    const seedSeq = seedResult.latestSeq ?? 0;
    expect(seedSeq).toBeGreaterThan(0);

    const rowLockHeld = yield* Deferred.make<boolean>();
    const releaseRowLock = yield* Deferred.make<boolean>();

    const holdRowLockFiber = yield* Effect.forkDetach(
      sql.withTransaction(
        Effect.gen(function* holdTargetRowLock() {
          yield* sql`
            SELECT delta_seq
            FROM peal_analytics_snapshots
            WHERE workspace_id = ${detWsId}
              AND scope = 'organic_post'
              AND entity_key = 'det_lock_target'
            FOR UPDATE
          `;
          yield* Deferred.succeed(rowLockHeld, true);
          yield* Deferred.await(releaseRowLock);
        })
      )
    );

    yield* Deferred.await(rowLockHeld);

    // Start Writer A: inserts `det_writer_a` (allocating seq N) then blocks on `det_lock_target`
    const writerAFiber = yield* Effect.forkDetach(
      platform.recordAnalyticsSnapshots(detWsId, [
        {
          adAccountId: null,
          connectionId: "conn_det_a",
          entityKey: "det_writer_a",
          payloadJson: JSON.stringify({
            likes: 10,
            platformPostId: "det_writer_a",
            syncedAt: detIso,
          }),
          platformOrNetwork: "instagram",
          profileId: null,
          scope: "organic_post" as const,
          syncedAt: detIso,
        },
        {
          adAccountId: null,
          connectionId: "conn_det_seed",
          entityKey: "det_lock_target",
          payloadJson: JSON.stringify({
            likes: 2,
            platformPostId: "det_lock_target",
            syncedAt: detIso,
          }),
          platformOrNetwork: "instagram",
          profileId: null,
          scope: "organic_post" as const,
          syncedAt: detIso,
        },
      ])
    );

    // Wait until Writer A is actively blocked on the row lock in Postgres
    let writerABlocked = false;

    for (let attempt = 0; attempt < 200; attempt += 1) {
      const blocked = yield* sql<{ readonly cnt: number }>`
        SELECT count(*)::int AS cnt
        FROM pg_locks
        WHERE locktype = 'transactionid' AND NOT granted
      `;

      if ((blocked[0]?.cnt ?? 0) > 0) {
        writerABlocked = true;
        break;
      }

      yield* Effect.sleep(Duration.millis(5));
    }

    expect(writerABlocked).toBe(true);

    // Start Writer B: must block on `pg_advisory_xact_lock` until Writer A commits
    let writerBCommitted = false;

    const writerBFiber = yield* Effect.forkDetach(
      platform
        .recordAnalyticsSnapshots(detWsId, [
          {
            adAccountId: null,
            connectionId: "conn_det_b",
            entityKey: "det_writer_b",
            payloadJson: JSON.stringify({
              likes: 20,
              platformPostId: "det_writer_b",
              syncedAt: detIso,
            }),
            platformOrNetwork: "instagram",
            profileId: null,
            scope: "organic_post" as const,
            syncedAt: detIso,
          },
        ])
        .pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              writerBCommitted = true;
            })
          )
        )
    );

    // Wait until Writer B either blocks on the advisory lock OR commits (no-lock failure case)
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (writerBCommitted) {
        break;
      }

      const advisoryWaiters = yield* sql<{ readonly cnt: number }>`
        SELECT count(*)::int AS cnt
        FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
      `;

      if ((advisoryWaiters[0]?.cnt ?? 0) > 0) {
        break;
      }

      yield* Effect.sleep(Duration.millis(5));
    }

    // Poll delta cursor BEFORE Writer A commits:
    // - With the advisory lock: Writer B has NOT committed, so cursor stays at seedSeq.
    // - Without the advisory lock: Writer B committed seq N+1, cursor jumps past seq N!
    const detSeenKeys = new Set<string>();

    const midPoll = yield* platform.readAnalyticsDelta({
      includePaidAds: false,
      limit: 50,
      sinceSeq: seedSeq,
      workspaceId: detWsId,
    });

    for (const item of midPoll.items) {
      detSeenKeys.add(item.entityKey);
    }

    let detCursor = midPoll.nextSeq;

    // Release row lock so Writer A commits, then Writer B completes
    yield* Deferred.succeed(releaseRowLock, true);
    yield* Fiber.await(holdRowLockFiber);
    yield* Fiber.await(writerAFiber);
    yield* Fiber.await(writerBFiber);

    // Final poll from `detCursor`: MUST observe every written row (0 skipped)
    const finalPoll = yield* platform.readAnalyticsDelta({
      includePaidAds: false,
      limit: 50,
      sinceSeq: detCursor,
      workspaceId: detWsId,
    });

    for (const item of finalPoll.items) {
      detSeenKeys.add(item.entityKey);
    }

    detCursor = finalPoll.nextSeq;

    expect(detCursor).toBeGreaterThan(seedSeq);
    expect([...detSeenKeys].toSorted()).toEqual([
      "det_lock_target",
      "det_writer_a",
      "det_writer_b",
    ]);
    yield* opStore.deleteWorkspaceData(detWsId);
  });

const ScimRotateResponse = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
  })
);

const ScimUsersListResponse = Schema.fromJsonString(
  Schema.Struct({
    schemas: Schema.Array(Schema.String),
  })
);

const OAuthAppCreateResponse = Schema.fromJsonString(
  Schema.Struct({
    app: Schema.Struct({
      clientId: Schema.String,
      id: Schema.String,
      name: Schema.String,
    }),
    clientSecret: Schema.String,
  })
);

const EnterpriseStateResponse = Schema.fromJsonString(
  Schema.Struct({
    auditLogs: Schema.Array(Schema.Struct({ action: Schema.String })),
    developerLogs: Schema.Array(Schema.Struct({ endpoint: Schema.String })),
    oauthApps: Schema.Array(
      Schema.Struct({ clientId: Schema.String, name: Schema.String })
    ),
    saml: Schema.Struct({
      enabled: Schema.Boolean,
      entityId: Schema.String,
    }),
    scim: Schema.Struct({
      enabled: Schema.Boolean,
      tokenPrefix: Schema.String,
    }),
  })
);

const waitForWorkspaceAnalytics = (
  peal: (typeof PealApi.Client)["Service"],
  workspaceId: WorkspaceId,
  headers: Headers.Headers,
  predicate: (
    organicPosts: Readonly<Record<string, { readonly views: number }>>
  ) => boolean
) =>
  Effect.gen(function* pollWorkspaceAnalytics() {
    let view = yield* peal.WorkspaceAnalytics.get(workspaceId, { headers });

    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (predicate(view?.organicPosts ?? {})) {
        return view;
      }

      yield* Effect.sleep(Duration.millis(25));
      view = yield* peal.WorkspaceAnalytics.get(workspaceId, { headers });
    }

    return view;
  });

const seedPrHAccountsAndMetrics = (input: {
  readonly igAccount: SocialAccountId;
  readonly keepExtId: string;
  readonly keepKey: PostMetricKey;
  readonly nowMs: number;
  readonly otherIgAccount: SocialAccountId;
  readonly otherKey: PostMetricKey;
  readonly ownerHeaders: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly suffix: string;
  readonly sysHeaders: Headers.Headers;
  readonly targetExtId: string;
  readonly targetKey: PostMetricKey;
  readonly vault: TokenVault["Service"];
  readonly wsId: WorkspaceId;
  readonly wsOther: WorkspaceId;
  readonly ytAccount: SocialAccountId;
}) =>
  Effect.gen(function* runSeedPrHAccountsAndMetrics() {
    const recentAt = DateTime.makeUnsafe(input.nowMs - 60_000);
    const publishedAt = DateTime.makeUnsafe(input.nowMs - 3_600_000);

    yield* input.peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "PR H YouTube",
        externalAccountId: `yt_ext_${input.suffix}`,
        handle: `@yt_${input.suffix}`,
        loginKind: null,
        platform: "youtube",
        socialAccountId: input.ytAccount,
        tokenExpiresAt: null,
        vaultRef: `vault/yt_${input.suffix}`,
        workspaceId: input.wsId,
      }),
      { consistency: "strong", headers: input.ownerHeaders }
    );
    yield* input.peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "PR H Instagram",
        externalAccountId: `ig_ext_${input.suffix}`,
        handle: `@ig_${input.suffix}`,
        loginKind: null,
        platform: "instagram",
        socialAccountId: input.igAccount,
        tokenExpiresAt: null,
        vaultRef: `vault/ig_${input.suffix}`,
        workspaceId: input.wsId,
      }),
      { consistency: "strong", headers: input.ownerHeaders }
    );
    yield* input.vault.storeSocialCredential({
      accountRefId: input.ytAccount,
      credentials: {
        accessToken: Redacted.make(`tok_yt_${input.suffix}`),
        externalAccountId: `yt_ext_${input.suffix}`,
        handle: `@yt_${input.suffix}`,
      },
      expiresAtMs: null,
      platform: "youtube",
      refreshToken: null,
      scopes: "youtube.readonly",
      workspaceId: input.wsId,
      xAnalyticsOptIn: false,
    });
    yield* input.vault.storeSocialCredential({
      accountRefId: input.igAccount,
      credentials: {
        accessToken: Redacted.make(`tok_ig_${input.suffix}`),
        externalAccountId: `ig_ext_${input.suffix}`,
        handle: `@ig_${input.suffix}`,
      },
      expiresAtMs: null,
      platform: "instagram",
      refreshToken: null,
      scopes: "instagram_basic",
      workspaceId: input.wsId,
      xAnalyticsOptIn: false,
    });
    yield* input.vault.storeSocialCredential({
      accountRefId: input.otherIgAccount,
      credentials: {
        accessToken: Redacted.make(`tok_other_${input.suffix}`),
        externalAccountId: `other_ext_${input.suffix}`,
        handle: `@other_${input.suffix}`,
      },
      expiresAtMs: null,
      platform: "instagram",
      refreshToken: null,
      scopes: "instagram_basic",
      workspaceId: input.wsOther,
      xAnalyticsOptIn: false,
    });

    const record = (row: {
      readonly account: SocialAccountId;
      readonly clicks: number;
      readonly comments: number;
      readonly externalPostId: string;
      readonly impressions: number;
      readonly likes: number;
      readonly metricKey: PostMetricKey;
      readonly platform: "youtube" | "instagram";
      readonly saves: number;
      readonly shares: number;
      readonly views: number;
      readonly workspaceId: WorkspaceId;
    }) =>
      input.peal.RecordOrganicPostMetrics(
        new RecordOrganicPostMetrics({
          clicks: row.clicks,
          comments: row.comments,
          externalPostId: row.externalPostId,
          impressions: row.impressions,
          likes: row.likes,
          metricKey: row.metricKey,
          platform: row.platform,
          postId: null,
          publishedAt,
          saves: row.saves,
          shares: row.shares,
          socialAccountId: row.account,
          source: "native",
          syncedAt: recentAt,
          views: row.views,
          workspaceId: row.workspaceId,
        }),
        { consistency: "strong", headers: input.sysHeaders }
      );

    yield* record({
      account: input.ytAccount,
      clicks: 10,
      comments: 4,
      externalPostId: input.targetExtId,
      impressions: 900,
      likes: 111,
      metricKey: input.targetKey,
      platform: "youtube",
      saves: 2,
      shares: 3,
      views: 999,
      workspaceId: input.wsId,
    });
    yield* record({
      account: input.ytAccount,
      clicks: 14,
      comments: 7,
      externalPostId: input.targetExtId,
      impressions: 1200,
      likes: 222,
      metricKey: input.targetKey,
      platform: "youtube",
      saves: 5,
      shares: 6,
      views: 1456,
      workspaceId: input.wsId,
    });
    yield* record({
      account: input.igAccount,
      clicks: 3,
      comments: 2,
      externalPostId: input.keepExtId,
      impressions: 400,
      likes: 44,
      metricKey: input.keepKey,
      platform: "instagram",
      saves: 1,
      shares: 1,
      views: 410,
      workspaceId: input.wsId,
    });
    yield* record({
      account: input.otherIgAccount,
      clicks: 1,
      comments: 1,
      externalPostId: `other_keep_${input.suffix}`,
      impressions: 200,
      likes: 20,
      metricKey: input.otherKey,
      platform: "instagram",
      saves: 0,
      shares: 0,
      views: 210,
      workspaceId: input.wsOther,
    });
  });

const waitForSqlCondition = (
  predicate: Effect.Effect<boolean, unknown>,
  maxAttempts = 40
) =>
  Effect.gen(function* pollSqlCondition() {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const done = yield* predicate;

      if (done) {
        return true;
      }

      yield* Effect.sleep(Duration.millis(25));
    }

    return false;
  });

const makeLogCapture = () => {
  const entries: {
    readonly annotations: Readonly<Record<string, string>>;
    readonly message: string;
  }[] = [];

  const logger = Logger.make(({ fiber, message }) => {
    const normalized: Record<string, string> = {};

    for (const [k, v] of Object.entries(
      fiber.getRef(References.CurrentLogAnnotations)
    )) {
      normalized[k] = String(v);
    }

    entries.push({
      annotations: normalized,
      message: Array.isArray(message)
        ? message.map(String).join(" ")
        : String(message),
    });
  });

  return { entries, layer: Logger.layer([logger]) };
};

const countDomainRowsContaining = (
  sql: SqlClient,
  objectPattern: string,
  valuePattern: string
) =>
  sql<{ readonly cnt: number }>`
    SELECT count(*)::int AS cnt
    FROM alchemy_domain_objects
    WHERE object LIKE ${objectPattern}
      AND (starts_with(key, 'event:') OR starts_with(key, 'in:') OR starts_with(key, 'entry:'))
      AND value LIKE ${valuePattern}
  `.pipe(Effect.map((rows) => rows[0]?.cnt ?? 0));

const buildPostgresStackLayer = (databaseUrl: string) => {
  const redactedUrl = Redacted.make(databaseUrl);

  const cfg = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    billingEnabled: true,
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

describePostgres(
  "PostgreSQL 18 Durable Cluster & Better Auth Enterprise Persistence",
  () => {
    it.live(
      "persists domain aggregates, SAML/SCIM/OAuth 2.1, TokenVault, jobs, fingerprints, and GDPR erasure across cold restarts",
      () =>
        Effect.gen(function* runPostgresPersistenceE2e() {
          if (postgresUrl === undefined || postgresUrl.length === 0) {
            return;
          }

          const suffix = Date.now().toString(36);
          const workspaceId = WorkspaceId.make(`ws_pg_${suffix}`);
          const ownerId = UserId.make(`usr_pg_${suffix}`);
          const postId = PostId.make(`post_pg_${suffix}`);
          const targetId = PostTargetId.make(`tgt_pg_${suffix}`);
          const socialAccountId = SocialAccountId.make(`soc_pg_${suffix}`);
          const webhookEndpointId = WebhookEndpointId.make(`wh_pg_${suffix}`);
          const slug = `pg-durable-${suffix}`;

          let scimBearerToken = "";
          let createdClientId = "";

          // Boot 1: Create durable state and persist to PostgreSQL 18
          yield* Effect.scoped(
            Effect.gen(function* runBootOneScope() {
              const sharedContext = yield* Layer.build(
                buildPostgresStackLayer(postgresUrl)
              );

              const sharedLayer = Layer.succeedContext(sharedContext);

              const httpLayer = PealFullServerRoutes.pipe(
                Layer.provide(sharedLayer)
              );

              const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
                disableLogger: true,
              });

              yield* Effect.addFinalizer(() => Effect.promise(dispose));

              yield* Effect.gen(function* persistInBootOne() {
                const auth = yield* AuthService;
                const store = yield* OperationalStore;
                const vault = yield* TokenVault;
                const peal = yield* PealApi.Client;

                yield* store.upsertMembership({
                  email: `owner-${suffix}@peal.example`,
                  mfaEnabled: true,
                  name: "Durable Owner",
                  role: "owner",
                  userId: ownerId,
                  workspaceId,
                });
                yield* auth.registerSession({
                  secondFactor: true,
                  token: "pg_person_boot1",
                  userId: ownerId,
                });
                yield* auth.registerSession({
                  role: "owner",
                  secondFactor: true,
                  token: "pg_owner_boot1",
                  userId: ownerId,
                  workspaceId,
                });

                const personHeaders = Headers.fromInput({
                  authorization: "Bearer pg_person_boot1",
                });

                const ownerHeaders = Headers.fromInput({
                  authorization: "Bearer pg_owner_boot1",
                });

                yield* peal.CreateWorkspace(
                  new CreateWorkspace({
                    name: "Durable PG Workspace",
                    ownerId,
                    slug,
                    timeZone: TimeZone.make("Europe/Paris"),
                    workspaceId,
                  }),
                  { headers: personHeaders }
                );

                yield* peal.CreatePost(
                  new CreatePost({
                    idempotencyKey: `idem_pg_${suffix}`,
                    parts: [
                      {
                        mediaIds: [],
                        text: "Survives PostgreSQL 18 cold restart.",
                      },
                    ],
                    postId,
                    targets: [
                      {
                        platform: "linkedin",
                        socialAccountId,
                        targetId,
                      },
                    ],
                    workspaceId,
                  }),
                  { headers: ownerHeaders }
                );

                yield* peal.SchedulePost(
                  new SchedulePost({
                    postId,
                    revision: 0,
                    scheduledAt: DateTime.makeUnsafe("2026-12-24T10:00:00Z"),
                    timeZone: TimeZone.make("Europe/Paris"),
                    workspaceId,
                  }),
                  { headers: ownerHeaders }
                );

                yield* peal.RegisterWebhookEndpoint(
                  new RegisterWebhookEndpoint({
                    endpointId: webhookEndpointId,
                    events: ["post.published", "post.failed"],
                    secret: Redacted.make(
                      "whsec_synthetic_pg_durable_0123456789"
                    ),
                    url: "https://hooks.durable.example/peal",
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );

                yield* peal.ChangeQueueSlots(
                  new ChangeQueueSlots({
                    add: [
                      {
                        dayOfWeek: 1,
                        time: LocalTime.make({ hour: 9, minute: 30 }),
                      },
                    ],
                    remove: [],
                    timeZone: TimeZone.make("Europe/Paris"),
                    workspaceId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );

                yield* vault.storeSocialCredential({
                  accountRefId: socialAccountId,
                  credentials: {
                    accessToken: Redacted.make(
                      "super_secret_oauth_token_pg_18"
                    ),
                    externalAccountId: "urn:li:person:pg18",
                    handle: "@durable_pg18",
                  },
                  expiresAtMs: Date.now() + 86_400_000,
                  platform: "linkedin",
                  refreshToken: Redacted.make("refresh_token_pg_18"),
                  scopes: "w_member_social",
                  workspaceId,
                  xAnalyticsOptIn: false,
                });

                yield* store.enqueueJob({
                  fingerprint: `fp_job_${suffix}`,
                  id: `job_pg_${suffix}`,
                  kind: "publishPost",
                  maxAttempts: 3,
                  payloadJson: JSON.stringify({ postId, workspaceId }),
                  runAtMs: Date.now() - 5000,
                  targetRef: postId,
                  workspaceId,
                });

                const firstFp = yield* store.checkAndRecordFingerprint({
                  fingerprint: `fp_${suffix}`,
                  postId,
                  targetId,
                  ttlMs: 23 * 3600 * 1000,
                  workspaceId,
                });

                expect(firstFp.duplicate).toBe(false);

                yield* store.recordDeveloperLog({
                  createdAtIso: new Date().toISOString(),
                  endpoint: "https://hooks.durable.example/peal",
                  id: `dlog_${suffix}`,
                  kind: "webhook",
                  latencyMs: 42,
                  method: "POST",
                  requestSummary: "post.published",
                  responseSummary: "200 OK",
                  statusCode: 200,
                  workspaceId,
                });

                const samlRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/enterprise/${workspaceId}/saml`,
                        {
                          body: JSON.stringify({
                            certificate: "SHA-256 durable cert",
                            domain: "durable.example",
                            enabled: true,
                            entityId: "https://idp.durable.example/saml",
                            issuer: "https://idp.durable.example",
                            metadataUrl:
                              "https://idp.durable.example/metadata.xml",
                          }),
                          headers: {
                            authorization: "Bearer pg_owner_boot1",
                            "content-type": "application/json",
                          },
                          method: "PUT",
                        }
                      )
                    )
                );

                expect(samlRes.status).toBe(200);

                const savedSaml = yield* store.getSamlConfig(workspaceId);

                if (savedSaml !== null) {
                  yield* store.upsertSamlConfig({
                    ...savedSaml,
                    domainVerified: true,
                  });
                }

                const scimRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/enterprise/${workspaceId}/scim/rotate-token`,
                        {
                          headers: { authorization: "Bearer pg_owner_boot1" },
                          method: "POST",
                        }
                      )
                    )
                );

                expect(scimRes.status).toBe(200);

                const scimText = yield* Effect.promise(
                  async () => await scimRes.text()
                );

                const scimBody =
                  Schema.decodeSync(ScimRotateResponse)(scimText);

                scimBearerToken = scimBody.token;
                expect(scimBearerToken.startsWith("peal_scim_")).toBe(true);

                const oauthRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/enterprise/${workspaceId}/oauth-apps`,
                        {
                          body: JSON.stringify({
                            name: "Postgres Durable MCP Client",
                            redirectUri:
                              "https://mcp.durable.example/oauth/callback",
                            scopes: [
                              "openid",
                              "workspace:read",
                              "workspace:write",
                            ],
                          }),
                          headers: {
                            authorization: "Bearer pg_owner_boot1",
                            "content-type": "application/json",
                          },
                          method: "POST",
                        }
                      )
                    )
                );

                expect(oauthRes.status).toBe(201);

                const oauthText = yield* Effect.promise(
                  async () => await oauthRes.text()
                );

                const oauthBody = Schema.decodeSync(OAuthAppCreateResponse)(
                  oauthText
                );

                createdClientId = oauthBody.app.clientId;
                expect(oauthBody.clientSecret.length).toBeGreaterThan(10);

                // Wait briefly for async view projections to flush into alchemy_domain_objects
                for (let attempt = 0; attempt < 40; attempt += 1) {
                  const [
                    membersReady,
                    postsReady,
                    webhooksReady,
                    queueSlotsReady,
                  ] = yield* Effect.all([
                    peal.WorkspaceMembers.get(workspaceId, {
                      headers: ownerHeaders,
                    }),
                    peal.WorkspacePosts.get(workspaceId, {
                      headers: ownerHeaders,
                    }),
                    peal.WorkspaceWebhooks.get(workspaceId, {
                      headers: ownerHeaders,
                    }),
                    peal.WorkspaceQueueSlots.get(workspaceId, {
                      headers: ownerHeaders,
                    }),
                  ]);

                  if (
                    membersReady !== null &&
                    postsReady?.posts[postId]?.status === "scheduled" &&
                    webhooksReady?.endpoints[webhookEndpointId] !== undefined &&
                    (queueSlotsReady?.slots.length ?? 0) === 1
                  ) {
                    break;
                  }

                  yield* Effect.sleep(Duration.millis(25));
                }
              }).pipe(Effect.provide(sharedLayer));
            })
          );

          // Boot 2: Cold restart against the SAME PostgreSQL 18 database
          yield* Effect.scoped(
            Effect.gen(function* runBootTwoScope() {
              const sharedContext = yield* Layer.build(
                buildPostgresStackLayer(postgresUrl)
              );

              const sharedLayer = Layer.succeedContext(sharedContext);

              const httpLayer = PealFullServerRoutes.pipe(
                Layer.provide(sharedLayer)
              );

              const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, {
                disableLogger: true,
              });

              yield* Effect.addFinalizer(() => Effect.promise(dispose));

              yield* Effect.gen(function* verifyAfterColdRestart() {
                const auth = yield* AuthService;
                const store = yield* OperationalStore;
                const vault = yield* TokenVault;
                const peal = yield* PealApi.Client;

                yield* auth.registerSession({
                  role: "owner",
                  secondFactor: true,
                  token: "pg_owner_boot2",
                  userId: ownerId,
                  workspaceId,
                });

                const ownerHeaders = Headers.fromInput({
                  authorization: "Bearer pg_owner_boot2",
                });

                // 1. Domain views survived restart in alchemy_domain_objects
                const membersView = yield* peal.WorkspaceMembers.get(
                  workspaceId,
                  {
                    headers: ownerHeaders,
                  }
                );

                expect(membersView).not.toBeNull();
                expect(membersView?.name).toBe("Durable PG Workspace");
                expect(membersView?.slug).toBe(slug);

                const postsView = yield* peal.WorkspacePosts.get(workspaceId, {
                  headers: ownerHeaders,
                });

                expect(postsView).not.toBeNull();
                expect(postsView?.posts[postId]).toBeDefined();
                expect(postsView?.posts[postId]?.status).toBe("scheduled");

                const webhooksView = yield* peal.WorkspaceWebhooks.get(
                  workspaceId,
                  {
                    headers: ownerHeaders,
                  }
                );

                expect(webhooksView).not.toBeNull();
                expect(webhooksView?.endpoints[webhookEndpointId]?.url).toBe(
                  "https://hooks.durable.example/peal"
                );

                const queueSlotsView = yield* peal.WorkspaceQueueSlots.get(
                  workspaceId,
                  {
                    headers: ownerHeaders,
                  }
                );

                expect(queueSlotsView).not.toBeNull();
                expect(queueSlotsView?.slots).toEqual([
                  {
                    dayOfWeek: 1,
                    time: LocalTime.make({ hour: 9, minute: 30 }),
                  },
                ]);
                expect(queueSlotsView?.timeZone).toBe("Europe/Paris");

                // 2. AES-256-GCM TokenVault decryption survived restart
                const decrypted =
                  yield* vault.getSocialCredential(socialAccountId);

                expect(Redacted.value(decrypted.credentials.accessToken)).toBe(
                  "super_secret_oauth_token_pg_18"
                );

                // 3. Atomic 23h fingerprint dedupe survived restart
                const dupFp = yield* store.checkAndRecordFingerprint({
                  fingerprint: `fp_${suffix}`,
                  postId: PostId.make(`post_dup_${suffix}`),
                  targetId,
                  ttlMs: 23 * 3600 * 1000,
                  workspaceId,
                });

                expect(dupFp.duplicate).toBe(true);
                expect(dupFp.existingPostId).toBe(postId);

                // 4. FOR UPDATE SKIP LOCKED job claiming works on Postgres 18
                const claimed = yield* store.claimDueJobs("publishPost", 10);

                expect(
                  claimed.some((job) => job.id === `job_pg_${suffix}`)
                ).toBe(true);
                yield* store.completeJob(workspaceId, `job_pg_${suffix}`);

                // 5. Enterprise state survived restart
                const stateRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/enterprise/${workspaceId}/state`,
                        {
                          headers: { authorization: "Bearer pg_owner_boot2" },
                        }
                      )
                    )
                );

                expect(stateRes.status).toBe(200);

                const stateText = yield* Effect.promise(
                  async () => await stateRes.text()
                );

                const state = Schema.decodeSync(EnterpriseStateResponse)(
                  stateText
                );

                expect(state.saml.enabled).toBe(true);
                expect(state.saml.entityId).toBe(
                  "https://idp.durable.example/saml"
                );
                expect(state.scim.enabled).toBe(true);
                expect(
                  state.oauthApps.some(
                    (app) => app.clientId === createdClientId
                  )
                ).toBe(true);
                expect(
                  state.developerLogs.some((log) =>
                    log.endpoint.includes("durable.example")
                  )
                ).toBe(true);
                expect(state.auditLogs.length).toBeGreaterThanOrEqual(3);

                // 6. Live Better Auth SCIM 2.0 endpoint authenticates using persisted SCIM bearer token
                const scimUsersRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        "https://api.peal.example/api/auth/scim/v2/Users",
                        {
                          headers: {
                            authorization: `Bearer ${scimBearerToken}`,
                          },
                        }
                      )
                    )
                );

                expect(scimUsersRes.status).toBe(200);

                const scimUsersText = yield* Effect.promise(
                  async () => await scimUsersRes.text()
                );

                const scimUsers = Schema.decodeSync(ScimUsersListResponse)(
                  scimUsersText
                );

                expect(scimUsers.schemas.length).toBeGreaterThan(0);

                // 7. GDPR cascade erasure removes all workspace operational rows
                yield* store.deleteWorkspaceData(workspaceId);

                const afterEraseExit = yield* Effect.exit(
                  vault.getSocialCredential(socialAccountId)
                );

                expect(Exit.isFailure(afterEraseExit)).toBe(true);

                const stateAfterEraseRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/enterprise/${workspaceId}/state`,
                        {
                          headers: { authorization: "Bearer pg_owner_boot2" },
                        }
                      )
                    )
                );

                expect(stateAfterEraseRes.status).toBe(200);

                const stateAfterEraseText = yield* Effect.promise(
                  async () => await stateAfterEraseRes.text()
                );

                const stateAfterErase = Schema.decodeSync(
                  EnterpriseStateResponse
                )(stateAfterEraseText);

                expect(stateAfterErase.oauthApps.length).toBe(0);
                expect(stateAfterErase.auditLogs.length).toBe(0);
                expect(stateAfterErase.developerLogs.length).toBe(0);
              }).pipe(Effect.provide(sharedLayer));
            })
          );
        }),
      { timeout: 60_000 }
    );

    it.effect(
      "enforces strict single-claim concurrency (FOR UPDATE SKIP LOCKED) and single-winner fingerprint dedup across 10 parallel Postgres 18 workers",
      () =>
        Effect.gen(function* runPostgresConcurrencyStress() {
          if (postgresUrl === undefined || postgresUrl.trim().length === 0) {
            return;
          }

          const databaseUrl = postgresUrl.trim();
          const runSuffix = crypto.randomUUID().slice(0, 8);
          const wsId = `ws_pg_conc_${runSuffix}`;

          yield* Effect.scoped(
            Effect.gen(function* concurrencyBody() {
              const sqlLayer = makePostgresSqlLayer(Redacted.make(databaseUrl));

              const storeLayer = OperationalStorePostgres.pipe(
                Layer.provide(sqlLayer)
              );

              yield* Effect.gen(function* stressWorkers() {
                const store = yield* OperationalStore;
                const nowMs = Date.now();

                // 1. Enqueue 5 due publishPost jobs
                const jobIds = Array.from(
                  { length: 5 },
                  (_, idx) => `job_conc_${runSuffix}_${String(idx)}`
                );

                for (const jobId of jobIds) {
                  yield* store.enqueueJob({
                    fingerprint: `fp_job_${jobId}`,
                    id: jobId,
                    kind: "publishPost",
                    maxAttempts: 3,
                    payloadJson: "{}",
                    runAtMs: nowMs - 10_000,
                    targetRef: jobId,
                    workspaceId: wsId,
                  });
                }

                // 2. Race 10 concurrent workers claiming up to 5 jobs each
                const claimedBatches = yield* Effect.all(
                  Array.from({ length: 10 }, () =>
                    store.claimDueJobs("publishPost", 5)
                  ),
                  { concurrency: 10 }
                );

                const claimedForRun = claimedBatches
                  .flat()
                  .filter((job) => job.workspaceId === wsId)
                  .map((job) => job.id);

                expect(claimedForRun.length).toBe(5);
                expect(new Set(claimedForRun).size).toBe(5);

                // 3. Race 10 concurrent callers on the EXACT same publish fingerprint
                const sharedFingerprint = `fp_race_${runSuffix}`;

                const raceResults = yield* Effect.all(
                  Array.from({ length: 10 }, (_, idx) =>
                    store.checkAndRecordFingerprint({
                      fingerprint: sharedFingerprint,
                      postId: `post_race_${String(idx)}`,
                      targetId: `tgt_race_${String(idx)}`,
                      ttlMs: 60_000,
                      workspaceId: wsId,
                    })
                  ),
                  { concurrency: 10 }
                );

                const winners = raceResults
                  .map((res, idx) => ({ idx, res }))
                  .filter(({ res }) => !res.duplicate);

                const losers = raceResults.filter((res) => res.duplicate);

                expect(winners.length).toBe(1);
                expect(losers.length).toBe(9);

                const winnerPostId = `post_race_${String(winners[0]?.idx ?? -1)}`;

                for (const loser of losers) {
                  expect(loser.existingPostId).toBe(winnerPostId);
                }

                // 4. BUG-036: releaseFingerprint ignores wrong postId and releases for owner
                yield* store.releaseFingerprint(
                  sharedFingerprint,
                  "post_wrong_owner"
                );

                const stillLocked = yield* store.checkAndRecordFingerprint({
                  fingerprint: sharedFingerprint,
                  postId: "post_other",
                  targetId: "tgt_other",
                  ttlMs: 60_000,
                  workspaceId: wsId,
                });

                expect(stillLocked.duplicate).toBe(true);
                expect(stillLocked.existingPostId).toBe(winnerPostId);

                yield* store.releaseFingerprint(
                  sharedFingerprint,
                  winnerPostId
                );

                const reacquired = yield* store.checkAndRecordFingerprint({
                  fingerprint: sharedFingerprint,
                  postId: "post_retry_ok",
                  targetId: "tgt_retry_ok",
                  ttlMs: 60_000,
                  workspaceId: wsId,
                });

                expect(reacquired.duplicate).toBe(false);

                // 5. BUG-039: Completed jobs cannot be resurrected by failJob or enqueueJob
                const [completedJobId] = jobIds;

                if (completedJobId !== undefined) {
                  yield* store.completeJob(wsId, completedJobId);
                  yield* store.failJob(
                    wsId,
                    completedJobId,
                    "late timeout",
                    nowMs - 10_000
                  );
                  yield* store.enqueueJob({
                    fingerprint: `fp_job_${completedJobId}`,
                    id: completedJobId,
                    kind: "publishPost",
                    maxAttempts: 3,
                    payloadJson: "{}",
                    runAtMs: nowMs - 10_000,
                    targetRef: completedJobId,
                    workspaceId: wsId,
                  });

                  const reclaimed = yield* store.claimDueJobs(
                    "publishPost",
                    10
                  );

                  expect(
                    reclaimed.some((job) => job.id === completedJobId)
                  ).toBe(false);
                }

                // Clean up stress workspace rows
                yield* store.deleteWorkspaceData(wsId);
              }).pipe(Effect.provide(storeLayer));
            })
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "verifies live Postgres 18 cold-restart alarms (object column), wildcard-safe GDPR erasure in alchemy_domain_objects, Better Auth OAuth 2.1 & SAML persistence, and stale job lease takeover",
      () =>
        Effect.gen(function* runPgReviewRegressions() {
          if (postgresUrl === undefined || postgresUrl.length === 0) {
            return;
          }

          const suffix = `${String(Date.now())}_${Math.random().toString(16).slice(2, 6)}`;
          const slugSuffix = suffix.replaceAll("_", "-");
          // Intentionally use `_` + prefix-colliding sibling IDs to prove SQL LIKE escaping!
          const wsTarget = WorkspaceId.make(`ws_${suffix}`);
          const wsSiblingPrefix = WorkspaceId.make(`ws_${suffix}0`);
          const wsSiblingWild = WorkspaceId.make(`wsX${suffix}`);
          const ownerTarget = UserId.make(`usr_t_${suffix}`);
          const ownerSib1 = UserId.make(`usr_s1_${suffix}`);
          const ownerSib2 = UserId.make(`usr_s2_${suffix}`);
          const postTarget = PostId.make(`post_t_${suffix}`);
          const postSib = PostId.make(`post_s_${suffix}`);

          const stack1 = buildPostgresStackLayer(postgresUrl);
          let alarmObjectId = "";

          yield* Effect.scoped(
            Effect.gen(function* runBoot1() {
              const ctx = yield* Layer.build(stack1);
              const shared = Layer.succeedContext(ctx);

              const { dispose, handler } = HttpRouter.toWebHandler(
                PealFullServerRoutes.pipe(Layer.provide(shared)),
                { disableLogger: true }
              );

              yield* Effect.addFinalizer(() => Effect.promise(dispose));

              yield* Effect.gen(function* runPhase1() {
                const sql = yield* SqlClient;
                const store = yield* OperationalStore;
                const auth = yield* AuthService;
                const betterAuth = yield* PealBetterAuth;
                const peal = yield* PealApi.Client;

                const sysHeaders =
                  yield* auth.internalSystemHeaders("pg-review-test");

                const nowMs = Date.now();
                const nowIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

                // 1. Create target workspace + TWO sibling workspaces (prefix-colliding & `_`-wildcard-colliding)
                for (const [ws, owner, slug, postId] of [
                  [wsTarget, ownerTarget, `slug-t-${slugSuffix}`, postTarget],
                  [
                    wsSiblingPrefix,
                    ownerSib1,
                    `slug-s1-${slugSuffix}`,
                    postSib,
                  ],
                  [wsSiblingWild, ownerSib2, `slug-s2-${slugSuffix}`, null],
                ] as const) {
                  yield* peal.CreateWorkspace(
                    new CreateWorkspace({
                      name: `PG ${ws}`,
                      ownerId: owner,
                      slug,
                      timeZone: TimeZone.make("UTC"),
                      workspaceId: ws,
                    }),
                    { headers: sysHeaders }
                  );

                  yield* store.upsertMembership({
                    email: `${owner}@pg-review.example`,
                    mfaEnabled: false,
                    name: `Owner ${owner}`,
                    role: "owner",
                    userId: owner,
                    workspaceId: ws,
                  });

                  yield* store.saveMediaAsset({
                    byteSize: 42,
                    contentType: "image/png",
                    createdAtIso: nowIso,
                    fileName: "asset.png",
                    mediaAssetId: `med_${ws}`,
                    objectKey: `workspaces/${ws}/media/med_${ws}/asset.png`,
                    publicUrl: `/api/media/local/${ws}/med_${ws}`,
                    workspaceId: ws,
                  });

                  if (postId !== null) {
                    yield* peal.CreatePost(
                      new CreatePost({
                        idempotencyKey: `idem_${postId}`,
                        parts: [
                          {
                            mediaIds: [],
                            text: `Secret post content for ${ws}`,
                          },
                        ],
                        postId,
                        targets: [
                          {
                            platform: "linkedin",
                            socialAccountId: SocialAccountId.make(`soc_${ws}`),
                            targetId: PostTargetId.make(`tgt_${postId}`),
                          },
                        ],
                        workspaceId: ws,
                      }),
                      { headers: sysHeaders }
                    );
                  }
                }

                // Seed webhook endpoint and queue slots on wsTarget so both views are persisted before erasure
                yield* seedAndFlushTargetViews({
                  auth,
                  ownerTarget,
                  peal,
                  suffix,
                  wsTarget,
                });

                // Record a real domain object name from alchemy_domain_objects so we can test cold-restart alarm re-arming!
                const sibRows = yield* sql<{ readonly object: string }>`
                SELECT DISTINCT object FROM alchemy_domain_objects
                WHERE object LIKE ${`%/${escapeLike(wsSiblingPrefix)}`} ESCAPE '\\'
                LIMIT 1
              `;

                expect(sibRows.length).toBeGreaterThan(0);
                alarmObjectId = sibRows[0]?.object ?? "";

                // 2. Bug #2: Erase ONLY wsTarget via domain EraseWorkspace + eraseWorkspaceCascade
                yield* peal.EraseWorkspace(
                  new EraseWorkspace({
                    workspaceId: wsTarget,
                  }),
                  { headers: sysHeaders }
                );

                // Let in-flight aggregate outbox fibers settle before running the GDPR worker cascade
                yield* Effect.sleep(Duration.millis(120));

                const cascade = yield* eraseWorkspaceCascade({
                  actorUserId: ownerTarget,
                  workspaceId: wsTarget,
                });

                expect(cascade.purgedTables).toBe(27);

                // Verify alchemy_domain_objects: ZERO event/post/PII rows left for wsTarget,
                // ONLY PII-free `{"_tag":"Erased"}` meta tombstone remains!
                const targetRemaining = yield* sql<{
                  readonly key: string;
                  readonly object: string;
                  readonly value: string;
                }>`
                SELECT object, key, value FROM alchemy_domain_objects
                WHERE object LIKE ${`%/${escapeLike(wsTarget)}`} ESCAPE '\\'
                   OR object LIKE ${`%/${escapeLike(postTarget)}`} ESCAPE '\\'
                   OR value LIKE ${`%"workspaceId":"${escapeLike(wsTarget)}"%`} ESCAPE '\\'
              `;

                expect(
                  targetRemaining.some(
                    (row) =>
                      row.key === "meta" &&
                      row.value.includes('"_tag":"Erased"')
                  )
                ).toBe(true);

                for (const row of targetRemaining) {
                  expect(row.object).not.toContain("PostAggregate");
                  expect(row.object).not.toBe(
                    `Peal.WorkspaceWebhooksView/${wsTarget}`
                  );
                  expect(row.object).not.toBe(
                    `Peal.WorkspaceQueueSlotsView/${wsTarget}`
                  );
                  expect(row.key.startsWith("event:")).toBe(false);
                  expect(row.key.startsWith("outbox:")).toBe(false);
                  expect(row.value).not.toContain("Secret post content");
                  expect(row.value).not.toContain(
                    "whsec_synthetic_erase_target"
                  );
                }

                // Verify sibling workspaces (ws_...0 AND wsX...) are 100% UNTOUCHED!
                const sibPrefixCount = yield* sql<{ readonly cnt: number }>`
                SELECT COUNT(*)::int AS cnt FROM alchemy_domain_objects
                WHERE object LIKE ${`%/${escapeLike(wsSiblingPrefix)}`} ESCAPE '\\'
                   OR object LIKE ${`%/${escapeLike(postSib)}`} ESCAPE '\\'
              `;

                expect(sibPrefixCount[0]?.cnt ?? 0).toBeGreaterThanOrEqual(2);

                const sibWildCount = yield* sql<{ readonly cnt: number }>`
                SELECT COUNT(*)::int AS cnt FROM alchemy_domain_objects
                WHERE object LIKE ${`%/${escapeLike(wsSiblingWild)}`} ESCAPE '\\'
              `;

                expect(sibWildCount[0]?.cnt ?? 0).toBeGreaterThanOrEqual(1);

                const erasedMedia = yield* store.getMediaAsset(
                  wsTarget,
                  `med_${wsTarget}`
                );

                const sibPrefixMedia = yield* store.getMediaAsset(
                  wsSiblingPrefix,
                  `med_${wsSiblingPrefix}`
                );

                const sibWildMedia = yield* store.getMediaAsset(
                  wsSiblingWild,
                  `med_${wsSiblingWild}`
                );

                expect(erasedMedia).toBeNull();
                expect(sibPrefixMedia?.fileName).toBe("asset.png");
                expect(sibWildMedia?.fileName).toBe("asset.png");

                // 3. Bug #5: Live Postgres Better Auth OAuth 2.1 DCR + split-origin authorize redirect + Date revoked check
                const dcrRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        "https://api.peal.example/api/auth/oauth2/register",
                        {
                          body: JSON.stringify({
                            client_name: `PG MCP ${suffix}`,
                            grant_types: ["authorization_code"],
                            redirect_uris: ["https://mcp.client.example/cb"],
                            response_types: ["code"],
                            token_endpoint_auth_method: "none",
                          }),
                          headers: { "content-type": "application/json" },
                          method: "POST",
                        }
                      )
                    )
                );

                expect(dcrRes.status).toBe(201);

                const dcrText = yield* Effect.promise(
                  async () => await dcrRes.text()
                );

                const dcrBody = Schema.decodeUnknownSync(
                  Schema.fromJsonString(
                    Schema.Struct({ client_id: Schema.String })
                  )
                )(dcrText);

                const authzRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        `https://api.peal.example/api/auth/oauth2/authorize?client_id=${encodeURIComponent(dcrBody.client_id)}&redirect_uri=${encodeURIComponent("https://mcp.client.example/cb")}&response_type=code&scope=workspace:read&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256`
                      )
                    )
                );

                expect(authzRes.status).toBe(302);
                expect(
                  (authzRes.headers.get("location") ?? "").startsWith(
                    "https://app.peal.example/login"
                  )
                ).toBe(true);

                // Sign up real Better Auth user in Postgres for FK-safe OAuth & SAML persistence
                const signupEmail = `pg-owner-${suffix}@peal.example`;

                const signupRes = yield* Effect.promise(
                  async () =>
                    await handler(
                      new Request(
                        "https://api.peal.example/api/auth/sign-up/email",
                        {
                          body: JSON.stringify({
                            email: signupEmail,
                            name: "PG Owner",
                            password: "StrongPassword!1234",
                          }),
                          headers: { "content-type": "application/json" },
                          method: "POST",
                        }
                      )
                    )
                );

                expect(signupRes.status).toBe(200);

                const signupText = yield* Effect.promise(
                  async () => await signupRes.text()
                );

                const signupBody = Schema.decodeUnknownSync(
                  Schema.fromJsonString(
                    Schema.Struct({
                      user: Schema.Struct({ id: Schema.String }),
                    })
                  )
                )(signupText);

                const realUserId = signupBody.user.id;
                const rawPgOpaque = `pg_opaque_${suffix}`;

                const hashedPgOpaque =
                  yield* sha256Base64UrlUnpadded(rawPgOpaque);

                yield* Effect.promise(async () => {
                  const baCtx = await betterAuth.auth.$context;

                  const grantedAt = new Date();
                  await baCtx.adapter.create({
                    data: {
                      clientId: dcrBody.client_id,
                      createdAt: grantedAt,
                      referenceId: `ws_pg_oauth_${suffix}`,
                      scopes: ["workspace:read"],
                      updatedAt: grantedAt,
                      userId: realUserId,
                    },
                    model: "oauthConsent",
                  });
                  await baCtx.adapter.create({
                    data: {
                      clientId: dcrBody.client_id,
                      createdAt: grantedAt,
                      expiresAt: new Date(Date.now() + 3_600_000),
                      referenceId: `ws_pg_oauth_${suffix}`,
                      scopes: ["workspace:read"],
                      token: hashedPgOpaque,
                      userId: realUserId,
                    },
                    model: "oauthAccessToken",
                  });
                });

                const activeIntrospect =
                  yield* betterAuth.verifyOAuthBearer(rawPgOpaque);

                expect(activeIntrospect.active).toBe(true);

                // Revoke with real Postgres timestamp (Date) -> verifyOAuthBearer MUST return active: false!
                yield* Effect.promise(async () => {
                  const baCtx = await betterAuth.auth.$context;

                  await baCtx.adapter.update({
                    model: "oauthAccessToken",
                    update: { revoked: new Date() },
                    where: [{ field: "token", value: hashedPgOpaque }],
                  });
                });

                const revokedIntrospect =
                  yield* betterAuth.verifyOAuthBearer(rawPgOpaque);

                expect(revokedIntrospect.active).toBe(false);

                // 4. Bug #6: Live Postgres SAML provider persists callbackUrl = appUrl/ (NOT acsUrl!)
                const samlProviderId = `peal_${wsSiblingPrefix}`;

                yield* betterAuth.registerSamlProvider({
                  acsUrl: `https://api.peal.example/api/auth/sso/saml2/sp/acs/${samlProviderId}`,
                  certificate:
                    "-----BEGIN CERTIFICATE-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A\n-----END CERTIFICATE-----",
                  domain: `pg-${slugSuffix}.example`,
                  domainVerified: true,
                  entityId: `https://api.peal.example/saml/${wsSiblingPrefix}`,
                  entryPoint: "https://idp.pg.example/sso",
                  issuer: "https://idp.pg.example/issuer",
                  ownerUserId: realUserId,
                  providerId: samlProviderId,
                  workspaceId: wsSiblingPrefix,
                });

                const samlDbRows = yield* sql<{ readonly samlConfig: string }>`
                SELECT "samlConfig" FROM "ssoProvider" WHERE "providerId" = ${samlProviderId}
              `;

                expect(samlDbRows.length).toBe(1);
                expect(samlDbRows[0]?.samlConfig ?? "").toContain(
                  '"callbackUrl":"https://app.peal.example/"'
                );
                expect(samlDbRows[0]?.samlConfig ?? "").toContain(
                  '"entryPoint":"https://idp.pg.example/sso"'
                );

                // 5. Stale job lease takeover on live Postgres 18 (`lease_expires_at <= now()`)
                const leaseJobId = `job_lease_${suffix}`;

                yield* store.enqueueJob({
                  fingerprint: null,
                  id: leaseJobId,
                  kind: "liveVerification",
                  maxAttempts: 3,
                  payloadJson: "{}",
                  runAtMs: nowMs - 5000,
                  targetRef: "tgt_lease",
                  workspaceId: wsSiblingPrefix,
                });

                const firstClaim = yield* store.claimDueJobs(
                  "liveVerification",
                  5,
                  15
                );

                expect(
                  firstClaim.some(
                    (j) => j.id === leaseJobId && j.attempts === 1
                  )
                ).toBe(true);

                yield* Effect.sleep(Duration.millis(50));

                const takeoverClaim = yield* store.claimDueJobs(
                  "liveVerification",
                  5,
                  60_000
                );

                expect(
                  takeoverClaim.some(
                    (j) => j.id === leaseJobId && j.attempts === 2
                  )
                ).toBe(true);

                // 6. Bug #1 setup: Seed an overdue `~alarm` row on a real declared object in Postgres 18
                expect(alarmObjectId.length).toBeGreaterThan(0);

                yield* sql`
                INSERT INTO alchemy_domain_objects (object, key, value, at)
                VALUES (${alarmObjectId}, '~alarm', ${String(nowMs - 1000)}, ${nowMs - 1000})
                ON CONFLICT (object, key) DO UPDATE SET value = excluded.value, at = excluded.at
              `;
              }).pipe(Effect.provide(shared));
            })
          );

          // Cold restart #2: PostgresClusterRuntime queries `object` (NOT `id`) and re-arms/clears the persisted `~alarm`!
          const stack2 = buildPostgresStackLayer(postgresUrl);

          yield* Effect.scoped(
            Effect.gen(function* runBoot2() {
              const ctx = yield* Layer.build(stack2);
              const shared = Layer.succeedContext(ctx);

              yield* Effect.gen(function* runPhase2() {
                const sql = yield* SqlClient;
                const store = yield* OperationalStore;
                const peal = yield* PealApi.Client;
                const auth = yield* AuthService;
                const betterAuth = yield* PealBetterAuth;

                const sysHeaders =
                  yield* auth.internalSystemHeaders("pg-review-cold");

                // Give background alarm re-arm queue a moment to execute on boot
                yield* Effect.sleep(Duration.millis(350));

                const remainingAlarms = yield* sql<{ readonly object: string }>`
                SELECT object FROM alchemy_domain_objects
                WHERE object = ${alarmObjectId} AND key = '~alarm'
              `;

                expect(remainingAlarms.length).toBe(0);

                // Verify ErasedWorkspaceStaysErased STILL holds across cold restart!
                const recreateExit = yield* Effect.exit(
                  peal.CreateWorkspace(
                    new CreateWorkspace({
                      name: "Resurrected",
                      ownerId: ownerTarget,
                      slug: `slug-t-${slugSuffix}`,
                      timeZone: TimeZone.make("UTC"),
                      workspaceId: wsTarget,
                    }),
                    { headers: sysHeaders }
                  )
                );

                expect(Exit.isFailure(recreateExit)).toBe(true);

                // Clean up sibling test rows
                yield* betterAuth.deleteWorkspaceAuthData(wsSiblingPrefix);
                yield* store.deleteWorkspaceData(wsSiblingPrefix);
                yield* store.deleteWorkspaceData(wsSiblingWild);
              }).pipe(Effect.provide(shared));
            })
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "serializes concurrent analytics snapshot writers against a polling delta reader (200 rows, zero skipped), migrates uidx_peal_analytics_entity on boot, and enforces Postgres retention + X cleanup",
      () =>
        Effect.gen(function* runPgAnalyticsSnapshotPersistence() {
          if (postgresUrl === undefined || postgresUrl.length === 0) {
            return;
          }

          const suffix = `${String(Date.now())}_${Math.random().toString(16).slice(2, 6)}`;
          const wsId = `ws_pg_snap_${suffix}`;
          const wsOther = `ws_pg_snap_other_${suffix}`;
          const sqlLayer = makePostgresSqlLayer(Redacted.make(postgresUrl), 8);

          const storesLayer = Layer.mergeAll(
            sqlLayer,
            OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
            PlatformStoreLive.pipe(Layer.provide(sqlLayer))
          );

          yield* Effect.scoped(
            Effect.gen(function* verifyAnalyticsOnPostgres() {
              const sql = yield* SqlClient;
              const opStore = yield* OperationalStore;

              // 1. Boot migration: drop uidx_peal_analytics_entity and verify makePostgresPlatformStore recreates it
              yield* sql`DROP INDEX IF EXISTS uidx_peal_analytics_entity`;

              const beforeBoot = yield* sql<{ readonly idx: string | null }>`
                SELECT to_regclass('uidx_peal_analytics_entity')::text AS idx
              `;

              expect(beforeBoot[0]?.idx ?? null).toBeNull();

              const platform = yield* makePostgresPlatformStore(sql);

              const afterBoot = yield* sql<{ readonly idx: string | null }>`
                SELECT to_regclass('uidx_peal_analytics_entity')::text AS idx
              `;

              expect(afterBoot[0]?.idx ?? null).toBe(
                "uidx_peal_analytics_entity"
              );

              // 2a. Deterministic advisory-lock proof (100% failure if pg_advisory_xact_lock is removed)
              yield* verifyDeterministicAdvisoryLock(platform, suffix);

              // 2b. Two concurrent writers + continuous polling reader across 200 rows -> zero skipped
              const nowIso = new Date().toISOString();
              const expectedKeys = new Set<string>();

              const writerBatches = (writerId: string) =>
                Array.from({ length: 20 }, (_batch, batchIdx) =>
                  Array.from({ length: 5 }, (_item, itemIdx) => {
                    const postIdx = batchIdx * 5 + itemIdx;
                    const entityKey = `conn_${writerId}:post_${String(postIdx)}:2026-12-18`;
                    expectedKeys.add(entityKey);

                    return {
                      adAccountId: null,
                      connectionId: `conn_${writerId}`,
                      entityKey,
                      payloadJson: JSON.stringify({
                        likes: postIdx + 1,
                        platformPostId: `post_${String(postIdx)}`,
                        syncedAt: nowIso,
                      }),
                      platformOrNetwork: "instagram",
                      profileId: null,
                      scope: "organic_post" as const,
                      syncedAt: nowIso,
                    };
                  })
                );

              const batchesA = writerBatches("a");
              const batchesB = writerBatches("b");
              expect(expectedKeys.size).toBe(200);

              let writersDone = false;
              const seenKeys = new Set<string>();

              const pollFiber = yield* Effect.forkDetach(
                Effect.gen(function* pollDeltaLoop() {
                  let cursor = 0;
                  let quietPasses = 0;

                  while (true) {
                    const page = yield* platform.readAnalyticsDelta({
                      includePaidAds: false,
                      limit: 25,
                      sinceSeq: cursor,
                      workspaceId: wsId,
                    });

                    for (const item of page.items) {
                      seenKeys.add(item.entityKey);
                    }

                    cursor = page.nextSeq;

                    if (page.items.length === 0) {
                      if (writersDone) {
                        quietPasses += 1;

                        if (quietPasses >= 3) {
                          break;
                        }
                      }

                      yield* Effect.sleep(Duration.millis(5));
                    } else {
                      quietPasses = 0;
                    }
                  }
                })
              );

              yield* Effect.all(
                [
                  Effect.gen(function* runWriterA() {
                    for (const batch of batchesA) {
                      yield* platform.recordAnalyticsSnapshots(wsId, batch);
                    }
                  }),
                  Effect.gen(function* runWriterB() {
                    for (const batch of batchesB) {
                      yield* platform.recordAnalyticsSnapshots(wsId, batch);
                    }
                  }),
                ],
                { concurrency: 2 }
              );
              writersDone = true;
              yield* Fiber.await(pollFiber);

              expect(seenKeys.size).toBe(200);

              for (const key of expectedKeys) {
                expect(seenKeys.has(key)).toBe(true);
              }

              // 3. Unchanged batch does not advance deltaSeq; changed updates in place with higher seq
              const beforeSeqPage = yield* platform.readAnalyticsDelta({
                includePaidAds: false,
                limit: 1,
                sinceSeq: 0,
                workspaceId: wsId,
              });

              const [firstRow] = beforeSeqPage.items;
              expect(firstRow).toBeDefined();

              if (firstRow !== undefined) {
                const unchangedRes = yield* platform.recordAnalyticsSnapshots(
                  wsId,
                  [
                    {
                      connectionId: firstRow.connectionId,
                      entityKey: firstRow.entityKey,
                      payloadJson: firstRow.payloadJson.replace(
                        nowIso,
                        "2026-12-18T23:59:59.000Z"
                      ),
                      platformOrNetwork: firstRow.platformOrNetwork,
                      scope: firstRow.scope,
                      syncedAt: "2026-12-18T23:59:59.000Z",
                    },
                  ]
                );

                expect(unchangedRes.written).toBe(0);
                expect(unchangedRes.latestSeq).toBeNull();

                const changedRes = yield* platform.recordAnalyticsSnapshots(
                  wsId,
                  [
                    {
                      connectionId: firstRow.connectionId,
                      entityKey: firstRow.entityKey,
                      payloadJson: JSON.stringify({
                        likes: 9999,
                        platformPostId: "post_0",
                        syncedAt: "2026-12-18T23:59:59.000Z",
                      }),
                      platformOrNetwork: firstRow.platformOrNetwork,
                      scope: firstRow.scope,
                      syncedAt: "2026-12-18T23:59:59.000Z",
                    },
                  ]
                );

                expect(changedRes.written).toBe(1);
                expect(changedRes.latestSeq).not.toBeNull();
                expect((changedRes.latestSeq ?? 0) > firstRow.deltaSeq).toBe(
                  true
                );
              }

              // 4. Postgres deleteAnalyticsSnapshotsNotIn & pruneAnalyticsSnapshots (rules 1, 2, 3)
              yield* opStore.deleteWorkspaceData(wsId);
              const baseNowMs = Date.UTC(2026, 11, 20, 12, 0, 0);
              const dayMs = 24 * 60 * 60 * 1000;

              const shortBoundary =
                baseNowMs - SHORT_ANALYTICS_RETENTION_DAYS * dayMs;

              const defaultBoundary =
                baseNowMs - ANALYTICS_RETENTION_DAYS * dayMs;

              for (const token of [
                {
                  accountKind: "social" as const,
                  accountRefId: `conn_yt_${suffix}`,
                  platform: "youtube",
                  workspaceId: wsId,
                  xAnalyticsOptIn: false,
                },
                {
                  accountKind: "social" as const,
                  accountRefId: `conn_x_in_${suffix}`,
                  platform: "x",
                  workspaceId: wsId,
                  xAnalyticsOptIn: true,
                },
                {
                  accountKind: "social" as const,
                  accountRefId: `conn_x_out_${suffix}`,
                  platform: "x",
                  workspaceId: wsId,
                  xAnalyticsOptIn: false,
                },
                {
                  accountKind: "social" as const,
                  accountRefId: `conn_ig_${suffix}`,
                  platform: "instagram",
                  workspaceId: wsId,
                  xAnalyticsOptIn: false,
                },
                {
                  accountKind: "social" as const,
                  accountRefId: `conn_other_${suffix}`,
                  platform: "instagram",
                  workspaceId: wsOther,
                  xAnalyticsOptIn: false,
                },
              ]) {
                yield* opStore.saveEncryptedToken({
                  accessTokenCiphertext: "enc",
                  accountKind: token.accountKind,
                  accountRefId: token.accountRefId,
                  expiresAtMs: null,
                  externalAccountId: `ext_${token.accountRefId}`,
                  handle: `@${token.accountRefId}`,
                  loginCustomerId: null,
                  platform: token.platform,
                  refreshTokenCiphertext: null,
                  scopes: "read",
                  serviceUrl: null,
                  workspaceId: token.workspaceId,
                  xAnalyticsOptIn: token.xAnalyticsOptIn,
                });
              }

              yield* platform.recordAnalyticsSnapshots(wsId, [
                {
                  connectionId: `conn_x_in_${suffix}`,
                  entityKey: "x_post_1",
                  payloadJson: JSON.stringify({ platformPostId: "xp_1" }),
                  platformOrNetwork: "x",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(shortBoundary + 5000),
                },
                {
                  connectionId: `conn_x_in_${suffix}`,
                  entityKey: "x_post_2",
                  payloadJson: JSON.stringify({ platformPostId: "xp_2" }),
                  platformOrNetwork: "x",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(shortBoundary + 5000),
                },
                {
                  connectionId: `conn_yt_${suffix}`,
                  entityKey: "yt_old",
                  payloadJson: JSON.stringify({ platformPostId: "yt_1" }),
                  platformOrNetwork: "youtube",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(shortBoundary - 5000),
                },
                {
                  connectionId: `conn_x_out_${suffix}`,
                  entityKey: "x_optout",
                  payloadJson: JSON.stringify({ platformPostId: "xp_3" }),
                  platformOrNetwork: "x",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(baseNowMs - 1000),
                },
                {
                  connectionId: `conn_ig_${suffix}`,
                  entityKey: "ig_keep",
                  payloadJson: JSON.stringify({ platformPostId: "ig_1" }),
                  platformOrNetwork: "instagram",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(defaultBoundary + 5000),
                },
                {
                  connectionId: `conn_ig_${suffix}`,
                  entityKey: "ig_old",
                  payloadJson: JSON.stringify({ platformPostId: "ig_2" }),
                  platformOrNetwork: "instagram",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(defaultBoundary - 5000),
                },
                {
                  connectionId: `conn_missing_${suffix}`,
                  entityKey: "disconnected_row",
                  payloadJson: JSON.stringify({ platformPostId: "ig_3" }),
                  platformOrNetwork: "instagram",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(baseNowMs - 1000),
                },
              ]);
              yield* platform.recordAnalyticsSnapshots(wsOther, [
                {
                  connectionId: `conn_other_${suffix}`,
                  entityKey: "other_keep",
                  payloadJson: JSON.stringify({ platformPostId: "o_1" }),
                  platformOrNetwork: "instagram",
                  scope: "organic_post",
                  syncedAt: formatIsoFromMs(baseNowMs - 1000),
                },
              ]);

              // X cleanup: keep only xp_1 -> deletes xp_2
              const xRemoved = yield* platform.deleteAnalyticsSnapshotsNotIn({
                connectionId: `conn_x_in_${suffix}`,
                platformPostIds: ["xp_1"],
                workspaceId: wsId,
              });

              expect(xRemoved).toBe(1);

              // Prune enforces 29d, 90d, missing token, and X opt-out on real Postgres
              const pruned = yield* platform.pruneAnalyticsSnapshots(baseNowMs);
              expect(pruned).toBeGreaterThanOrEqual(4);

              const keptWs = yield* platform.listAnalyticsSnapshots({
                limit: 50,
                scope: "organic_post",
                workspaceId: wsId,
              });

              expect(keptWs.items.map((r) => r.entityKey).toSorted()).toEqual([
                "ig_keep",
                "x_post_1",
              ]);

              const keptOther = yield* platform.listAnalyticsSnapshots({
                limit: 50,
                scope: "organic_post",
                workspaceId: wsOther,
              });

              expect(keptOther.items.map((r) => r.entityKey)).toEqual([
                "other_keep",
              ]);

              // Empty X list deletes remaining X row
              const xCleared = yield* platform.deleteAnalyticsSnapshotsNotIn({
                connectionId: `conn_x_in_${suffix}`,
                platformPostIds: [],
                workspaceId: wsId,
              });

              expect(xCleared).toBe(1);

              yield* opStore.deleteWorkspaceData(wsId);
              yield* opStore.deleteWorkspaceData(wsOther);
            }).pipe(Effect.provide(storesLayer))
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "PR H: compacts and purges forgotten PostMetricSnapshot events & WorkspaceAnalytics history from alchemy_domain_objects and re-records cleanly without seq-1 collision",
      () =>
        Effect.gen(function* runDomainOrganicCompactionTest() {
          const databaseUrl = postgresUrl;

          if (databaseUrl === undefined || databaseUrl.length === 0) {
            return;
          }

          const suffix = `prh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const wsId = WorkspaceId.make(`ws_prh_${suffix}`);
          const wsOther = WorkspaceId.make(`ws_prh_other_${suffix}`);
          const ownerId = UserId.make(`usr_prh_${suffix}`);
          const ytAccount = SocialAccountId.make(`sa_prh_yt_${suffix}`);
          const igAccount = SocialAccountId.make(`sa_prh_ig_${suffix}`);

          const otherIgAccount = SocialAccountId.make(
            `sa_prh_other_ig_${suffix}`
          );

          const targetExtId = `yt_expire_${suffix}`;
          const keepExtId = `ig_keep_${suffix}`;
          const targetKey = PostMetricKey.make(`${ytAccount}:${targetExtId}`);
          const keepKey = PostMetricKey.make(`${igAccount}:${keepExtId}`);

          const otherKey = PostMetricKey.make(
            `${otherIgAccount}:other_keep_${suffix}`
          );

          const stackLayer = buildPostgresStackLayer(databaseUrl);

          yield* Effect.scoped(
            Effect.gen(function* verifyPostgresDomainCompaction() {
              const peal = yield* PealApi.Client;
              const auth = yield* AuthService;
              const sql = yield* SqlClient;
              const opStore = yield* OperationalStore;
              const vault = yield* TokenVault;
              const snapshots = yield* PostMetricSnapshot;

              const sysHeaders =
                yield* auth.internalSystemHeaders("pg-prh-test");

              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: `tok_prh_owner_${suffix}`,
                userId: ownerId,
                workspaceId: wsId,
              });

              const ownerHeaders = Headers.fromInput({
                authorization: `Bearer tok_prh_owner_${suffix}`,
              });

              const nowMs = Date.now();
              const publishedAt = DateTime.makeUnsafe(nowMs - 3_600_000);

              yield* seedPrHAccountsAndMetrics({
                igAccount,
                keepExtId,
                keepKey,
                nowMs,
                otherIgAccount,
                otherKey,
                ownerHeaders,
                peal,
                suffix,
                sysHeaders,
                targetExtId,
                targetKey,
                vault,
                wsId,
                wsOther,
                ytAccount,
              });

              yield* waitForWorkspaceAnalytics(
                peal,
                wsId,
                sysHeaders,
                (posts) =>
                  posts[targetKey]?.views === 1456 &&
                  posts[keepKey]?.views === 410
              );

              const eventRowsBefore = yield* sql<{ readonly key: string }>`
                SELECT key FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${targetKey}`}
                  AND starts_with(key, 'event:')
              `;

              expect(eventRowsBefore.length).toBe(2);

              // 1. Forget + Compact + Purge targetKey
              yield* peal.ForgetOrganicPostMetrics(
                new ForgetOrganicPostMetrics({
                  metricKey: targetKey,
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers: sysHeaders }
              );

              const compactReceipt = yield* snapshots.compact(
                targetKey,
                CompactPostMetricSnapshot
              );

              expect(compactReceipt.compacted).toBe(3);

              const eventRowsAfterCompact = yield* sql<{
                readonly key: string;
              }>`
                SELECT key FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${targetKey}`}
                  AND starts_with(key, 'event:')
              `;

              expect(eventRowsAfterCompact.length).toBe(0);

              const rewriteReceipt = yield* snapshots.rewrite(
                targetKey,
                new PurgePostMetricSnapshot()
              );

              yield* snapshots.rewritten(rewriteReceipt, {
                timeout: Duration.seconds(10),
              });

              // Verify ZERO OrganicPostMetricsRecorded rows remain for targetKey on either aggregate or WorkspaceAnalyticsViewV1!
              const viewV2Rows = yield* sql<{ readonly object: string }>`
                SELECT DISTINCT object FROM alchemy_domain_objects
                WHERE object = ${`Peal.WorkspaceAnalyticsViewV2/${wsId}`}
              `;

              expect(viewV2Rows).toEqual([]);

              const leftoverMetricRows = yield* sql<{
                readonly key: string;
                readonly object: string;
              }>`
                SELECT object, key FROM alchemy_domain_objects
                WHERE (
                  object = ${`Peal.PostMetricSnapshotAggregate/${targetKey}`}
                  OR object = ${`Peal.WorkspaceAnalyticsViewV1/${wsId}`}
                )
                  AND value LIKE '%OrganicPostMetricsRecorded%'
                  AND value LIKE ${`%${escapeLike(targetExtId)}%`}
              `;

              expect(leftoverMetricRows).toEqual([]);

              const viewAfterPurge = yield* peal.WorkspaceAnalytics.get(wsId, {
                headers: sysHeaders,
              });

              expect(viewAfterPurge?.organicPosts[targetKey]).toBeUndefined();
              expect(viewAfterPurge?.organicPosts[keepKey]?.views).toBe(410);

              // 2. Re-record metrics for the EXACT same targetKey — must advance version cleanly (no seq-1 collision!)
              yield* peal.RecordOrganicPostMetrics(
                new RecordOrganicPostMetrics({
                  clicks: 2,
                  comments: 3,
                  externalPostId: targetExtId,
                  impressions: 550,
                  likes: 77,
                  metricKey: targetKey,
                  platform: "youtube",
                  postId: null,
                  publishedAt,
                  saves: 1,
                  shares: 1,
                  socialAccountId: ytAccount,
                  source: "native",
                  syncedAt: DateTime.makeUnsafe(nowMs),
                  views: 612,
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers: sysHeaders }
              );

              const viewAfterRerecord = yield* waitForWorkspaceAnalytics(
                peal,
                wsId,
                sysHeaders,
                (posts) => posts[targetKey]?.views === 612
              );

              expect(viewAfterRerecord?.organicPosts[targetKey]?.views).toBe(
                612
              );
              expect(viewAfterRerecord?.organicPosts[targetKey]?.likes).toBe(
                77
              );
              expect(viewAfterRerecord?.organicPosts[keepKey]?.views).toBe(410);

              const rerecordEventRows = yield* sql<{ readonly key: string }>`
                SELECT key FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${targetKey}`}
                  AND starts_with(key, 'event:')
              `;

              expect(rerecordEventRows.map((row) => row.key)).toEqual([
                "event:000000000004",
              ]);

              // 3. Disconnect ALL social accounts in wsId (0 tokens left in peal_oauth_tokens) and run hourly retention!
              yield* peal.DisconnectSocialAccount(
                new DisconnectSocialAccount({
                  socialAccountId: ytAccount,
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers: ownerHeaders }
              );
              yield* peal.DisconnectSocialAccount(
                new DisconnectSocialAccount({
                  socialAccountId: igAccount,
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers: ownerHeaders }
              );
              yield* vault.deleteCredential(wsId, ytAccount);
              yield* vault.deleteCredential(wsId, igAccount);

              const retentionSummary = yield* runScheduledJobRetentionOnce();
              expect(
                retentionSummary.domainOrganicMetricsForgotten
              ).toBeGreaterThanOrEqual(2);

              const viewAfterRetention = yield* waitForWorkspaceAnalytics(
                peal,
                wsId,
                sysHeaders,
                (posts) => Object.keys(posts).length === 0
              );

              expect(
                Object.keys(viewAfterRetention?.organicPosts ?? {})
              ).toEqual([]);

              // Other workspace's active metrics remain untouched
              const otherView = yield* peal.WorkspaceAnalytics.get(wsOther, {
                headers: sysHeaders,
              });

              expect(otherView?.organicPosts[otherKey]?.views).toBe(210);

              // Clean up synthetic test records from shared dev Postgres
              yield* opStore.deleteWorkspaceData(wsId);
              yield* opStore.deleteWorkspaceData(wsOther);
              yield* sql`DELETE FROM alchemy_domain_objects WHERE object LIKE ${`%${escapeLike(suffix)}%`}`;
            }).pipe(Effect.provide(stackLayer))
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "PR H (live Postgres 18): purges pre-upgrade V1 view rows, trims aged events on active posts, retries interrupted purges, and lists workspaces from peal_workspace_memberships",
      () =>
        Effect.gen(function* runPrHReviewCoverageSuite() {
          const databaseUrl = postgresUrl;

          if (databaseUrl === undefined || databaseUrl.length === 0) {
            return;
          }

          const suffix = `prh_rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const wsV1 = WorkspaceId.make(`ws_v1_${suffix}`);
          const wsActive = WorkspaceId.make(`ws_act_${suffix}`);
          const wsRetry = WorkspaceId.make(`ws_ret_${suffix}`);
          const wsMemberOnly = WorkspaceId.make(`ws_mem_${suffix}`);
          const ownerId = UserId.make(`usr_rev_${suffix}`);
          const stackLayer = buildPostgresStackLayer(databaseUrl);

          yield* Effect.scoped(
            Effect.gen(function* verifyAllFourPrHScenarios() {
              const peal = yield* PealApi.Client;
              const auth = yield* AuthService;
              const sql = yield* SqlClient;
              const opStore = yield* OperationalStore;
              const vault = yield* TokenVault;
              const realSnapshots = yield* PostMetricSnapshot;

              const sysHeaders =
                yield* auth.internalSystemHeaders("pg-prh-rev");

              const dayMs = 24 * 60 * 60 * 1000;
              const nowMs = Date.now();
              const publishedAt = DateTime.makeUnsafe(nowMs - 70 * dayMs);

              const recordYt = (
                workspaceId: WorkspaceId,
                accountId: SocialAccountId,
                extId: string,
                views: number,
                syncedAtMs: number
              ) =>
                peal.RecordOrganicPostMetrics(
                  new RecordOrganicPostMetrics({
                    clicks: 1,
                    comments: 2,
                    externalPostId: extId,
                    impressions: views,
                    likes: 5,
                    metricKey: PostMetricKey.make(`${accountId}:${extId}`),
                    platform: "youtube",
                    postId: null,
                    publishedAt,
                    saves: 0,
                    shares: 0,
                    socialAccountId: accountId,
                    source: "native",
                    syncedAt: DateTime.makeUnsafe(syncedAtMs),
                    views,
                    workspaceId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );

              // --- Scenario 1: Pre-upgrade WorkspaceAnalyticsViewV1 entry without optional socialAccountId/syncedAt ---
              const v1Acct = SocialAccountId.make(`sa_v1_${suffix}`);
              const v1ExtId = `yt_v1_${suffix}`;
              const v1Key = PostMetricKey.make(`${v1Acct}:${v1ExtId}`);
              yield* recordYt(wsV1, v1Acct, v1ExtId, 777, nowMs - 60_000);
              yield* waitForWorkspaceAnalytics(
                peal,
                wsV1,
                sysHeaders,
                (posts) => posts[v1Key]?.views === 777
              );

              // Strip optional socialAccountId & syncedAt from the live V1 snapshot row to simulate pre-PR-H Postgres state
              yield* sql`
                UPDATE alchemy_domain_objects
                SET value = jsonb_set(
                  value::jsonb,
                  ARRAY['state', 'organicPosts', ${v1Key}],
                  (value::jsonb -> 'state' -> 'organicPosts' -> ${v1Key}) - 'socialAccountId' - 'syncedAt'
                )::text
                WHERE object = ${`Peal.WorkspaceAnalyticsViewV1/${wsV1}`}
                  AND key = 'snapshot'
              `;
              yield* invalidatePostgresObjectCacheForWorkspace(wsV1);

              const legacyV1View = yield* peal.WorkspaceAnalytics.get(wsV1, {
                headers: sysHeaders,
              });

              expect(legacyV1View?.organicPosts[v1Key]?.views).toBe(777);
              expect(
                legacyV1View?.organicPosts[v1Key]?.socialAccountId
              ).toBeUndefined();
              expect(
                legacyV1View?.organicPosts[v1Key]?.syncedAt
              ).toBeUndefined();

              // --- Scenario 2: Active YouTube post with events aged 60d, 45d, 31d, and 0d ---
              const activeAcct = SocialAccountId.make(`sa_act_${suffix}`);
              const activeExtId = `yt_act_${suffix}`;

              const activeKey = PostMetricKey.make(
                `${activeAcct}:${activeExtId}`
              );

              yield* vault.storeSocialCredential({
                accountRefId: activeAcct,
                credentials: {
                  accessToken: Redacted.make(`tok_act_${suffix}`),
                  externalAccountId: `ext_act_${suffix}`,
                  handle: `@act_${suffix}`,
                },
                expiresAtMs: null,
                platform: "youtube",
                refreshToken: null,
                scopes: "youtube.readonly",
                workspaceId: wsActive,
                xAnalyticsOptIn: false,
              });
              yield* recordYt(
                wsActive,
                activeAcct,
                activeExtId,
                100,
                nowMs - 60 * dayMs
              );
              yield* recordYt(
                wsActive,
                activeAcct,
                activeExtId,
                250,
                nowMs - 45 * dayMs
              );
              yield* recordYt(
                wsActive,
                activeAcct,
                activeExtId,
                400,
                nowMs - 31 * dayMs
              );
              yield* recordYt(
                wsActive,
                activeAcct,
                activeExtId,
                550,
                nowMs - 1000
              );
              yield* waitForWorkspaceAnalytics(
                peal,
                wsActive,
                sysHeaders,
                (posts) => posts[activeKey]?.views === 550
              );

              // --- Scenario 3: Interrupted purge retry ---
              const retryAcct = SocialAccountId.make(`sa_ret_${suffix}`);
              const retryExtId = `yt_ret_${suffix}`;
              const retryKey = PostMetricKey.make(`${retryAcct}:${retryExtId}`);
              yield* recordYt(
                wsRetry,
                retryAcct,
                retryExtId,
                888,
                nowMs - 60_000
              );
              yield* waitForWorkspaceAnalytics(
                peal,
                wsRetry,
                sysHeaders,
                (posts) => posts[retryKey]?.views === 888
              );

              // --- Scenario 4: Direct listDistinctWorkspaces from peal_workspace_memberships (0 tokens, 0 billing) ---
              yield* opStore.upsertMembership({
                email: `mem_${suffix}@peal.example`,
                mfaEnabled: false,
                name: "Member Only",
                role: "owner",
                userId: ownerId,
                workspaceId: wsMemberOnly,
              });
              const discovered = yield* opStore.listDistinctWorkspaces;
              expect(discovered).toContain(wsMemberOnly);

              // Run Sweep 1 with a failing PostMetricSnapshot.rewrite on retryKey (simulating mid-purge crash)
              const logCapture = makeLogCapture();

              const failingRetryLayer = Layer.succeed(PostMetricSnapshot, {
                ...realSnapshots,
                rewrite: (target, rewrite, opts) => {
                  const id = Schema.is(Schema.String)(target)
                    ? target
                    : target.id;

                  if (id === retryKey) {
                    return Effect.die(
                      new Error("Simulated mid-purge crash on retryKey")
                    );
                  }

                  return realSnapshots.rewrite(target, rewrite, opts);
                },
              });

              const sweep1 = yield* runScheduledJobRetentionOnce().pipe(
                Effect.provide([failingRetryLayer, logCapture.layer])
              );

              // Zero SQL discovery warnings from peal_workspace_memberships
              expect(
                logCapture.entries.filter(
                  (e) =>
                    e.annotations["operation"] ===
                    "list_domain_analytics_workspaces"
                )
              ).toEqual([]);
              expect(
                sweep1.domainOrganicMetricsForgotten
              ).toBeGreaterThanOrEqual(1);
              expect(sweep1.domainOrganicEventsTrimmed).toBeGreaterThanOrEqual(
                3
              );

              // Scenario 1 assertion: pre-upgrade V1 disconnected post has ZERO event/in/entry rows left
              const v1Cleared = yield* waitForSqlCondition(
                Effect.map(
                  Effect.all([
                    countDomainRowsContaining(
                      sql,
                      `Peal.PostMetricSnapshotAggregate/${v1Key}`,
                      `%${escapeLike(v1ExtId)}%`
                    ),
                    countDomainRowsContaining(
                      sql,
                      `Peal.WorkspaceAnalyticsViewV1/${wsV1}`,
                      `%${escapeLike(v1ExtId)}%`
                    ),
                  ]),
                  ([aggCnt, viewCnt]) => aggCnt === 0 && viewCnt === 0
                )
              );

              expect(v1Cleared).toBe(true);

              // The list follows the sweep by itself, a moment later.
              const v1After = yield* waitForWorkspaceAnalytics(
                peal,
                wsV1,
                sysHeaders,
                (posts) => posts[v1Key] === undefined
              );

              expect(v1After?.organicPosts[v1Key]).toBeUndefined();

              // Scenario 2 assertion: active YouTube post drops 60d/45d/31d event/in/entry rows while keeping 0d (views=550)
              const activeTrimmed = yield* waitForSqlCondition(
                Effect.map(
                  sql<{ readonly cnt: number }>`
                    SELECT count(*)::int AS cnt
                    FROM alchemy_domain_objects
                    WHERE (
                      object = ${`Peal.PostMetricSnapshotAggregate/${activeKey}`}
                      OR object = ${`Peal.WorkspaceAnalyticsViewV1/${wsActive}`}
                    )
                      AND (starts_with(key, 'event:') OR starts_with(key, 'in:') OR starts_with(key, 'entry:'))
                      AND (
                        value LIKE '%"views":100%'
                        OR value LIKE '%"views":250%'
                        OR value LIKE '%"views":400%'
                      )
                  `,
                  (rows) => (rows[0]?.cnt ?? 1) === 0
                )
              );

              expect(activeTrimmed).toBe(true);

              const activeEventKeys = yield* sql<{ readonly key: string }>`
                SELECT key FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${activeKey}`}
                  AND starts_with(key, 'event:')
              `;

              expect(activeEventKeys.map((r) => r.key)).toEqual([
                "event:000000000004",
              ]);

              const activeAfter = yield* peal.WorkspaceAnalytics.get(wsActive, {
                headers: sysHeaders,
              });

              expect(activeAfter?.organicPosts[activeKey]?.views).toBe(550);

              // Scenario 3 assertion (after Sweep 1 crash): retryKey is STILL discoverable in WorkspaceAnalyticsViewV1
              const retryStillPresent = yield* peal.WorkspaceAnalytics.get(
                wsRetry,
                { headers: sysHeaders }
              );

              expect(retryStillPresent?.organicPosts[retryKey]?.views).toBe(
                888
              );

              // Run Sweep 2 with healthy PostMetricSnapshot -> completes the interrupted purge cleanly!
              const sweep2 = yield* runScheduledJobRetentionOnce();
              expect(
                sweep2.domainOrganicMetricsForgotten
              ).toBeGreaterThanOrEqual(1);

              const retryCleared = yield* waitForSqlCondition(
                Effect.map(
                  Effect.all([
                    countDomainRowsContaining(
                      sql,
                      `Peal.PostMetricSnapshotAggregate/${retryKey}`,
                      `%${escapeLike(retryExtId)}%`
                    ),
                    countDomainRowsContaining(
                      sql,
                      `Peal.WorkspaceAnalyticsViewV1/${wsRetry}`,
                      `%${escapeLike(retryExtId)}%`
                    ),
                  ]),
                  ([aggCnt, viewCnt]) => aggCnt === 0 && viewCnt === 0
                )
              );

              expect(retryCleared).toBe(true);

              const retryAfter = yield* waitForWorkspaceAnalytics(
                peal,
                wsRetry,
                sysHeaders,
                (posts) => posts[retryKey] === undefined
              );

              expect(retryAfter?.organicPosts[retryKey]).toBeUndefined();

              // Clean up synthetic test records from shared dev Postgres
              for (const ws of [wsV1, wsActive, wsRetry, wsMemberOnly]) {
                yield* opStore.deleteWorkspaceData(ws);
              }

              yield* sql`DELETE FROM alchemy_domain_objects WHERE object LIKE ${`%${escapeLike(suffix)}%`}`;
            }).pipe(Effect.provide(stackLayer))
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "PR H (live Postgres 18): trims recently-synced posts once per UTC day without trimming a quiet post's last event and prunes expired completed rw:/revised: rows while preserving in-progress guards",
      () =>
        Effect.gen(function* runSameDayCutoffAndRewriteCleanupTest() {
          const databaseUrl = postgresUrl;

          if (databaseUrl === undefined || databaseUrl.length === 0) {
            return;
          }

          const suffix = `prh_hr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const wsCross = WorkspaceId.make(`ws_hr_${suffix}`);
          const ytAcct = SocialAccountId.make(`sa_hr_${suffix}`);
          const extId = `yt_hr_${suffix}`;
          const quietExtId = `yt_quiet_${suffix}`;
          const crossKey = PostMetricKey.make(`${ytAcct}:${extId}`);
          const quietKey = PostMetricKey.make(`${ytAcct}:${quietExtId}`);
          const stackLayer = buildPostgresStackLayer(databaseUrl);

          yield* Effect.scoped(
            Effect.gen(function* verifyHourlyCutoffAndRewritePrune() {
              const peal = yield* PealApi.Client;
              const auth = yield* AuthService;
              const sql = yield* SqlClient;
              const opStore = yield* OperationalStore;
              const vault = yield* TokenVault;

              const sysHeaders =
                yield* auth.internalSystemHeaders("pg-prh-hourly");

              const hourMs = 60 * 60 * 1000;
              const dayMs = 24 * hourMs;
              const sweep1Ms = Date.UTC(2026, 11, 22, 10, 0, 0);
              const sweep2Ms = sweep1Ms + 2 * hourMs;
              const sweep3Ms = sweep2Ms + hourMs;
              const publishedAt = DateTime.makeUnsafe(sweep1Ms - 40 * dayMs);

              yield* vault.storeSocialCredential({
                accountRefId: ytAcct,
                credentials: {
                  accessToken: Redacted.make(`tok_hr_${suffix}`),
                  externalAccountId: `ext_hr_${suffix}`,
                  handle: `@hr_${suffix}`,
                },
                expiresAtMs: null,
                platform: "youtube",
                refreshToken: null,
                scopes: "youtube.readonly",
                workspaceId: wsCross,
                xAnalyticsOptIn: false,
              });

              // Event 1: 28d 23h old at sweep1Ms (inside cutoff's UTC day 2026-11-23), 29d 01h old at sweep2Ms
              yield* peal.RecordOrganicPostMetrics(
                new RecordOrganicPostMetrics({
                  clicks: 1,
                  comments: 1,
                  externalPostId: extId,
                  impressions: 123,
                  likes: 4,
                  metricKey: crossKey,
                  platform: "youtube",
                  postId: null,
                  publishedAt,
                  saves: 0,
                  shares: 0,
                  socialAccountId: ytAcct,
                  source: "native",
                  syncedAt: DateTime.makeUnsafe(
                    sweep1Ms - (28 * dayMs + 23 * hourMs)
                  ),
                  views: 123,
                  workspaceId: wsCross,
                }),
                { consistency: "strong", headers: sysHeaders }
              );

              // Event 2: current synced snapshot (syncedAt >= dayCutoff -> qualifies for daily trim)
              yield* peal.RecordOrganicPostMetrics(
                new RecordOrganicPostMetrics({
                  clicks: 2,
                  comments: 3,
                  externalPostId: extId,
                  impressions: 456,
                  likes: 9,
                  metricKey: crossKey,
                  platform: "youtube",
                  postId: null,
                  publishedAt,
                  saves: 1,
                  shares: 1,
                  socialAccountId: ytAcct,
                  source: "native",
                  syncedAt: DateTime.makeUnsafe(sweep1Ms - 1000),
                  views: 456,
                  workspaceId: wsCross,
                }),
                { consistency: "strong", headers: sysHeaders }
              );

              // Quiet post whose ONLY event is 28d 23h old at sweep1Ms (between cutoff and dayCutoff):
              // must fall back to hourly cutoff on sweep1 so its last event survives, then purge on sweep2!
              yield* peal.RecordOrganicPostMetrics(
                new RecordOrganicPostMetrics({
                  clicks: 0,
                  comments: 1,
                  externalPostId: quietExtId,
                  impressions: 789,
                  likes: 5,
                  metricKey: quietKey,
                  platform: "youtube",
                  postId: null,
                  publishedAt,
                  saves: 0,
                  shares: 0,
                  socialAccountId: ytAcct,
                  source: "native",
                  syncedAt: DateTime.makeUnsafe(
                    sweep1Ms - (28 * dayMs + 23 * hourMs)
                  ),
                  views: 789,
                  workspaceId: wsCross,
                }),
                { consistency: "strong", headers: sysHeaders }
              );

              yield* waitForWorkspaceAnalytics(
                peal,
                wsCross,
                sysHeaders,
                (posts) =>
                  posts[crossKey]?.views === 456 &&
                  posts[quietKey]?.views === 789
              );

              // Sweep 1 (10:00Z): crossKey uses daily dayCutoff (2026-11-24T00:00Z) and trims Event 1 immediately,
              // while quietKey falls back to hourly cutoff (2026-11-23T10:00Z) and keeps its only event intact!
              const res1 = yield* pruneDomainOrganicMetricsOnce(sweep1Ms);
              expect(res1.eventsTrimmed).toBe(1);
              expect(res1.forgotten).toBe(0);

              const agedDropped = yield* waitForSqlCondition(
                Effect.map(
                  sql<{ readonly cnt: number }>`
                    SELECT count(*)::int AS cnt FROM alchemy_domain_objects
                    WHERE (
                      object = ${`Peal.PostMetricSnapshotAggregate/${crossKey}`}
                      OR object = ${`Peal.WorkspaceAnalyticsViewV1/${wsCross}`}
                    )
                      AND (starts_with(key, 'event:') OR starts_with(key, 'in:') OR starts_with(key, 'entry:'))
                      AND value LIKE '%"views":123%'
                  `,
                  (rows) => (rows[0]?.cnt ?? 1) === 0
                )
              );

              expect(agedDropped).toBe(true);

              const viewAfterSweep1 = yield* peal.WorkspaceAnalytics.get(
                wsCross,
                { headers: sysHeaders }
              );

              expect(viewAfterSweep1?.organicPosts[crossKey]?.views).toBe(456);
              expect(viewAfterSweep1?.organicPosts[quietKey]?.views).toBe(789);

              // Sweep 2 (12:00Z, same UTC day): crossKey already trimmed for this UTC day -> 0 eventsTrimmed;
              // quietKey is now 29d 01h old -> cleanly forgotten & purged!
              const res2 = yield* pruneDomainOrganicMetricsOnce(sweep2Ms);
              expect(res2.eventsTrimmed).toBe(0);
              expect(res2.forgotten).toBe(1);

              const quietCleared = yield* waitForSqlCondition(
                Effect.map(
                  Effect.all([
                    countDomainRowsContaining(
                      sql,
                      `Peal.PostMetricSnapshotAggregate/${quietKey}`,
                      `%${escapeLike(quietExtId)}%`
                    ),
                    countDomainRowsContaining(
                      sql,
                      `Peal.WorkspaceAnalyticsViewV1/${wsCross}`,
                      `%${escapeLike(quietExtId)}%`
                    ),
                  ]),
                  ([aggCnt, viewCnt]) => aggCnt === 0 && viewCnt === 0
                )
              );

              expect(quietCleared).toBe(true);

              // Wait for UnlistPurgedPostMetrics to drop quietKey from the view before Sweep 3.
              yield* waitForWorkspaceAnalytics(
                peal,
                wsCross,
                sysHeaders,
                (posts) =>
                  posts[crossKey]?.views === 456 &&
                  posts[quietKey] === undefined
              );

              // Sweep 3 (13:00Z, same UTC day): nothing newly expired -> reports 0 (no inflated cached count!)
              const res3 = yield* pruneDomainOrganicMetricsOnce(sweep3Ms);
              expect(res3.eventsTrimmed).toBe(0);
              expect(res3.forgotten).toBe(0);

              // Verify crossKey wrote ONLY 1 daily rw: marker across all 3 same-day sweeps (was 3 before!)
              const rwBeforePrune = yield* sql<{ readonly key: string }>`
                SELECT key FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${crossKey}`}
                  AND starts_with(key, 'rw:')
                ORDER BY key
              `;

              // Both rewrites (crossKey's daily trim on sweep 1 and quietKey's purge on sweep 2)
              // notify the view asynchronously; wait for both revised: markers to settle with no
              // pending rev-wait: before backdating so quietKey's revision cannot land with a fresh
              // `at` timestamp after the UPDATE.
              const revisedBeforePrune = yield* waitForSqlCondition(
                Effect.map(
                  sql<{ readonly key: string }>`
                    SELECT key FROM alchemy_domain_objects
                    WHERE object = ${`Peal.WorkspaceAnalyticsViewV1/${wsCross}`}
                      AND (starts_with(key, 'revised:') OR starts_with(key, 'rev-wait:'))
                  `,
                  (rows) =>
                    rows.some(
                      (row) =>
                        row.key.startsWith("revised:") &&
                        row.key.includes(
                          `/${crossKey}#prune_aged:youtube:2026-11-23|`
                        )
                    ) &&
                    rows.some(
                      (row) =>
                        row.key.startsWith("revised:") &&
                        row.key.includes(`/${quietKey}#`)
                    ) &&
                    rows.every((row) => !row.key.startsWith("rev-wait:"))
                ),
                120
              );

              expect(rwBeforePrune.map((r) => r.key)).toEqual([
                "rw:prune_aged:youtube:2026-11-23",
              ]);
              expect(revisedBeforePrune).toBe(true);

              // Backdate completed rw: and settled revised: rows past DOMAIN_REWRITE_RETENTION_MS
              const expiredAt =
                Date.now() - DOMAIN_REWRITE_RETENTION_MS - 60_000;

              const freshAt = Date.now();

              yield* sql`
                UPDATE alchemy_domain_objects
                SET at = ${expiredAt}
                WHERE (
                  object = ${`Peal.PostMetricSnapshotAggregate/${crossKey}`}
                  AND starts_with(key, 'rw:')
                ) OR (
                  object = ${`Peal.WorkspaceAnalyticsViewV1/${wsCross}`}
                  AND starts_with(key, 'revised:')
                )
              `;

              // Seed an active rw-job guard + an active rev-wait: guard to prove in-progress rewrites are NEVER pruned!
              const guardAggObj = `Peal.PostMetricSnapshotAggregate/guard_${suffix}`;
              const guardViewObj = `Peal.WorkspaceAnalyticsViewV1/guard_${suffix}`;

              yield* sql`
                INSERT INTO alchemy_domain_objects (object, key, value, at)
                VALUES
                  (${guardAggObj}, 'rw-job', '{"id":"active"}', ${freshAt}),
                  (${guardAggObj}, 'rw:old_blocked', '{"result":{"changed":0},"status":{"done":true,"sent":[]}}', ${expiredAt}),
                  (${guardViewObj}, 'rev-wait:root|src', '{"at":1}', ${freshAt}),
                  (${guardViewObj}, 'revised:root|src', '{"at":1}', ${expiredAt})
              `;

              const retention = yield* prunePostgresDomainRetentionOnce(sql);
              expect(retention.rewritesPruned).toBeGreaterThanOrEqual(3);

              const rwAfterPrune = yield* sql<{ readonly cnt: number }>`
                SELECT count(*)::int AS cnt FROM alchemy_domain_objects
                WHERE object = ${`Peal.PostMetricSnapshotAggregate/${crossKey}`}
                  AND starts_with(key, 'rw:')
              `;

              const revisedAfterPrune = yield* sql<{ readonly cnt: number }>`
                SELECT count(*)::int AS cnt FROM alchemy_domain_objects
                WHERE object = ${`Peal.WorkspaceAnalyticsViewV1/${wsCross}`}
                  AND starts_with(key, 'revised:')
              `;

              expect(rwAfterPrune[0]?.cnt).toBe(0);
              expect(revisedAfterPrune[0]?.cnt).toBe(0);

              const guardedRemaining = yield* sql<{ readonly key: string }>`
                SELECT key FROM alchemy_domain_objects
                WHERE (object = ${guardAggObj} AND key = 'rw:old_blocked')
                   OR (object = ${guardViewObj} AND key = 'revised:root|src')
                ORDER BY key
              `;

              expect(guardedRemaining.map((row) => row.key)).toEqual([
                "revised:root|src",
                "rw:old_blocked",
              ]);

              // Clean up synthetic test records from shared dev Postgres
              yield* opStore.deleteWorkspaceData(wsCross);
              yield* sql`DELETE FROM alchemy_domain_objects WHERE object LIKE ${`%${escapeLike(suffix)}%`}`;
            }).pipe(Effect.provide(stackLayer))
          );
        }),
      { timeout: 60_000 }
    );

    it.live(
      "PR 4D-1 (live Postgres 18): purges paid campaign snapshots and scrubs disconnected ad accounts so no metrics, spend totals, account names, or external account IDs remain in alchemy_domain_objects (only opaque framework bookkeeping pointers)",
      () =>
        Effect.gen(function* runPaidDataDeletionProof() {
          const databaseUrl = postgresUrl;

          if (databaseUrl === undefined || databaseUrl.length === 0) {
            return;
          }

          const suffix = `pr4d1_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const wsId = WorkspaceId.make(`ws_paid_del_${suffix}`);
          const ownerId = UserId.make(`usr_paid_del_${suffix}`);
          const discAcct = AdAccountId.make(`ad_tt_del_${suffix}`);
          const keepAcct = AdAccountId.make(`ad_meta_keep_${suffix}`);
          const discCampaignId = AdCampaignId.make(`camp_secret_${suffix}`);
          const keepCampaignId = AdCampaignId.make(`camp_keep_${suffix}`);
          const discExtAccountId = `tt_ext_secret_${suffix}`;
          const discDisplayName = `Secret Brand TikTok ${suffix}`;
          const keepExtAccountId = `act_keep_${suffix}`;
          const keepDisplayName = `Active Brand Meta ${suffix}`;
          const stackLayer = buildPostgresStackLayer(databaseUrl);

          yield* Effect.scoped(
            Effect.gen(function* verifyPostgresPaidDeletion() {
              const peal = yield* PealApi.Client;
              const auth = yield* AuthService;
              const sql = yield* SqlClient;
              const opStore = yield* OperationalStore;
              const vault = yield* TokenVault;

              yield* opStore.upsertMembership({
                email: `paid-del-${suffix}@peal.example`,
                mfaEnabled: true,
                name: "Paid Deletion Owner",
                role: "owner",
                userId: ownerId,
                workspaceId: wsId,
              });
              yield* auth.registerSession({
                role: "owner",
                secondFactor: true,
                token: `pg_paid_del_${suffix}`,
                userId: ownerId,
                workspaceId: wsId,
              });

              const ownerHeaders = Headers.fromInput({
                authorization: `Bearer pg_paid_del_${suffix}`,
              });

              const sysHeaders =
                yield* auth.internalSystemHeaders("pg-paid-del");

              const syncedAt = DateTime.makeUnsafe(Date.now());

              for (const acct of [
                {
                  adAccountId: discAcct,
                  campaignId: discCampaignId,
                  displayName: discDisplayName,
                  externalAccountId: discExtAccountId,
                  network: "tiktok" as const,
                  spendCents: 48_900,
                },
                {
                  adAccountId: keepAcct,
                  campaignId: keepCampaignId,
                  displayName: keepDisplayName,
                  externalAccountId: keepExtAccountId,
                  network: "meta" as const,
                  spendCents: 12_300,
                },
              ]) {
                yield* peal.ConnectAdAccount(
                  new ConnectAdAccount({
                    adAccountId: acct.adAccountId,
                    currency: "USD",
                    defaultAttributionWindow: "7d_click",
                    displayName: acct.displayName,
                    externalAccountId: acct.externalAccountId,
                    network: acct.network,
                    vaultRef: `vault/${acct.adAccountId}`,
                    workspaceId: wsId,
                  }),
                  { consistency: "strong", headers: ownerHeaders }
                );
                yield* vault.storeAdCredential({
                  accountRefId: acct.adAccountId,
                  credentials: {
                    accessToken: Redacted.make(`tok_${acct.adAccountId}`),
                    currency: "USD",
                    externalAccountId: acct.externalAccountId,
                  },
                  expiresAtMs: null,
                  network: acct.network,
                  refreshToken: null,
                  workspaceId: wsId,
                });
                yield* peal.SyncAdAccountMonthSpend(
                  new SyncAdAccountMonthSpend({
                    adAccountId: acct.adAccountId,
                    currency: "USD",
                    currentMonthSpendCents: acct.spendCents,
                    workspaceId: wsId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );
                yield* peal.RecordPaidCampaignSnapshot(
                  new RecordPaidCampaignSnapshot({
                    row: {
                      adAccountId: acct.adAccountId,
                      attributionWindow: "7d_click",
                      campaignId: acct.campaignId,
                      clicks: 88,
                      conversionAction: "purchase",
                      conversions: 7,
                      currency: "USD",
                      impressions: 5400,
                      linkedPostId: null,
                      network: acct.network,
                      spendCents: acct.spendCents,
                    },
                    syncedAt,
                    workspaceId: wsId,
                  }),
                  { consistency: "strong", headers: sysHeaders }
                );
              }

              // Wait for both views to project the seeded data before disconnecting
              const viewsSeeded = yield* waitForSqlCondition(
                Effect.gen(function* viewsSeeded() {
                  const [adsView, analyticsView] = yield* Effect.all([
                    peal.WorkspaceAds.get(wsId, { headers: sysHeaders }),
                    peal.WorkspaceAnalytics.get(wsId, { headers: sysHeaders }),
                  ]);

                  return (
                    adsView?.accounts[discAcct]?.currentMonthSpendCents ===
                      48_900 &&
                    analyticsView?.paidCampaigns[
                      workspacePaidCampaignKey(discAcct, discCampaignId)
                    ]?.spendCents === 48_900
                  );
                })
              );

              expect(viewsSeeded).toBe(true);

              // Disconnect the TikTok account, then re-seed its token to simulate a failed REST token deletion (proving step 1 repair)
              yield* peal.DisconnectAdAccount(
                new DisconnectAdAccount({
                  adAccountId: discAcct,
                  workspaceId: wsId,
                }),
                { consistency: "strong", headers: ownerHeaders }
              );
              yield* vault.storeAdCredential({
                accountRefId: discAcct,
                credentials: {
                  accessToken: Redacted.make(`tok_${discAcct}`),
                  currency: "USD",
                  externalAccountId: discExtAccountId,
                },
                expiresAtMs: null,
                network: "tiktok",
                refreshToken: null,
                workspaceId: wsId,
              });

              // Wait for WorkspaceAds view to observe disconnected status
              const discProjected = yield* waitForSqlCondition(
                peal.WorkspaceAds.get(wsId, { headers: sysHeaders }).pipe(
                  Effect.map(
                    (view) =>
                      view?.accounts[discAcct]?.status === "disconnected"
                  )
                )
              );

              expect(discProjected).toBe(true);

              // Run the hourly retention sweep
              const summary = yield* runScheduledJobRetentionOnce();
              expect(summary.leftoverAdTokensDeleted).toBeGreaterThanOrEqual(1);
              expect(summary.domainPaidCampaignsPurged).toBeGreaterThanOrEqual(
                1
              );
              expect(
                summary.disconnectedAdAccountsScrubbed
              ).toBeGreaterThanOrEqual(1);

              // Wait for all rewrite revisions to settle in Postgres `alchemy_domain_objects`:
              // 1. ZERO rows anywhere (any key) may contain the scrubbed account's externalAccountId,
              //    displayName, or disconnected spend total (48900).
              // 2. ZERO event/in/entry rows OR view/aggregate `snapshot.state` payloads may contain
              //    the purged campaignId (only opaque aggregate-ID checkpoints/directory pointers stay).
              const findLeakingRows = () =>
                sql<{ readonly key: string; readonly object: string }>`
                  SELECT object, key
                  FROM alchemy_domain_objects
                  WHERE value LIKE ${`%${escapeLike(discExtAccountId)}%`}
                     OR value LIKE ${`%${escapeLike(discDisplayName)}%`}
                     OR value LIKE '%"spendCents":48900%'
                     OR value LIKE '%"currentMonthSpendCents":48900%'
                     OR (
                       (starts_with(key, 'event:') OR starts_with(key, 'in:') OR starts_with(key, 'entry:'))
                       AND value LIKE ${`%${escapeLike(discCampaignId)}%`}
                     )
                     OR (
                       key = 'snapshot'
                       AND (value::jsonb -> 'state')::text LIKE ${`%${escapeLike(discCampaignId)}%`}
                     )
                `;

              yield* waitForSqlCondition(
                findLeakingRows().pipe(Effect.map((rows) => rows.length === 0)),
                80
              );

              const leakingRows = yield* findLeakingRows();
              expect(leakingRows).toEqual([]);

              // Confirm views and aggregate state reflect scrubbed disconnected account and untouched active account
              const adAccounts = yield* AdAccount;

              const [adsAfter, analyticsAfter, discAggState] =
                yield* Effect.all([
                  peal.WorkspaceAds.get(wsId, { headers: sysHeaders }),
                  peal.WorkspaceAnalytics.get(wsId, { headers: sysHeaders }),
                  adAccounts.get(discAcct),
                ]);

              expect(adsAfter?.accounts[discAcct]?.displayName).toBe(
                "Disconnected ad account"
              );
              expect(adsAfter?.accounts[discAcct]?.currentMonthSpendCents).toBe(
                0
              );
              expect(discAggState._tag).toBe("Connected");

              if (discAggState._tag === "Connected") {
                expect(discAggState.displayName).toBe(
                  "Disconnected ad account"
                );
                expect(discAggState.externalAccountId).toBe("removed");
                expect(discAggState.currentMonthSpendCents).toBe(0);
              }

              expect(adsAfter?.accounts[keepAcct]?.displayName).toBe(
                keepDisplayName
              );
              expect(adsAfter?.accounts[keepAcct]?.currentMonthSpendCents).toBe(
                12_300
              );
              expect(
                analyticsAfter?.paidCampaigns[
                  workspacePaidCampaignKey(discAcct, discCampaignId)
                ]
              ).toBeUndefined();
              expect(
                analyticsAfter?.paidCampaigns[
                  workspacePaidCampaignKey(keepAcct, keepCampaignId)
                ]?.spendCents
              ).toBe(12_300);

              // Clean up synthetic test records from Postgres
              yield* opStore.deleteWorkspaceData(wsId);
              yield* sql`DELETE FROM alchemy_domain_objects WHERE object LIKE ${`%${escapeLike(suffix)}%`}`;
            }).pipe(Effect.provide(stackLayer))
          );
        }),
      { timeout: 60_000 }
    );
  }
);
