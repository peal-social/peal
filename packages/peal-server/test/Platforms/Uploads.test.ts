import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  defaultUploadSlots,
  holdOn,
  largeUpload,
  MediaFiles,
  streamOf,
  UploadChunk,
} from "../../src/Platforms/MediaFiles.ts";
import { Unavailable } from "../../src/Platforms/Refusal/Unavailable.ts";
import { manyFiles, video, videoBytes } from "./manyFiles.ts";

// The upload slots and the streamed files: a process sends so many large
// files at once, each a chunk in memory at a time, so a busy minute of
// videos never holds several of them whole. Synthetic files only.

const gibibyte = 1024 * 1024 * 1024;

describe("upload slots", () => {
  it("follow the process's memory: one a gibibyte, two at least, eight at most", () => {
    assert.strictEqual(defaultUploadSlots(gibibyte / 2), 2);
    assert.strictEqual(defaultUploadSlots(4 * gibibyte), 4);
    assert.strictEqual(defaultUploadSlots(64 * gibibyte), 8);
  });

  it.effect(
    "a large file waits for a slot until the one before lets it go; a small file never waits",
    () =>
      Effect.gen(function* () {
        const files = yield* MediaFiles;
        const large = yield* files.deliver({ workspaceId: "ws" as never, assetId: video });
        const big = { ...large, byteSize: largeUpload };
        const small = { ...large, byteSize: largeUpload - 1 };
        const slots = yield* Semaphore.make(1);
        const hold = holdOn(slots);
        const first = yield* Scope.make();
        yield* hold(big).pipe(Scope.provide(first));
        const started = yield* Deferred.make<void>();
        const second = yield* Effect.forkChild(
          hold(big).pipe(Effect.andThen(Deferred.succeed(started, undefined)), Effect.scoped),
        );
        yield* Effect.yieldNow;
        const startedBeforeRelease = yield* Deferred.isDone(started);
        assert.isFalse(startedBeforeRelease);
        // A picture passes while the slot is taken.
        yield* Effect.scoped(hold(small));
        yield* Scope.close(first, Exit.void);
        yield* Fiber.join(second);
        const startedAfterRelease = yield* Deferred.isDone(started);
        assert.isTrue(startedAfterRelease);
      }).pipe(Effect.provide(manyFiles().layer)),
  );
});

describe("a file streamed", () => {
  it.effect("is read a chunk at a time, never whole, and comes out byte for byte", () =>
    Effect.gen(function* () {
      const many = manyFiles();
      const read = yield* Effect.gen(function* () {
        const files = yield* MediaFiles;
        const file = yield* files.deliver({ workspaceId: "ws" as never, assetId: video });
        const upload = streamOf(files, file);
        assert.strictEqual(upload.length, videoBytes.byteLength);
        return yield* Stream.runCollect(upload.chunks);
      }).pipe(Effect.provide(many.layer), Effect.provideService(UploadChunk, 1024 * 1024));
      assert.strictEqual(read.length, 6);
      assert.isAtMost(many.largestRead(), 1024 * 1024);
      assert.deepStrictEqual(Buffer.concat(read), Buffer.from(videoBytes));
    }),
  );

  it.effect(
    "a store that answers fewer bytes than asked fails the stream: the body is never shorter than it said",
    () =>
      Effect.gen(function* () {
        const many = manyFiles();
        const failed = yield* Effect.gen(function* () {
          const files = yield* MediaFiles;
          const file = yield* files.deliver({ workspaceId: "ws" as never, assetId: video });
          // The delivery says more than the store holds.
          return yield* Stream.runCollect(
            streamOf(files, { ...file, byteSize: file.byteSize + 10 }).chunks,
          ).pipe(Effect.flip);
        }).pipe(Effect.provide(many.layer), Effect.provideService(UploadChunk, 1024 * 1024));
        assert.instanceOf(failed, Unavailable);
      }),
  );
});
