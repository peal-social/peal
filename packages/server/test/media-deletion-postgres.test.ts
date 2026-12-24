import { describe, expect, it } from "@effect/vitest";
import { DeleteMediaAsset, PealApi, ReserveMediaUpload } from "@peal/domain";
import { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { SqlClient } from "effect/sql/SqlClient";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { PlatformStoreLive } from "../src/db/PlatformStore.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageLive } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePublishDispatcherMemory,
  PealRuntimePostgres,
} from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { runMediaDeletionOnce } from "../src/workers/MediaDeletionWorker.ts";
import { runScheduledJobRetentionOnce } from "../src/workers/WorkerSupervisor.ts";
import { makeFakeS3, withS3 } from "./media-harness.ts";
import { ownDatabase, postgresUrl } from "./support/postgres-database.ts";

const serverLayer = (databaseUrl: string, s3: ReturnType<typeof makeFakeS3>) => {
  const url = Redacted.make(databaseUrl);
  const sql = makePostgresSqlLayer(url, 6);
  const config = ServerConfigTest({
    billingEnabled: false,
    databaseUrl: Option.some(url),
    ...withS3,
  });
  const base = Layer.mergeAll(
    config,
    sql,
    OperationalStorePostgres.pipe(Layer.provide(sql)),
    PlatformStoreLive.pipe(Layer.provide(sql)),
    PublicHttpFake((request) => s3.handle(request) ?? { status: 404 }),
    MediaStorageLive.pipe(Layer.provide(config)),
    MailerMemory,
    PostHogServiceMemory,
  );
  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(Layer.provide(base));
  const infra = Layer.mergeAll(
    base,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(base, authAndVault))),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    makePublishDispatcherMemory().layer,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(infra));

  return Layer.mergeAll(
    infra,
    externals,
    PealRuntimePostgres.pipe(Layer.provide(Layer.mergeAll(sql, externals))),
  );
};

describe.skipIf(postgresUrl.length === 0)("a file that only the library knows", () => {
  it.live(
    "is deleted by its own workspace, also when another one used its id",
    () =>
      Effect.gen(function* () {
        const s3 = makeFakeS3();
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const peal = yield* PealApi.Client;
          const auth = yield* AuthService;
          const headers = yield* auth.internalSystemHeaders("media-deletion-test");
          const mediaId = MediaAssetId.make("med_rest");
          const workspaceId = WorkspaceId.make("ws_rest");
          const otherId = WorkspaceId.make("ws_other");
          const keyOf = (owner: string) => `workspaces/${owner}/media/${mediaId}/a.png`;
          yield* store.saveMediaAsset({
            byteSize: 9,
            contentType: "image/png",
            createdAtIso: "2026-12-20T00:00:00.000Z",
            fileName: "a.png",
            mediaAssetId: mediaId,
            objectKey: keyOf(workspaceId),
            publicUrl: "https://cdn.peal.example/a.png",
            workspaceId,
          });
          yield* peal.ReserveMediaUpload(
            new ReserveMediaUpload({
              byteSize: 9,
              contentType: "image/png",
              fileName: "a.png",
              mediaId,
              storageKey: keyOf(otherId),
              workspaceId: otherId,
            }),
            { headers },
          );
          for (const owner of [workspaceId, otherId]) {
            s3.objects.set(keyOf(owner), { contentType: "image/png", size: 9 });
          }

          yield* peal.DeleteMediaAsset(new DeleteMediaAsset({ mediaId, workspaceId }), { headers });
          const removed = yield* runMediaDeletionOnce();

          expect(removed).toEqual({ deletedFiles: 1, failedDeletions: 0 });
          expect([...s3.objects.keys()]).toEqual([keyOf(otherId)]);
          const own = yield* store.getMediaAsset(workspaceId, mediaId);
          const others = yield* store.getMediaAsset(otherId, mediaId);
          expect([own, others?.objectKey]).toEqual([null, keyOf(otherId)]);
        }).pipe(Effect.provide(serverLayer(databaseUrl, s3)));
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );
});

describe.skipIf(postgresUrl.length === 0)("files that earlier versions left in storage", () => {
  it.live(
    "are deleted once, and files still in the library are kept",
    () =>
      Effect.gen(function* () {
        const s3 = makeFakeS3();
        const databaseUrl = yield* ownDatabase;
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient;
          const store = yield* OperationalStore;
          const peal = yield* PealApi.Client;
          const auth = yield* AuthService;
          const headers = yield* auth.internalSystemHeaders("media-deletion-test");
          const workspaceId = WorkspaceId.make("ws_left_behind");
          const keyOf = (id: string) => `workspaces/${workspaceId}/media/${id}/a.png`;
          for (const id of ["med_deleted", "med_kept"]) {
            yield* peal.ReserveMediaUpload(
              new ReserveMediaUpload({
                byteSize: 9,
                contentType: "image/png",
                fileName: `"_tag":"Deleted"`,
                mediaId: MediaAssetId.make(id),
                storageKey: keyOf(id),
                workspaceId,
              }),
              { headers },
            );
            s3.objects.set(keyOf(id), { contentType: "image/png", size: 9 });
          }
          yield* peal.DeleteMediaAsset(
            new DeleteMediaAsset({ mediaId: MediaAssetId.make("med_deleted"), workspaceId }),
            { headers },
          );
          // What an earlier version left: a deleted media, and nothing else about it.
          yield* sql`DELETE FROM peal_domain_sync_marks`;
          yield* sql`DELETE FROM peal_scheduled_jobs`;
          yield* sql`DELETE FROM peal_media_assets`;

          const first = yield* runScheduledJobRetentionOnce();
          expect(first.mediaDeletionsResumed).toBe(1);
          const removed = yield* runMediaDeletionOnce();
          expect(removed).toEqual({ deletedFiles: 1, failedDeletions: 0 });
          expect([...s3.objects.keys()]).toEqual([keyOf("med_kept")]);

          // The late pass is still waiting. When its time comes, it finds what landed meanwhile.
          s3.objects.set(keyOf("med_deleted"), { contentType: "image/png", size: 9 });
          const early = yield* runMediaDeletionOnce();
          expect(early.deletedFiles).toBe(0);
          yield* sql`UPDATE peal_scheduled_jobs SET run_at = now()`;
          const late = yield* runMediaDeletionOnce();
          expect(late).toEqual({ deletedFiles: 1, failedDeletions: 0 });

          // Finished jobs are pruned in time, and that must not start it all again.
          yield* sql`DELETE FROM peal_scheduled_jobs`;
          const second = yield* runScheduledJobRetentionOnce();
          expect(second.mediaDeletionsResumed).toBe(0);
          const scheduledAgain = yield* store.claimDueJobs("mediaDeletion");
          expect(scheduledAgain).toEqual([]);
        }).pipe(Effect.provide(serverLayer(databaseUrl, s3)));
      }).pipe(Effect.scoped),
    { timeout: 60_000 },
  );
});
