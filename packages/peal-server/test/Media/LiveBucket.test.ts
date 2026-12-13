import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import { afterAll, assert, describe, layer } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { keyOf } from "peal-domain-media/Asset/Key";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { member } from "peal-domain-shared/Actor";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { mediaOutside } from "../../src/Media/MediaOutside.ts";
import { MarkerStore, s3MarkerStore } from "../../src/Media/OwnerMarker.ts";
import { s3StoredFiles, StoredFiles } from "../../src/Media/StoredFiles.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { actingAs } from "../support.ts";
import { hasFfmpeg, syntheticImage, syntheticVideo } from "./files.ts";
import { emptyPrefix, liveSettings, underPrefix } from "./live.ts";

// The media model through its Api against a real S3-compatible bucket,
// when `PEAL_TEST_S3_ENDPOINT` names one (see live.ts): the bytes go
// straight to the bucket's signed URLs, as a browser sends them, the probe
// reads them back from the bucket, and the deletes go through the folder's
// owner marker. Every key is under the run's own prefix, emptied at the end.
// Synthetic files only.

const encoder = new TextEncoder();

/** A PDF of three pages with a stream of `padding` bytes, so it is large enough to go in parts. */
const paddedPdf = (padding: number): Uint8Array<ArrayBuffer> => {
  const head = encoder.encode(
    [
      "%PDF-1.4\n",
      "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
      "2 0 obj\n<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>\nendobj\n",
      "3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n",
      "4 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n",
      "5 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n",
      `6 0 obj\n<< /Length ${padding} >>\nstream\n`,
    ].join(""),
  );
  const tail = encoder.encode("\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
  const whole = new Uint8Array(head.length + padding + tail.length);
  whole.set(head, 0);
  whole.fill(0x20, head.length, head.length + padding);
  whole.set(tail, head.length + padding);
  return whole;
};

/**
 * Reads until `done` holds, every 250 ms for up to 60 seconds; fails when it
 * never does. A read that fails counts as not yet: the read side learns of
 * a file a moment after its command.
 */
const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.asSome,
    Effect.orElseSucceed(() => Option.none<A>()),
    Effect.repeat({
      schedule: Schedule.spaced("250 millis"),
      until: (found) => Option.exists(found, done),
      times: 240,
    }),
    Effect.flatMap((found) =>
      Option.isSome(found) && done(found.value)
        ? Effect.succeed(found.value)
        : Effect.die("never came to pass"),
    ),
  );

const send = (
  request: {
    readonly method: string;
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
  },
  body?: Uint8Array,
) =>
  Effect.promise(() =>
    fetch(request.url, {
      method: request.method,
      headers: request.headers,
      ...(body === undefined ? {} : { body: body as Uint8Array<ArrayBuffer> }),
    }),
  );

// Collected even when skipped: without a bucket it builds nothing that reaches one.
describe.skipIf(Option.isNone(liveSettings))(
  "media on a real bucket (PEAL_TEST_S3_ENDPOINT)",
  () => {
    if (Option.isNone(liveSettings)) return;
    const settings = liveSettings.value;

    // The server's outside in memory, but the media model's on the bucket.
    const outside = Layer.merge(outsideInMemory(), mediaOutside(liveSettings)).pipe(Layer.orDie);
    const host = hostPeal(
      Domain.InMemory,
      MemoryStores,
      AuthLive(Memory(), { secret: inMemorySecret }),
      outside,
    );
    const workspaceId = WorkspaceId.make(`ws-live-${Math.random().toString(36).slice(2, 8)}`);
    const asMember = MediaApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(MediaApi.client, protocol)),
      Effect.provide(actingAs(member(workspaceId, ["media:read", "media:upload", "media:delete"]))),
    );
    const world = Layer.mergeAll(
      host.media,
      host.clients,
      s3StoredFiles(settings),
      s3MarkerStore(settings),
      RuntimeContext.phantom,
    );
    // One world for the whole run, on the real clock: one database, so one claim on the folder.
    const inWorld = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.scoped(effect);

    /** Declares a file, and answers its signed target once the bucket can take it. */
    const declare = (assetId: MediaAssetId, contentType: string, bytes: Uint8Array) =>
      Effect.gen(function* () {
        const media = yield* asMember;
        yield* media.CreateUpload({
          assetId,
          workspaceId,
          contentType,
          byteSize: bytes.byteLength,
          fileName: "synthetic",
        });
        // A large file's parts can be signed once the bucket opened its upload.
        const target = yield* media.Target({ assetId }).pipe(
          // The file reads as not found until its creation reaches the read side, a moment after.
          Effect.retry({
            while: (error) => error._tag === "PartsNotOpen" || error._tag === "AssetNotFound",
            schedule: Schedule.spaced("250 millis"),
            times: 40,
          }),
        );

        return { media, target };
      });

    const stored = (key: string) =>
      Effect.flatMap(StoredFiles, (files) => files.read(key, { limit: 1, first: 1 }));

    afterAll(async () => {
      const left = await Effect.runPromise(
        emptyPrefix(settings).pipe(
          Effect.tap((left) =>
            Console.info(
              `live media run: the prefix holds ${left.keys.length} keys and ${left.uploads.length} open uploads after the cleanup`,
            ),
          ),
        ),
      );
      if (left.keys.length > 0 || left.uploads.length > 0)
        throw new Error("The live run's prefix is not empty");
    });

    layer(world, { timeout: 60_000, excludeTestServices: true })((it) => {
      it.effect(
        "a single upload is stored once through its signed PUT, refused while its bytes are missing, probed, delivered and deleted",
        () =>
          inWorld(
            Effect.gen(function* () {
              const assetId = MediaAssetId.make(
                `asset-single-${Math.random().toString(36).slice(2, 8)}`,
              );
              const png = yield* Effect.promise(() => syntheticImage("png", 3, 2));
              const { media, target } = yield* declare(assetId, "image/png", png);
              assert.strictEqual(target._tag, "Single");
              if (target._tag !== "Single") return;

              // Completed before the bytes are sent: the bucket holds nothing, the file waits again.
              yield* media.CompleteUpload({ assetId, workspaceId });
              yield* waitFor(media.Details.get(assetId), (file) => file?.status === "pending");

              const sent = yield* send(target.request, png);
              assert.strictEqual(sent.status, 200);
              // The signature binds `if-none-match: *`: the same URL cannot replace the file.
              const again = yield* send(target.request, png);
              assert.strictEqual(again.status, 412);

              yield* media.CompleteUpload({ assetId, workspaceId });
              const ready = yield* waitFor(
                media.Details.get(assetId),
                (file) => file?.status === "ready",
              );
              assert.deepStrictEqual([ready?.metadata?.width, ready?.metadata?.height], [3, 2]);

              const delivered = yield* (yield* MediaInternalApi.Client).Delivery({
                workspaceId,
                assetId,
              });
              const fetched = yield* send(delivered.download);
              assert.strictEqual(fetched.status, 200);
              assert.deepStrictEqual(
                new Uint8Array(yield* Effect.promise(() => fetched.arrayBuffer())),
                png,
              );

              yield* media.DeleteAsset({ assetId, workspaceId });
              const key = keyOf(workspaceId, assetId, "image/png");
              yield* waitFor(stored(key), (read) => read._tag === "Missing");
            }),
          ),
        120_000,
      );

      it.effect(
        "a multipart upload is refused while a part is missing, then joined, probed and deleted",
        () =>
          inWorld(
            Effect.gen(function* () {
              const assetId = MediaAssetId.make(
                `asset-parts-${Math.random().toString(36).slice(2, 8)}`,
              );
              const pdf = paddedPdf(17 * 1024 * 1024);
              const { media, target } = yield* declare(assetId, "application/pdf", pdf);
              assert.strictEqual(target._tag, "Multipart");
              if (target._tag !== "Multipart") return;
              assert.strictEqual(target.parts.length, 3);
              let offset = 0;
              const slices = target.parts.map((part) => {
                const slice = pdf.subarray(offset, offset + part.byteSize);
                offset += part.byteSize;
                return { part, slice };
              });

              // Every part but the last, then completed: incomplete, the file waits again.
              for (const { part, slice } of slices.slice(0, -1))
                assert.strictEqual((yield* send(part.request, slice)).status, 200);
              yield* media.CompleteUpload({ assetId, workspaceId });
              yield* waitFor(media.Details.get(assetId), (file) => file?.status === "pending");

              const [last] = slices.slice(-1);
              if (last !== undefined)
                assert.strictEqual((yield* send(last.part.request, last.slice)).status, 200);
              yield* media.CompleteUpload({ assetId, workspaceId });
              const ready = yield* waitFor(
                media.Details.get(assetId),
                (file) => file?.status === "ready",
              );
              assert.strictEqual(ready?.metadata?.pages, 3);
              assert.strictEqual(ready?.byteSize, pdf.byteLength);

              yield* media.DeleteAsset({ assetId, workspaceId });
              yield* waitFor(
                stored(keyOf(workspaceId, assetId, "application/pdf")),
                (read) => read._tag === "Missing",
              );
            }),
          ),
        180_000,
      );

      it.effect.skipIf(!hasFfmpeg)(
        "a video is probed by the media prober over the bucket's signed address",
        () =>
          inWorld(
            Effect.gen(function* () {
              const assetId = MediaAssetId.make(
                `asset-video-${Math.random().toString(36).slice(2, 8)}`,
              );
              const video = syntheticVideo("mp4");
              const { media, target } = yield* declare(assetId, "video/mp4", video);
              if (target._tag !== "Single") return assert.fail("a small video goes in one request");
              assert.strictEqual((yield* send(target.request, video)).status, 200);
              yield* media.CompleteUpload({ assetId, workspaceId });
              const ready = yield* waitFor(
                media.Details.get(assetId),
                (file) => file?.status === "ready" || file?.probeFinal === true,
              );
              assert.deepInclude(ready?.metadata ?? {}, {
                width: 320,
                height: 240,
                codec: "mpeg4",
              });
              yield* media.DeleteAsset({ assetId, workspaceId });
              yield* waitFor(
                stored(keyOf(workspaceId, assetId, "video/mp4")),
                (read) => read._tag === "Missing",
              );
            }),
          ),
        120_000,
      );

      it.effect(
        "a delete keeps the bytes while the folder's marker names another database",
        () =>
          inWorld(
            Effect.gen(function* () {
              const assetId = MediaAssetId.make(
                `asset-marker-${Math.random().toString(36).slice(2, 8)}`,
              );
              const png = yield* Effect.promise(() => syntheticImage("png", 2, 2));
              const { media, target } = yield* declare(assetId, "image/png", png);
              if (target._tag !== "Single") return assert.fail("a small image goes in one request");
              assert.strictEqual((yield* send(target.request, png)).status, 200);
              yield* media.CompleteUpload({ assetId, workspaceId });
              yield* waitFor(media.Details.get(assetId), (file) => file?.status === "ready");

              // Another database's marker, as a restored copy would find it.
              const markers = yield* MarkerStore;
              const wrote = yield* markers.replace(
                {
                  id: "another-synthetic-database",
                  epoch: 99,
                  system: "7300000000000000009",
                  timeline: 1,
                },
                Option.none(),
              );
              assert.isTrue(wrote);

              yield* media.DeleteAsset({ assetId, workspaceId });
              // Deleted: the member no longer finds it.
              yield* waitFor(
                media.Details.get(assetId).pipe(
                  Effect.map((file) => file === null || file.status === null),
                  Effect.catchTag("AssetNotFound", () => Effect.succeed(true)),
                ),
                (gone) => gone,
              );
              // The removal ran and was refused: the bytes stay.
              yield* Effect.sleep("3 seconds");
              const key = keyOf(workspaceId, assetId, "image/png");
              assert.strictEqual((yield* stored(key))._tag, "Bytes");
              const listed = yield* underPrefix(settings);
              assert.isTrue(listed.keys.includes(`${settings.prefix}${key}`));
            }),
          ),
        120_000,
      );
    });
  },
);
