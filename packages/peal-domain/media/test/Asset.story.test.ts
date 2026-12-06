import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AltTextTooLong } from "../src/Asset/AltTextTooLong.rejection.ts";
import { AssetNotFound } from "../src/Asset/AssetNotFound.rejection.ts";
import { CloseUpload, UploadWindowClosed } from "../src/Asset/CloseUpload.command.ts";
import { CompleteUpload, UploadFinished } from "../src/Asset/CompleteUpload.command.ts";
import { AssetDeleted, DeleteAsset, InUse } from "../src/Asset/DeleteAsset.command.ts";
import { Delivery } from "../src/Asset/Delivery.query.ts";
import { AssetDescribed, DescribeAsset } from "../src/Asset/DescribeAsset.command.ts";
import { Details } from "../src/Asset/Details.view.ts";
import { Download } from "../src/Asset/Download.query.ts";
import { AssetHeld, HoldAsset, NotPublishable } from "../src/Asset/HoldAsset.command.ts";
import type { Holder } from "../src/Asset/Holder.ts";
import { PartsOpened } from "../src/Asset/RecordParts.command.ts";
import { AssetReleased, ReleaseAsset } from "../src/Asset/ReleaseAsset.command.ts";
import { RoomReleased } from "../src/Storage/ReleaseRoom.command.ts";
import { Attachments } from "../src/Systems/Attachments.external.ts";
import { Bucket, FolderNotOwned } from "../src/Systems/Bucket.external.ts";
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
  readyImage,
  roomTaken,
  storage,
  story,
  ws,
} from "./fixtures.ts";

const key = keyFor();
const post: Holder = { type: "post", id: "post-1" };
const article: Holder = { type: "article", id: "article-1" };
const hold = (holder: Holder, assetId = a1, workspaceId = ws) =>
  HoldAsset.make({ assetId, workspaceId, holder });
const release = (holder: Holder, assetId = a1) => ReleaseAsset.make({ assetId, holder });
const remove = (assetId = a1, workspaceId = ws) => DeleteAsset.make({ assetId, workspaceId });

/** Deleting a counted file: the bucket clears its key, the drafts forget it, the storage gives its room back. */
const deletedSteps = (released = 1000, uploadId: string | null = null) =>
  [
    Story.then(asset1, AssetDeleted.make({ workspaceId: ws, key, uploadId, released })),
    Story.call(Bucket.remove, { key }),
    Story.succeed(Bucket.remove, undefined),
    Story.call(Attachments.forget, { workspaceId: ws, assetId: a1 }),
    Story.succeed(Attachments.forget, undefined),
  ] as const;

describe("holds", () => {
  it.effect("a post on its way holds a ready file: it cannot be deleted until released", () =>
    story(
      ...readyImage(),
      Story.when(hold(post)),
      Story.then(asset1, AssetHeld.make({ holder: post })),
      // Holding again records nothing.
      Story.when(hold(post)),
      Story.then(asset1),
      Story.when(hold(article)),
      Story.then(asset1, AssetHeld.make({ holder: article })),
      Story.view(Details, asset1, { holders: [post, article] }),
      as(),
      Story.when(remove()),
      Story.rejected(InUse.make({ assetId: a1, holders: [post, article] })),
      Story.when(release(post)),
      Story.then(asset1, AssetReleased.make({ holder: post })),
      // Releasing what is not held records nothing.
      Story.when(release(post)),
      Story.then(asset1),
      Story.when(release(article)),
      Story.then(asset1, AssetReleased.make({ holder: article })),
      Story.when(remove()),
      ...deletedSteps(),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
      // A deleted file is never held.
      Story.when(hold(post)),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
      // Releasing it is still no error.
      Story.when(release(post)),
      Story.then(asset1),
    ),
  );

  it.effect("only a ready file of the holder's workspace, and never audio, is held", () =>
    story(
      Story.given(asset2, created({ assetId: a2 })),
      Story.when(hold(post, a2)),
      Story.rejected(NotPublishable.make({ assetId: a2, reason: "notReady", status: "pending" })),
      ...readyImage(a1, "audio/mpeg"),
      Story.when(hold(post)),
      Story.rejected(NotPublishable.make({ assetId: a1, reason: "audio", status: "ready" })),
      Story.when(hold(post, a1, otherWs)),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
    ),
  );
});

describe("deleting", () => {
  it.effect(
    "needs media:delete in the file's workspace; another workspace's file is not found",
    () =>
      story(
        ...readyImage(),
        as(ws, ["media:read", "media:upload"]),
        Story.when(remove()),
        Story.rejected(MissingPermission.make({ permission: "media:delete" })),
        as(otherWs),
        Story.when(remove(a1, otherWs)),
        Story.rejected(AssetNotFound.make({ assetId: a1 })),
        as(),
        Story.when(remove(a2)),
        Story.rejected(AssetNotFound.make({ assetId: a2 })),
        Story.then(asset1),
      ),
  );

  it.effect(
    "a file deleted while pending in parts aborts its upload, and its key is cleared again when the window closes",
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
        Story.when(remove()),
        Story.then(
          asset1,
          AssetDeleted.make({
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
        Story.call(Attachments.forget, { assetId: a1 }),
        Story.succeed(Attachments.forget, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: video, usedAfter: 0 })),
        Story.view(Details, asset1, { status: null }),
        Story.clock("2026-11-20T17:00:00Z"),
        Story.then(asset1, UploadWindowClosed.make({ key: videoKey })),
        Story.call(Bucket.remove, { key: videoKey }),
        Story.succeed(Bucket.remove, undefined),
      );
    },
  );

  it.effect(
    "a file deleted before the bucket opened its upload: the upload opened late is aborted",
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
        Story.when(remove()),
        Story.then(
          asset1,
          AssetDeleted.make({ workspaceId: ws, key: videoKey, uploadId: null, released: video }),
        ),
        Story.call(Bucket.remove, { key: videoKey }),
        Story.succeed(Bucket.remove, undefined),
        Story.call(Attachments.forget, { assetId: a1 }),
        Story.succeed(Attachments.forget, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: video, usedAfter: 0 })),
        Story.succeed(Bucket.open, { uploadId: "upload-late" }),
        Story.then(asset1),
        Story.call(Bucket.abort, { key: videoKey, uploadId: "upload-late" }),
        Story.succeed(Bucket.abort, undefined),
      );
    },
  );

  it.effect(
    "a file deleted while Arrival is joining parts clears the key after Arrival finishes",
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
        Story.when(CompleteUpload.make({ assetId: a1, workspaceId: ws })),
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
        Story.when(remove()),
        Story.then(
          asset1,
          AssetDeleted.make({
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
        Story.call(Attachments.forget, { assetId: a1 }),
        Story.succeed(Attachments.forget, undefined),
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

  it.effect(
    "a folder this database does not own keeps the bytes, and the file is deleted all the same",
    () =>
      story(
        ...readyImage(),
        as(),
        Story.when(remove()),
        Story.then(
          asset1,
          AssetDeleted.make({ workspaceId: ws, key, uploadId: null, released: 1000 }),
        ),
        Story.call(Bucket.remove, { key }),
        Story.fail(Bucket.remove, FolderNotOwned.make({ reason: "restored" })),
        Story.call(Attachments.forget, { assetId: a1 }),
        Story.succeed(Attachments.forget, undefined),
        Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
      ),
  );
});

describe("describing", () => {
  it.effect("sets, keeps and clears a file's description, at any status", () =>
    story(
      Story.given(asset1, created({ altText: "A cat" })),
      as(),
      Story.when(
        DescribeAsset.make({ assetId: a1, workspaceId: ws, altText: "  A cat on a mat " }),
      ),
      Story.then(asset1, AssetDescribed.make({ altText: "A cat on a mat" })),
      Story.replied({ altText: "A cat on a mat" }),
      Story.when(DescribeAsset.make({ assetId: a1, workspaceId: ws, altText: "A cat on a mat" })),
      Story.then(asset1),
      Story.when(DescribeAsset.make({ assetId: a1, workspaceId: ws, altText: " " })),
      Story.then(asset1, AssetDescribed.make({ altText: null })),
      Story.replied({ altText: null }),
      Story.view(Details, asset1, { altText: null }),
      Story.when(DescribeAsset.make({ assetId: a1, workspaceId: ws, altText: "x".repeat(2001) })),
      Story.rejected(AltTextTooLong.make({ length: 2001, maxLength: 2000 })),
      as(ws, ["media:read"]),
      Story.when(DescribeAsset.make({ assetId: a1, workspaceId: ws, altText: "A dog" })),
      Story.rejected(MissingPermission.make({ permission: "media:upload" })),
      as(otherWs),
      Story.when(DescribeAsset.make({ assetId: a1, workspaceId: otherWs, altText: "A dog" })),
      Story.rejected(AssetNotFound.make({ assetId: a1 })),
    ),
  );
});

describe("delivery to platforms", () => {
  it.effect(
    "hands out a ready file of the workspace with a URL that works for the minutes asked",
    () =>
      onDay(at)(
        story(
          ...readyImage(),
          Story.given(asset2, created({ assetId: a2 })),
          Story.query(Delivery, { workspaceId: ws, assetId: a1, minutes: 30 }, (delivered) => {
            assert.strictEqual(delivered.fileName, `${a1}.png`);
            assert.strictEqual(delivered.key, key);
            assert.deepStrictEqual(delivered.metadata, image);
            assert.strictEqual(delivered.download.method, "GET");
            assert.isTrue(
              DateTime.Equivalence(
                delivered.download.expiresAt,
                DateTime.makeUnsafe("2026-11-20T10:30:00Z"),
              ),
            );
          }),
          Story.query(Delivery, { workspaceId: ws, assetId: a2 }),
          Story.rejected(
            NotPublishable.make({ assetId: a2, reason: "notReady", status: "pending" }),
          ),
          Story.query(Delivery, { workspaceId: otherWs, assetId: a1 }),
          Story.rejected(AssetNotFound.make({ assetId: a1 })),
        ),
      ),
  );

  it.effect("never hands out audio", () =>
    story(
      ...readyImage(a1, "audio/wav"),
      Story.query(Delivery, { workspaceId: ws, assetId: a1 }),
      Story.rejected(NotPublishable.make({ assetId: a1, reason: "audio", status: "ready" })),
    ),
  );
});

describe("a member's read of a file's address", () => {
  it.effect(
    "a member with media:read gets a ready file of their workspace, for a quarter of an hour; another's reads as none",
    () =>
      onDay(at)(
        story(
          ...readyImage(a1, "audio/wav"),
          Story.given(asset2, created({ assetId: a2 })),
          as(ws, ["media:read"]),
          Story.query(Download, { assetId: a1 }, (read) => {
            assert.strictEqual(read.contentType, "audio/wav");
            assert.strictEqual(read.download.method, "GET");
            assert.isTrue(
              DateTime.Equivalence(
                read.download.expiresAt,
                DateTime.makeUnsafe("2026-11-20T10:15:00Z"),
              ),
            );
            assert.notProperty(read, "key");
          }),
          Story.query(Download, { assetId: a2 }),
          Story.rejected(
            NotPublishable.make({ assetId: a2, reason: "notReady", status: "pending" }),
          ),
          as(otherWs, ["media:read"]),
          Story.query(Download, { assetId: a1 }),
          Story.rejected(AssetNotFound.make({ assetId: a1 })),
          as(ws, []),
          Story.query(Download, { assetId: a1 }),
          Story.rejected(MissingPermission.make({ permission: "media:read" })),
        ),
      ),
  );
});

describe("the deadline of a stored file", () => {
  it.effect("records nothing", () =>
    story(...readyImage(), Story.when(CloseUpload.make({ assetId: a1 })), Story.then(asset1)),
  );
});
