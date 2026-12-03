import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { MemoryAssetIndex } from "../src/Asset/AssetIndex.ts";
import { CompleteUpload, UploadFinished } from "../src/Asset/CompleteUpload.command.ts";
import { UploadStored } from "../src/Asset/RecordArrival.command.ts";
import { AssetReady } from "../src/Asset/RecordProbe.command.ts";
import { Media, MediaHandlers } from "../src/Media.model.ts";
import { Attachments } from "../src/Systems/Attachments.external.ts";
import { Bucket } from "../src/Systems/Bucket.external.ts";
import { Probe } from "../src/Systems/Probe.external.ts";
import { MemorySigner } from "../src/Systems/Signer.ts";
import {
  a1,
  allowing,
  as,
  asset1,
  at,
  create,
  created,
  image,
  roomTaken,
  storage,
  ws,
} from "./fixtures.ts";

const complete = () => CompleteUpload.make({ assetId: a1, workspaceId: ws });

// What the workspace's webhook endpoints hear of an upload, through the
// `Announcements` port, recorded as the server would send it. Synthetic ids only.

const recording = () => {
  const told: Array<Fact> = [];
  const story = Story.make(Media, {
    layer: MediaHandlers.pipe(
      Layer.provide(
        Layer.mergeAll(
          MemorySigner,
          MemoryAssetIndex,
          Layer.succeed(
            Announcements,
            Announcements.of({ announce: (fact) => Effect.sync(() => void told.push(fact)) }),
          ),
        ),
      ),
    ),
    stub: [Bucket, Probe, Attachments],
  });
  return { told, story };
};

describe("an upload, told to the workspace's endpoints", () => {
  it.effect("ready once probed: told once, with its content type, keyed by the event", () => {
    const { told, story } = recording();
    return story(
      Story.clock(at),
      as(),
      allowing(null),
      Story.when(create()),
      Story.then(asset1, created()),
      Story.then(storage, roomTaken(1000)),
      Story.when(complete()),
      Story.then(
        asset1,
        UploadFinished.make({
          key: created().key,
          contentType: "image/png",
          byteSize: 1000,
          parts: null,
        }),
      ),
      Story.call(Bucket.inspect, { byteSize: 1000 }),
      Story.succeed(Bucket.inspect, { _tag: "Found", byteSize: 1000, contentType: "image/png" }),
      Story.then(asset1, UploadStored.make({ key: created().key, contentType: "image/png" })),
      Story.call(Probe.read, { contentType: "image/png" }),
      Story.succeed(Probe.read, { _tag: "Read", metadata: image }),
      Story.then(asset1, AssetReady.make({ metadata: image })),
    ).pipe(
      Effect.andThen(
        Effect.sync(() => {
          assert.strictEqual(told.length, 1);
          const [ready] = told;
          assert.strictEqual(ready?._tag, "Ready");
          assert.strictEqual(ready?._tag === "Ready" && ready.contentType, "image/png");
          assert.strictEqual(ready?.assetId, a1);
          assert.strictEqual(ready?.workspaceId, ws);
          assert.ok(ready?.eventId.startsWith(`Asset/${a1}:`));
        }),
      ),
    );
  });
});
