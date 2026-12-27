import { describe, expect, it } from "@effect/vitest";
import {
  ConnectSocialAccount,
  CreatePost,
  CreateWorkspace,
  PealApi,
  SchedulePost,
} from "@peal/domain";
import { PostId, PostTargetId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import {
  AdAdapterRegistryLive,
  AdExecutorLive,
  SocialAdapterRegistryLive,
} from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { PealRuntimePostgres } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { UnsentOptionsLive } from "../src/runtime/UnsentOptions.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive, runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const WORKSPACE_COUNT = 40;

const makePostgresPublishLayer = (
  databaseUrl: string,
  onOutbound: Parameters<typeof PublicHttpFake>[0],
) => {
  const config = ServerConfigTest({
    billingEnabled: false,
    databaseUrl: Option.some(Redacted.make(databaseUrl)),
    xClientId: Option.some("x_peal_client"),
    xClientSecret: Option.some(Redacted.make("x_peal_secret_synthetic")),
  });
  const sql = makePostgresSqlLayer(Redacted.make(databaseUrl));
  const publicHttp = PublicHttpFake(onOutbound);
  const base = Layer.mergeAll(
    config,
    publicHttp,
    sql,
    Layer.mergeAll(OperationalStorePostgres, PlatformStoreLive).pipe(Layer.provideMerge(sql)),
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(publicHttp, config))),
    AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(publicHttp, config))),
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(base)),
    TokenVaultLive.pipe(Layer.provide(base)),
  );
  const full = Layer.mergeAll(
    base,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const ext = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    AdExecutorLive,
    UnsentOptionsLive,
  ).pipe(Layer.provide(full));

  return Layer.mergeAll(
    full,
    ext,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(ext, sql))),
  );
};

describe.skipIf(postgresUrl.length === 0)(
  "publishing lapsed logins concurrently on PostgreSQL 18",
  () => {
    it.live(
      "renews and publishes 40 concurrent lapsed-login workspaces without exhausting the 24-connection pool",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const dbUrl = yield* ownDatabase;
            let inflightRefreshes = 0;
            let peakRefreshes = 0;
            let refreshSeq = 0;
            let publishedTweets = 0;

            const layer = makePostgresPublishLayer(dbUrl, (request) => {
              const { pathname } = new URL(request.url);
              if (pathname === "/2/oauth2/token") {
                return Effect.acquireUseRelease(
                  Effect.sync(() => {
                    inflightRefreshes += 1;
                    peakRefreshes = Math.max(peakRefreshes, inflightRefreshes);
                    refreshSeq += 1;

                    return refreshSeq;
                  }),
                  (seq) =>
                    Effect.sleep("120 millis").pipe(
                      Effect.as({
                        body: JSON.stringify({
                          access_token: `tok_pg_fresh_${String(seq)}`,
                          expires_in: 7200,
                          refresh_token: `ref_pg_fresh_${String(seq)}`,
                          scope: "tweet.read tweet.write users.read offline.access",
                          token_type: "bearer",
                        }),
                        status: 200,
                      }),
                    ),
                  () =>
                    Effect.sync(() => {
                      inflightRefreshes -= 1;
                    }),
                );
              }
              if (pathname === "/2/tweets") {
                publishedTweets += 1;

                return {
                  body: JSON.stringify({
                    data: { id: `tw_pg_${String(publishedTweets)}`, text: "ok" },
                  }),
                  status: 200,
                };
              }

              return { body: "{}", status: 200 };
            });

            yield* Effect.gen(function* () {
              const store = yield* OperationalStore;
              const auth = yield* AuthService;
              const peal = yield* PealApi.Client;
              const vault = yield* TokenVault;
              const sql = yield* SqlClient;
              const nowMs = yield* Clock.currentTimeMillis;

              yield* Effect.forEach(
                Array.from({ length: WORKSPACE_COUNT }, (_, index) => index),
                (index) =>
                  Effect.gen(function* () {
                    const tag = `pg_lapsed_${String(index)}`;
                    const workspace = WorkspaceId.make(`ws_${tag}`);
                    const user = UserId.make(`usr_${tag}`);
                    const accountId = `soc_${tag}`;
                    const socialAccountId = SocialAccountId.make(accountId);
                    const personHeaders = Headers.fromInput({
                      authorization: `Bearer ${tag}_person`,
                    });
                    const ownerHeaders = Headers.fromInput({
                      authorization: `Bearer ${tag}_owner`,
                    });

                    yield* store.upsertMembership({
                      email: `${tag}@peal.example`,
                      mfaEnabled: true,
                      name: "Owner",
                      role: "owner",
                      userId: user,
                      workspaceId: workspace,
                    });
                    yield* auth.registerSession({
                      secondFactor: true,
                      token: `${tag}_person`,
                      userId: user,
                    });
                    yield* auth.registerSession({
                      role: "owner",
                      secondFactor: true,
                      token: `${tag}_owner`,
                      userId: user,
                      workspaceId: workspace,
                    });
                    yield* store.upsertWorkspaceBilling({
                      billingEnabled: true,
                      byoXAppConfigured: false,
                      stripeCustomerId: null,
                      stripeSubscriptionId: null,
                      tier: "pro",
                      workspaceId: workspace,
                    });
                    yield* peal.CreateWorkspace(
                      new CreateWorkspace({
                        name: `Workspace ${tag}`,
                        ownerId: user,
                        slug: `ws-${tag.replaceAll("_", "-")}`,
                        timeZone: TimeZone.make("UTC"),
                        workspaceId: workspace,
                      }),
                      { headers: personHeaders },
                    );
                    yield* peal.ConnectSocialAccount(
                      new ConnectSocialAccount({
                        displayName: accountId,
                        externalAccountId: `ext_${accountId}`,
                        handle: `@${accountId}`,
                        loginKind: null,
                        platform: "x",
                        socialAccountId,
                        tokenExpiresAt: DateTime.makeUnsafe(nowMs - 60_000),
                        vaultRef: `vault:${workspace}:${accountId}`,
                        workspaceId: workspace,
                      }),
                      { headers: ownerHeaders },
                    );
                    yield* vault.storeSocialCredential({
                      accountRefId: accountId,
                      credentials: {
                        accessToken: Redacted.make(`tok_stale_${accountId}`),
                        externalAccountId: `ext_${accountId}`,
                        handle: `@${accountId}`,
                      },
                      expiresAtMs: nowMs - 60_000,
                      oauthClientId: "x_peal_client",
                      platform: "x",
                      refreshToken: Redacted.make(`ref_stale_${accountId}`),
                      scopes: "tweet.read tweet.write users.read offline.access",
                      workspaceId: workspace,
                      xAnalyticsOptIn: false,
                    });

                    const postId = PostId.make(`post_${tag}`);
                    yield* peal.CreatePost(
                      new CreatePost({
                        idempotencyKey: `ik_${tag}`,
                        parts: [{ mediaIds: [], text: `Lapsed login post ${tag}` }],
                        postId,
                        targets: [
                          {
                            options: { platform: "x" },
                            platform: "x",
                            socialAccountId,
                            targetId: PostTargetId.make(`tgt_${tag}`),
                          },
                        ],
                        workspaceId: workspace,
                      }),
                      { headers: ownerHeaders },
                    );
                    yield* peal.SchedulePost(
                      new SchedulePost({
                        postId,
                        scheduledAt: DateTime.makeUnsafe(nowMs - 1_000),
                        timeZone: TimeZone.make("UTC"),
                        workspaceId: workspace,
                      }),
                      { headers: ownerHeaders },
                    );
                  }),
                { concurrency: 4, discard: true },
              );

              // Wait until all 40 scheduled publish jobs are persisted by the domain saga.
              let persistedJobs = 0;
              for (let attempt = 0; attempt < 400; attempt += 1) {
                const rows = yield* sql`
                  SELECT count(*)::int AS total FROM peal_scheduled_jobs WHERE kind = 'publishPost'
                `;
                persistedJobs = Number(rows[0]?.["total"] ?? 0);
                if (persistedJobs >= WORKSPACE_COUNT) {
                  break;
                }
                yield* Effect.sleep("25 millis");
              }
              expect(persistedJobs).toBeGreaterThanOrEqual(WORKSPACE_COUNT);

              // Probe unrelated SQL queries on the same 24-connection pool throughout the renewal burst.
              const done = yield* Deferred.make<void>();
              const probeLatenciesMs: number[] = [];
              let probeErrors = 0;
              const probeFiber = yield* Effect.gen(function* () {
                while (true) {
                  const isFinished = yield* Deferred.isDone(done);
                  if (isFinished) {
                    return;
                  }
                  const t0 = performance.now();
                  const ok = yield* sql`SELECT 1 AS ok`.pipe(
                    Effect.as(true),
                    Effect.orElseSucceed(() => false),
                  );
                  if (ok) {
                    probeLatenciesMs.push(performance.now() - t0);
                  } else {
                    probeErrors += 1;
                  }
                  yield* Effect.sleep("20 millis");
                }
              }).pipe(Effect.forkChild);

              const summary = yield* runPostDispatchOnce();
              yield* Deferred.succeed(done, undefined);
              yield* Fiber.join(probeFiber);

              expect(summary.completedJobs).toBe(WORKSPACE_COUNT);
              expect(summary.publishedTargets).toBe(WORKSPACE_COUNT);
              expect(summary.failedTargets).toBe(0);
              expect(summary.retriedJobs).toBe(0);
              expect(publishedTweets).toBe(WORKSPACE_COUNT);
              expect(peakRefreshes).toBeGreaterThan(0);
              expect(peakRefreshes).toBeLessThanOrEqual(4);
              expect(probeErrors).toBe(0);
              expect(probeLatenciesMs.length).toBeGreaterThan(0);
              expect(Math.max(...probeLatenciesMs)).toBeLessThan(5_000);
            }).pipe(Effect.provide(layer));
          }),
        ),
      60_000,
    );
  },
);
