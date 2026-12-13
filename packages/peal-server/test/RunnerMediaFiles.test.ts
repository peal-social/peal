import * as InMemory from "@alchemy.run/domain/InMemory";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InviteeAddressesLive } from "../src/Access/InviteeAddresses.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { MemoryAuthMail } from "../src/Auth/AuthMail.ts";
import { AuthRoutes } from "../src/Auth/Routes.ts";
import { MemoryFiles } from "../src/Media/MemoryBucket.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { MediaClientSlot, MediaFiles } from "../src/Platforms/MediaFiles.ts";
import { MediaRefused } from "../src/Platforms/Refusal/MediaRefused.ts";
import { browser, openWorkspace } from "./accounts.ts";
import { png } from "./Platforms/support.ts";

// Regression tests for Docker runner wiring (`Docker/Peal.ts`):
// Runners build ONLY `RunnerHost.models` and `RunnerHost.jobs` (never `clients`).
// `fillMediaFiles` must live in `PealLive`'s `fills` (not `clients`), otherwise
// `MediaClientSlot` stays empty and `MediaFiles.deliver` deadlocks forever on
// every media publish. Synthetic data only.

const makeRunnerHost = () => {
  const memory = InMemory.make();
  const host = hostPeal(
    memory.layer,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, {
      secret: inMemorySecret,
      requireEmailVerification: false,
      rateLimit: false,
      mail: MemoryAuthMail,
    }),
    outsideInMemory(),
  );
  const waitIdle: Effect.Effect<void> = Effect.flatMap(memory.control.idle, (isIdle) =>
    isIdle ? Effect.void : Effect.yieldNow.pipe(Effect.andThen(waitIdle)),
  );
  const settled = Layer.effectDiscard(memory.control.drain.pipe(Effect.andThen(waitIdle)));
  // Exact runner shape from `Docker/Peal.ts`: `models` + `jobs`, never `clients`.
  const runnerProcess = settled.pipe(Layer.provideMerge(Layer.mergeAll(host.models, host.jobs)));
  return { host, runnerProcess };
};

describe("runner-only PealLive models (without clients)", () => {
  it.live(
    "fills MediaClientSlot and resolves MediaFiles.deliver instead of deadlocking",
    () => {
      const { runnerProcess } = makeRunnerHost();
      return Effect.gen(function* () {
        const slot = yield* MediaClientSlot;
        const slotFilled = yield* Deferred.isDone(slot);
        assert.isTrue(slotFilled);

        const files = yield* MediaFiles;
        const result = yield* files
          .deliver({
            workspaceId: WorkspaceId.make("ws-runner-media-missing"),
            assetId: MediaAssetId.make("asset-runner-media-missing"),
          })
          .pipe(Effect.flip, Effect.timeoutOption(Duration.seconds(5)));

        assert.isTrue(Option.isSome(result));
        if (Option.isSome(result)) {
          assert.instanceOf(result.value, MediaRefused);
          assert.strictEqual(result.value.code, "mediaUnavailable");
        }
      }).pipe(Effect.provide(runnerProcess), Effect.orDie);
    },
    30_000,
  );

  it.live(
    "delivers a ready media asset and its bytes when built without host.clients",
    () => {
      const { host, runnerProcess } = makeRunnerHost();
      const accessClient = AccessApi.layerClientInProcess.pipe(Layer.provide(host.access));
      const mediaClient = MediaApi.layerClientInProcess.pipe(Layer.provide(host.media));
      const authRoutes = HttpRouter.serve(AuthRoutes).pipe(
        Layer.provide(
          Layer.mergeAll(
            host.access,
            AccessInternalApi.layerClientInProcess.pipe(Layer.provide(host.access)),
            InviteeAddressesLive(inMemorySecret),
          ),
        ),
        Layer.provideMerge(NodeHttpServer.layerTest),
      );
      // Still never touches `host.clients`.
      const layer = Layer.mergeAll(runnerProcess, accessClient, mediaClient, authRoutes).pipe(
        Layer.orDie,
      );

      return Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws-runner-media-ready");
        const owner = yield* openWorkspace(workspaceId);
        const headers = browser(owner, workspaceId);
        const media = yield* MediaApi.Client;
        const assetId = MediaAssetId.make("asset-runner-media-ready");

        yield* media.CreateUpload(
          {
            assetId,
            workspaceId,
            contentType: "image/png",
            byteSize: png.byteLength,
            fileName: "synthetic.png",
          },
          { headers, consistency: "strong" },
        );
        yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), {
          bytes: png,
          contentType: "image/png",
        });
        yield* media.CompleteUpload({ assetId, workspaceId }, { headers });

        // Wait for the probe policy to mark the uploaded image ready.
        const waitReady: Effect.Effect<void> = Effect.gen(function* () {
          const details = yield* media.Details.get(assetId, { headers }).pipe(Effect.orDie);
          if (details?.status === "ready") return;
          yield* Effect.sleep(Duration.millis(25));
          return yield* waitReady;
        });
        yield* waitReady.pipe(
          Effect.timeoutOrElse({
            duration: Duration.seconds(10),
            orElse: () => Effect.die(new Error("asset did not become ready")),
          }),
        );

        const files = yield* MediaFiles;
        const delivered = yield* files
          .deliver({ workspaceId, assetId })
          .pipe(Effect.timeoutOption(Duration.seconds(5)));

        assert.isTrue(Option.isSome(delivered));
        if (Option.isSome(delivered)) {
          assert.strictEqual(delivered.value.assetId, assetId);
          assert.strictEqual(delivered.value.contentType, "image/png");
          assert.strictEqual(delivered.value.byteSize, png.byteLength);
          const bytes = yield* files.bytes(delivered.value);
          assert.deepStrictEqual(Buffer.from(bytes), Buffer.from(png));
        }
      }).pipe(Effect.provide(layer), Effect.orDie);
    },
    30_000,
  );
});
