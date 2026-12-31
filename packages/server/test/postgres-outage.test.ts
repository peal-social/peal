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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { makeAdExecutorMemory, PealRuntimePostgres } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";
import { makePostgresWriterLayer } from "./support/postgres-writer.ts";

const POSTS = 40;
const workspaceId = WorkspaceId.make("ws_outage");
const ownerId = UserId.make("usr_outage");
const socialAccountId = SocialAccountId.make("soc_outage");

const serverLayer = (databaseUrl: string) => {
  const url = Redacted.make(databaseUrl);
  const sql = makePostgresWriterLayer(url, 6);
  const base = Layer.mergeAll(
    ServerConfigTest({ billingEnabled: false, databaseUrl: Option.some(url) }),
    sql,
    OperationalStorePostgres.pipe(Layer.provide(sql)),
    PlatformStoreLive.pipe(Layer.provide(sql)),
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
  );
  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(Layer.provide(base));
  const infra = Layer.mergeAll(
    base,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, authAndVault))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    PublishDispatcherLive,
    makePaymentProviderMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sql, externals))),
  );
};

/** Cuts every connection to the database and refuses new ones, as a restart does. */
const outageOf = (databaseUrl: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient;
    const name = new URL(databaseUrl).pathname.slice(1);
    yield* sql.unsafe(`ALTER DATABASE ${name} ALLOW_CONNECTIONS false`);
    yield* sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${name}`;
    yield* Effect.sleep("2 seconds");
    yield* sql.unsafe(`ALTER DATABASE ${name} ALLOW_CONNECTIONS true`);
  });

describe.skipIf(postgresUrl.length === 0)("a database that goes away for a moment", () => {
  it.live(
    "still gives every scheduled post its publish job, without a restart",
    () =>
      Effect.gen(function* () {
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const auth = yield* AuthService;
          const sql = yield* SqlClient;
          const headers = yield* auth.internalSystemHeaders("outage-test");
          const timeZone = TimeZone.make("UTC");
          const postIds = Array.from({ length: POSTS }, (_, index) =>
            PostId.make(`post_outage_${String(index)}`),
          );
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Outage",
              ownerId,
              slug: "outage",
              timeZone,
              workspaceId,
            }),
            { headers },
          );
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Outage",
              externalAccountId: "did:plc:outage",
              handle: "@outage",
              loginKind: null,
              platform: "bluesky",
              socialAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault_outage",
              workspaceId,
            }),
            { headers },
          );
          yield* Effect.forEach(
            postIds,
            (postId) =>
              peal.CreatePost(
                new CreatePost({
                  idempotencyKey: postId,
                  parts: [{ mediaIds: [], text: "Synthetic post" }],
                  postId,
                  targets: [
                    {
                      platform: "bluesky",
                      socialAccountId,
                      targetId: PostTargetId.make(`tgt_${postId}`),
                    },
                  ],
                  workspaceId,
                }),
                { headers },
              ),
            { concurrency: 8, discard: true },
          );
          const countJobs = SqlSchema.findOne({
            Request: Schema.Void,
            Result: Schema.Struct({ jobs: Schema.Finite }),
            execute: () =>
              sql`SELECT count(*)::int AS jobs FROM peal_scheduled_jobs WHERE kind = 'publishPost'`,
          })(undefined).pipe(Effect.map(({ jobs }) => jobs));

          // Every one of these calls succeeds, so every post must get its job.
          yield* Effect.forEach(
            postIds,
            (postId) =>
              peal.SchedulePost(
                new SchedulePost({
                  postId,
                  scheduledAt: DateTime.makeUnsafe(Date.now() + 86_400_000),
                  timeZone,
                  workspaceId,
                }),
                { headers },
              ),
            { concurrency: "unbounded", discard: true },
          );
          yield* outageOf(databaseUrl).pipe(
            Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 1)),
          );

          // A delivery that was cut short keeps the queue it was working on for up to a minute.
          const jobs = yield* countJobs.pipe(
            Effect.orElseSucceed(() => 0),
            Effect.repeat({
              schedule: Schedule.spaced("500 millis"),
              times: 180,
              until: (count) => count === POSTS,
            }),
          );
          expect(jobs).toBe(POSTS);
        }).pipe(Effect.provide(serverLayer(databaseUrl)));
      }).pipe(Effect.scoped),
    { timeout: 150_000 },
  );
});
