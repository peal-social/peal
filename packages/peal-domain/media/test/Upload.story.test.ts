import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AltTextTooLong } from "../src/Asset/AltTextTooLong.rejection.ts";
import { AssetNotFound } from "../src/Asset/AssetNotFound.rejection.ts";
import {
  CloseUpload,
  UploadExpired,
  UploadWindowClosed,
} from "../src/Asset/CloseUpload.command.ts";
import {
  AssetExpired,
  AssetRejected,
  CompleteUpload,
  ProbeRequested,
  UploadFinished,
} from "../src/Asset/CompleteUpload.command.ts";
import {
  AssetExists,
  InvalidAssetId,
  StorageFull,
  TooLarge,
  UnsupportedType,
} from "../src/Asset/CreateUpload.command.ts";
import { Details } from "../src/Asset/Details.view.ts";
import { List } from "../src/Asset/List.query.ts";
import {
  UploadIncomplete,
  UploadRejected,
  UploadStored,
} from "../src/Asset/RecordArrival.command.ts";
import { PartsOpened, RecordParts } from "../src/Asset/RecordParts.command.ts";
import { AssetReady, ProbeFailed, RecordProbe } from "../src/Asset/RecordProbe.command.ts";
import { NotPending, PartsNotOpen, Target } from "../src/Asset/Target.query.ts";
import { RoomReleased } from "../src/Storage/ReleaseRoom.command.ts";
import { Usage } from "../src/Storage/Usage.view.ts";
import { Bucket } from "../src/Systems/Bucket.external.ts";
import { Probe } from "../src/Systems/Probe.external.ts";
import {
  a1,
  a2,
  allowing,
  as,
  asset1,
  asset2,
  at,
  create,
  created,
  image,
  keyFor,
  mebibyte,
  onDay,
  otherWs,
  roomTaken,
  storage,
  story,
  windowEnd,
  ws,
} from "./fixtures.ts";

const key = keyFor();
const complete = (assetId = a1) => CompleteUpload.make({ assetId, workspaceId: ws });

describe("a file in one request", () => {
  it.effect("is declared, sent, checked, probed, and ready", () =>
    onDay(at)(
      story(
        Story.clock(at),
        as(),
        allowing(10 * mebibyte),
        Story.when(
          create({ fileName: "C:\\Users\\sam\\photos\\cat.png", altText: "  A cat on a mat  " }),
        ),
        Story.then(asset1, created({ fileName: "cat.png", altText: "A cat on a mat" })),
        Story.then(storage, roomTaken(1000)),
        Story.replied({
          plan: { _tag: "Single" as const },
          windowEndsAt: DateTime.makeUnsafe(windowEnd),
        }),
        Story.view(Details, asset1, { status: "pending", kind: "image", fileName: "cat.png" }),
        Story.view(Usage, storage, { bytes: 1000 }),
        // One PUT, signed for ten minutes, with the type, the length and if-none-match.
        Story.query(Target, { assetId: a1 }, (target) => {
          assert.strictEqual(target._tag, "Single");
          if (target._tag !== "Single") return;
          assert.deepStrictEqual(target.request.headers, {
            "content-type": "image/png",
            "content-length": "1000",
            "if-none-match": "*",
          });
          assert.strictEqual(
            DateTime.formatIso(target.request.expiresAt),
            "2026-11-20T10:10:00.000Z",
          );
        }),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        Story.replied({ status: "checking", probe: null } as const),
        Story.call(Bucket.inspect, { key, byteSize: 1000, parts: null }),
        Story.succeed(Bucket.inspect, {
          _tag: "Found",
          byteSize: 1000,
          contentType: "image/png; charset=binary",
        }),
        Story.then(asset1, UploadStored.make({ key, contentType: "image/png" })),
        Story.call(Probe.read, { key, contentType: "image/png" }),
        Story.succeed(Probe.read, { _tag: "Read", metadata: image }),
        Story.then(asset1, AssetReady.make({ metadata: image })),
        Story.view(Details, asset1, { status: "ready", metadata: image, probe: null }),
        // Completing a ready file records nothing.
        Story.when(complete()),
        Story.then(asset1),
        Story.replied({ status: "ready", probe: null } as const),
        Story.query(Target, { assetId: a1 }),
        Story.rejected(NotPending.make({ assetId: a1, status: "ready" })),
        // The window closes on a stored file: nothing happens.
        Story.clock(windowEnd),
        Story.then(asset1),
        Story.then(storage),
      ),
    ),
  );

  it.effect(
    "bytes not all there leave it pending, to complete again; a check running records nothing more",
    () =>
      story(
        Story.clock(at),
        as(),
        allowing(null),
        Story.when(create()),
        Story.then(asset1, created()),
        Story.then(storage, roomTaken(1000)),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        Story.when(complete()),
        Story.then(asset1),
        Story.replied({ status: "checking", probe: null } as const),
        Story.call(Bucket.inspect, { key }),
        Story.succeed(Bucket.inspect, { _tag: "Missing" }),
        Story.then(asset1, UploadIncomplete.make()),
        Story.view(Details, asset1, { status: "pending" }),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        Story.call(Bucket.inspect, { key }),
        Story.succeed(Bucket.inspect, { _tag: "Found", byteSize: 1000, contentType: "image/png" }),
        Story.then(asset1, UploadStored.make({ key, contentType: "image/png" })),
        Story.call(Probe.read, { key }),
        Story.succeed(Probe.read, { _tag: "Read", metadata: image }),
        Story.then(asset1, AssetReady.make({ metadata: image })),
      ),
  );
});

describe("a large file in parts", () => {
  const video = mebibyte * 41;
  const videoKey = keyFor(a1, "video/mp4");

  it.effect(
    "waits for the bucket to open its upload, then signs each part, and joins them when completed",
    () =>
      onDay(at)(
        story(
          Story.clock(at),
          as(),
          allowing(null),
          Story.when(create({ contentType: "video/mp4", byteSize: video })),
          Story.then(asset1, created({ contentType: "video/mp4", byteSize: video })),
          Story.then(storage, roomTaken(video)),
          Story.replied({
            plan: { _tag: "Multipart" as const, partSize: 8 * mebibyte, parts: 6 },
            windowEndsAt: DateTime.makeUnsafe(windowEnd),
          }),
          // Until the bucket answers, the parts cannot be signed.
          Story.call(Bucket.open, { key: videoKey, contentType: "video/mp4" }),
          Story.query(Target, { assetId: a1 }),
          Story.rejected(PartsNotOpen.make({ assetId: a1 })),
          Story.succeed(Bucket.open, { uploadId: "upload-1" }),
          Story.then(asset1, PartsOpened.make({ uploadId: "upload-1" })),
          // Six parts of 8 MiB but the last, of 1 MiB, each signed for six hours.
          Story.query(Target, { assetId: a1 }, (target) => {
            assert.strictEqual(target._tag, "Multipart");
            if (target._tag !== "Multipart") return;
            assert.deepStrictEqual(
              target.parts.map((part) => [part.partNumber, part.byteSize]),
              [1, 2, 3, 4, 5, 6].map((n) => [n, n === 6 ? mebibyte : 8 * mebibyte]),
            );
            assert.strictEqual(
              DateTime.formatIso(target.parts[0]!.request.expiresAt),
              "2026-11-20T16:00:00.000Z",
            );
          }),
          Story.when(complete()),
          Story.then(
            asset1,
            UploadFinished.make({
              key: videoKey,
              contentType: "video/mp4",
              byteSize: video,
              parts: { uploadId: "upload-1", partSize: 8 * mebibyte },
            }),
          ),
          Story.call(Bucket.inspect, {
            key: videoKey,
            parts: { uploadId: "upload-1", partSize: 8 * mebibyte },
          }),
          Story.succeed(Bucket.inspect, {
            _tag: "Found",
            byteSize: video,
            contentType: "video/mp4",
          }),
          Story.then(asset1, UploadStored.make({ key: videoKey, contentType: "video/mp4" })),
          // No video probe on this server: uploaded, and probed again on the next completion.
          Story.call(Probe.read, { key: videoKey }),
          Story.succeed(Probe.read, { _tag: "Failed", reason: "unavailable" }),
          Story.then(
            asset1,
            ProbeFailed.make({ reason: "unavailable", unreadable: 0, final: false }),
          ),
          Story.view(Details, asset1, {
            status: "uploaded",
            probe: "unavailable",
            probeFinal: false,
          }),
          Story.when(complete()),
          Story.then(asset1, ProbeRequested.make({ key: videoKey, contentType: "video/mp4" })),
          Story.replied({ status: "uploaded", probe: "pending" } as const),
          Story.call(Probe.read, { key: videoKey }),
          Story.succeed(Probe.read, {
            _tag: "Read",
            metadata: { width: 1920, height: 1080, durationMs: 12_000, codec: "h264", pages: null },
          }),
          Story.then(
            asset1,
            AssetReady.make({
              metadata: {
                width: 1920,
                height: 1080,
                durationMs: 12000,
                codec: "h264",
                pages: null,
              },
            }),
          ),
        ),
      ),
  );
});

describe("declaring a file", () => {
  it.effect(
    "is refused without media:upload, for an id that cannot be a key, a type Peal does not store, or past the kind's size",
    () =>
      story(
        allowing(null),
        as(ws, ["media:read"]),
        Story.when(create()),
        Story.rejected(MissingPermission.make({ permission: "media:upload" })),
        as(otherWs),
        Story.when(create()),
        Story.rejected(MissingPermission.make({ permission: "media:upload" })),
        as(),
        Story.when(create({ assetId: a1.replace("0195", "../") as typeof a1 })),
        Story.rejected(InvalidAssetId.make({ assetId: a1.replace("0195", "../") })),
        Story.when(create({ contentType: "image/heic" })),
        Story.rejected(UnsupportedType.make({ contentType: "image/heic" })),
        Story.when(create({ byteSize: 16 * mebibyte + 1 })),
        Story.rejected(
          TooLarge.make({ byteSize: 16 * mebibyte + 1, kind: "image", maxByteSize: 16 * mebibyte }),
        ),
        Story.when(create({ altText: "a".repeat(2001) })),
        Story.rejected(AltTextTooLong.make({ length: 2001, maxLength: 2000 })),
        Story.then(asset1),
        Story.then(storage),
      ),
  );

  it.effect("takes the type as browsers name it, and refuses an id already used", () =>
    story(
      Story.clock(at),
      allowing(null),
      as(),
      Story.when(create({ contentType: "IMAGE/PNG; charset=binary", altText: "   " })),
      Story.then(asset1, created()),
      Story.then(storage, roomTaken(1000)),
      Story.when(create({ contentType: "image/jpeg" })),
      Story.rejected(AssetExists.make({ assetId: a1 })),
    ),
  );
});

describe("storage", () => {
  it.effect(
    "counts pending files, pooled with the customer's other workspaces, and refuses past the allowance",
    () =>
      story(
        Story.clock(at),
        as(),
        // 3,000 bytes for the pool, 1,500 of them counted by its other workspaces.
        allowing(3000, 1500),
        Story.when(create({ byteSize: 1000 })),
        Story.then(asset1, created()),
        Story.then(storage, roomTaken(1000)),
        Story.when(create({ assetId: a2, byteSize: 501 })),
        Story.rejected(StorageFull.make({ allowance: 3000, used: 2500, requested: 501 })),
        Story.when(create({ assetId: a2, byteSize: 500 })),
        Story.then(asset2, created({ assetId: a2, byteSize: 500 })),
        Story.then(storage, roomTaken(500, 1500, a2)),
        Story.view(Usage, storage, { bytes: 1500 }),
      ),
  );

  it.effect("gives back a refused file's room, so the next one fits", () =>
    story(
      Story.clock(at),
      as(),
      allowing(1500),
      Story.when(create({ byteSize: 1000 })),
      Story.then(asset1, created()),
      Story.then(storage, roomTaken(1000)),
      Story.when(create({ assetId: a2, byteSize: 1000 })),
      Story.rejected(StorageFull.make({ allowance: 1500, used: 1000, requested: 1000 })),
      // The bucket holds another size than declared: refused, deleted, room given back.
      Story.when(complete()),
      Story.then(
        asset1,
        UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
      ),
      Story.call(Bucket.inspect, { key }),
      Story.succeed(Bucket.inspect, { _tag: "Found", byteSize: 999, contentType: "image/png" }),
      Story.then(
        asset1,
        UploadRejected.make({ workspaceId: ws, reason: "sizeMismatch", key, released: 1000 }),
      ),
      Story.call(Bucket.remove, { key }),
      Story.succeed(Bucket.remove, undefined),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
      Story.when(complete()),
      Story.rejected(AssetRejected.make({ assetId: a1, reason: "sizeMismatch" })),
      Story.when(create({ assetId: a2, byteSize: 1000 })),
      Story.then(asset2, created({ assetId: a2 })),
      Story.then(storage, roomTaken(1000, 1000, a2)),
    ),
  );
});

describe("the upload window", () => {
  it.effect(
    "a file still pending when it closes expires: its key is cleared and its room given back",
    () =>
      onDay("2026-11-20T16:01:00Z")(
        story(
          Story.clock(at),
          as(),
          allowing(null),
          Story.when(create()),
          Story.then(asset1, created()),
          Story.then(storage, roomTaken(1000)),
          // An hour before the window closes, nothing is signed any more.
          Story.query(Target, { assetId: a1 }),
          Story.rejected(AssetExpired.make({ assetId: a1 })),
          Story.clock("2026-11-20T16:59:00Z"),
          Story.then(asset1),
          Story.clock(windowEnd),
          Story.then(
            asset1,
            UploadExpired.make({ workspaceId: ws, key, uploadId: null, released: 1000 }),
          ),
          Story.call(Bucket.remove, { key }),
          Story.succeed(Bucket.remove, undefined),
          Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
          Story.when(complete()),
          Story.rejected(AssetExpired.make({ assetId: a1 })),
          Story.view(Details, asset1, { status: null }),
        ),
      ),
  );

  it.effect(
    "a file being checked when it closes expires too, and the late answer records nothing and removes any found object",
    () =>
      story(
        Story.clock(at),
        as(),
        allowing(null),
        Story.when(create()),
        Story.then(asset1, created()),
        Story.then(storage, roomTaken(1000)),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        Story.call(Bucket.inspect, { key }),
        Story.clock(windowEnd),
        Story.then(
          asset1,
          UploadExpired.make({ workspaceId: ws, key, uploadId: null, released: 1000 }),
        ),
        Story.call(Bucket.remove, { key }),
        Story.succeed(Bucket.remove, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
        Story.succeed(Bucket.inspect, { _tag: "Found", byteSize: 1000, contentType: "image/png" }),
        Story.then(asset1),
        Story.call(Bucket.remove, { key }),
        Story.succeed(Bucket.remove, undefined),
      ),
  );

  it.effect(
    "a multipart upload that expires while Arrival is joining parts clears the key after Arrival finishes so no object is orphaned",
    () => {
      const video = 20 * mebibyte;
      const videoKey = keyFor(a1, "video/mp4");
      return story(
        Story.clock(at),
        as(),
        allowing(null),
        Story.when(create({ contentType: "video/mp4", byteSize: video })),
        Story.then(asset1, created({ contentType: "video/mp4", byteSize: video })),
        Story.then(storage, roomTaken(video)),
        Story.call(Bucket.open, { key: videoKey }),
        Story.succeed(Bucket.open, { uploadId: "upload-1" }),
        Story.then(asset1, PartsOpened.make({ uploadId: "upload-1" })),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({
            key: videoKey,
            contentType: "video/mp4",
            byteSize: video,
            parts: { uploadId: "upload-1", partSize: 8 * mebibyte },
          }),
        ),
        Story.call(Bucket.inspect, {
          key: videoKey,
          parts: { uploadId: "upload-1", partSize: 8 * mebibyte },
        }),
        Story.clock(windowEnd),
        Story.then(
          asset1,
          UploadExpired.make({
            workspaceId: ws,
            key: videoKey,
            uploadId: "upload-1",
            released: video,
          }),
        ),
        Story.call(Bucket.abort, { key: videoKey, uploadId: "upload-1" }),
        Story.succeed(Bucket.abort, undefined),
        Story.call(Bucket.remove, { key: videoKey }),
        Story.succeed(Bucket.remove, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: video, usedAfter: 0 })),
        Story.succeed(Bucket.inspect, {
          _tag: "Found",
          byteSize: video,
          contentType: "video/mp4",
        }),
        Story.then(asset1),
        Story.call(Bucket.abort, { key: videoKey, uploadId: "upload-1" }),
        Story.succeed(Bucket.abort, undefined),
        Story.call(Bucket.remove, { key: videoKey }),
        Story.succeed(Bucket.remove, undefined),
      );
    },
  );

  it.effect("an expired upload in parts is aborted before its key is cleared", () => {
    const video = 20 * mebibyte;
    const videoKey = keyFor(a1, "video/mp4");
    return story(
      Story.clock(at),
      as(),
      allowing(null),
      Story.when(create({ contentType: "video/mp4", byteSize: video })),
      Story.then(asset1, created({ contentType: "video/mp4", byteSize: video })),
      Story.then(storage, roomTaken(video)),
      Story.call(Bucket.open, { key: videoKey }),
      Story.succeed(Bucket.open, { uploadId: "upload-1" }),
      Story.then(asset1, PartsOpened.make({ uploadId: "upload-1" })),
      Story.clock(windowEnd),
      Story.then(
        asset1,
        UploadExpired.make({
          workspaceId: ws,
          key: videoKey,
          uploadId: "upload-1",
          released: video,
        }),
      ),
      Story.call(Bucket.abort, { key: videoKey, uploadId: "upload-1" }),
      Story.succeed(Bucket.abort, undefined),
      Story.call(Bucket.remove, { key: videoKey }),
      Story.succeed(Bucket.remove, undefined),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: video, usedAfter: 0 })),
    );
  });

  it.effect(
    "a refused file's key is cleared once more when the window closes, for a request signed before",
    () =>
      story(
        Story.clock(at),
        as(),
        allowing(null),
        Story.when(create()),
        Story.then(asset1, created()),
        Story.then(storage, roomTaken(1000)),
        Story.when(complete()),
        Story.then(
          asset1,
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        Story.call(Bucket.inspect, { key }),
        Story.succeed(Bucket.inspect, { _tag: "Found", byteSize: 1000, contentType: "image/gif" }),
        Story.then(
          asset1,
          UploadRejected.make({ workspaceId: ws, reason: "typeMismatch", key, released: 1000 }),
        ),
        Story.call(Bucket.remove, { key }),
        Story.succeed(Bucket.remove, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
        Story.clock(windowEnd),
        Story.then(asset1, UploadWindowClosed.make({ key })),
        Story.call(Bucket.remove, { key }),
        Story.succeed(Bucket.remove, undefined),
        // The deadline sent again records nothing new.
        Story.when(CloseUpload.make({ assetId: a1 })),
        Story.then(asset1, UploadWindowClosed.make({ key })),
        Story.call(Bucket.remove, { key }),
        Story.succeed(Bucket.remove, undefined),
      ),
  );
});

describe("probing", () => {
  const stored = (contentType: "image/png" | "video/mp4" | "application/pdf") => {
    const k = keyFor(a1, contentType);
    return [
      Story.given(
        asset1,
        created({ contentType }),
        UploadFinished.make({ key: k, contentType, byteSize: 1000, parts: null }),
        UploadStored.make({ key: k, contentType }),
      ),
      as(),
    ] as const;
  };

  it.effect("bytes of another format than declared are refused and deleted", () =>
    story(
      ...stored("image/png"),
      Story.when(RecordProbe.make({ assetId: a1, reading: { _tag: "Contradicted" } })),
      Story.then(
        asset1,
        UploadRejected.make({ workspaceId: ws, reason: "typeMismatch", key, released: 1000 }),
      ),
      Story.call(Bucket.remove, { key }),
      Story.succeed(Bucket.remove, undefined),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
    ),
  );

  it.effect("an unreadable image is final: completing again probes nothing", () =>
    story(
      ...stored("image/png"),
      Story.when(
        RecordProbe.make({ assetId: a1, reading: { _tag: "Failed", reason: "unreadable" } }),
      ),
      Story.then(asset1, ProbeFailed.make({ reason: "unreadable", unreadable: 1, final: true })),
      Story.when(complete()),
      Story.then(asset1),
      Story.replied({ status: "uploaded", probe: "unreadable" } as const),
      // A probe answer for a file not waiting for one records nothing.
      Story.when(RecordProbe.make({ assetId: a1, reading: { _tag: "Read", metadata: image } })),
      Story.then(asset1),
    ),
  );

  it.effect("a video unreadable three times in a row is final", () => {
    const k = keyFor(a1, "video/mp4");
    const again = [
      Story.when(complete()),
      Story.then(asset1, ProbeRequested.make({ key: k, contentType: "video/mp4" })),
      Story.call(Probe.read, { key: k }),
      Story.succeed(Probe.read, { _tag: "Failed", reason: "unreadable" }),
    ] as const;
    return story(
      ...stored("video/mp4"),
      Story.when(
        RecordProbe.make({ assetId: a1, reading: { _tag: "Failed", reason: "unreadable" } }),
      ),
      Story.then(asset1, ProbeFailed.make({ reason: "unreadable", unreadable: 1, final: false })),
      ...again,
      Story.then(asset1, ProbeFailed.make({ reason: "unreadable", unreadable: 2, final: false })),
      ...again,
      Story.then(asset1, ProbeFailed.make({ reason: "unreadable", unreadable: 3, final: true })),
      Story.when(complete()),
      Story.then(asset1),
    );
  });

  it.effect("a document of more pages than any platform shows fails for good", () =>
    story(
      ...stored("application/pdf"),
      Story.when(
        RecordProbe.make({
          assetId: a1,
          reading: {
            _tag: "Read",
            metadata: { width: null, height: null, durationMs: null, codec: null, pages: 301 },
          },
        }),
      ),
      Story.then(asset1, ProbeFailed.make({ reason: "tooManyPages", unreadable: 0, final: true })),
    ),
  );
});

describe("completing", () => {
  it.effect("is refused without media:upload, and for a file of another workspace or none", () =>
    story(
      Story.given(asset1, created()),
      as(ws, ["media:read"]),
      Story.when(complete()),
      Story.rejected(MissingPermission.make({ permission: "media:upload" })),
      as(otherWs),
      Story.when(CompleteUpload.make({ assetId: a1, workspaceId: otherWs })),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
      as(),
      Story.when(complete(a2)),
      Story.rejected(AssetNotFound.make({ assetId: a2 })),
      Story.query(Target, { assetId: a2 }),
      Story.rejected(AssetNotFound.make({ assetId: a2 })),
      as(otherWs),
      Story.query(Target, { assetId: a1 }),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
    ),
  );

  it.effect("signs nothing for a file being checked", () =>
    onDay(at)(
      story(
        Story.given(
          asset1,
          created(),
          UploadFinished.make({ key, contentType: "image/png", byteSize: 1000, parts: null }),
        ),
        as(),
        Story.query(Target, { assetId: a1 }),
        Story.rejected(NotPending.make({ assetId: a1, status: "checking" })),
      ),
    ),
  );
});

describe("a multipart upload opened twice", () => {
  it.effect("keeps the first the file recorded, and says so, so the second is aborted", () => {
    const video = 20 * mebibyte;
    return story(
      Story.given(asset1, created({ contentType: "video/mp4", byteSize: video })),
      Story.when(RecordParts.make({ assetId: a1, uploadId: "upload-1" })),
      Story.then(asset1, PartsOpened.make({ uploadId: "upload-1" })),
      Story.replied({ uploadId: "upload-1" }),
      Story.when(RecordParts.make({ assetId: a1, uploadId: "upload-2" })),
      Story.then(asset1),
      Story.replied({ uploadId: "upload-1" }),
    );
  });
});

describe("the list", () => {
  it.effect(
    "finds a file by its name, letter case aside, or by its kind, never answering the name",
    () =>
      story(
        Story.clock(at),
        as(),
        allowing(10 * mebibyte),
        Story.when(create({ fileName: "Cat on a mat.png" })),
        Story.then(asset1, created({ fileName: "Cat on a mat.png" })),
        Story.then(storage, roomTaken(1000)),
        Story.replied({
          plan: { _tag: "Single" as const },
          windowEndsAt: DateTime.makeUnsafe(windowEnd),
        }),
        Story.when(
          create({ assetId: a2, contentType: "application/pdf", fileName: "Brochure.pdf" }),
        ),
        Story.then(
          asset2,
          created({ assetId: a2, contentType: "application/pdf", fileName: "Brochure.pdf" }),
        ),
        Story.then(storage, roomTaken(1000, 2000, a2)),
        Story.replied({
          plan: { _tag: "Single" as const },
          windowEndsAt: DateTime.makeUnsafe(windowEnd),
        }),
        Story.query(List, { name: "CAT" }, (page) => {
          assert.deepStrictEqual(
            page.entries.map((row) => row.assetId),
            [a1],
          );
          assert.notProperty(page.entries[0], "fileName");
        }),
        Story.query(List, { kind: "document" }, (page) => {
          assert.deepStrictEqual(
            page.entries.map((row) => row.assetId),
            [a2],
          );
        }),
        Story.query(List, { kind: "video" }, (page) => assert.deepStrictEqual(page.entries, [])),
        Story.query(List, {}, (page) => assert.strictEqual(page.entries.length, 2)),
      ),
  );
});
