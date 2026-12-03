import { Story } from "@alchemy.run/domain/Story";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Announcements } from "../src/Announcements.ts";
import { Asset } from "../src/Asset/Asset.aggregate.ts";
import { MemoryAssetIndex } from "../src/Asset/AssetIndex.ts";
import { UploadFinished } from "../src/Asset/CompleteUpload.command.ts";
import { CreateUpload, RoomTaken, UploadCreated } from "../src/Asset/CreateUpload.command.ts";
import type { ContentType } from "../src/Asset/Format.ts";
import { keyOf } from "../src/Asset/Key.ts";
import type { Metadata } from "../src/Asset/Metadata.ts";
import { planOf } from "../src/Asset/Plan.ts";
import { UploadStored } from "../src/Asset/RecordArrival.command.ts";
import { AssetReady } from "../src/Asset/RecordProbe.command.ts";
import { Media, MediaHandlers } from "../src/Media.model.ts";
import { CurrentAllowance } from "../src/Storage/CurrentAllowance.context.ts";
import { Storage } from "../src/Storage/Storage.aggregate.ts";
import { Attachments } from "../src/Systems/Attachments.external.ts";
import { Bucket } from "../src/Systems/Bucket.external.ts";
import { Probe } from "../src/Systems/Probe.external.ts";
import { MemorySigner } from "../src/Systems/Signer.ts";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const otherWs = WorkspaceId.make("ws-2");
export const a1 = MediaAssetId.make("0195f1a2-0000-7000-8000-000000000001");
export const a2 = MediaAssetId.make("0195f1a2-0000-7000-8000-000000000002");
export const asset1 = Asset.ref(a1);
export const asset2 = Asset.ref(a2);
export const storage = Storage.ref(ws);

export const mebibyte = 1024 * 1024;
export const at = "2026-11-20T10:00:00Z";
export const windowEnd = "2026-11-20T17:00:00Z";

/** The bucket, the probe and the drafts are faked: each story answers their calls. */
/** The webhooks' port, told nothing in the stories that do not ask what it heard. */
export const QuietAnnouncements = Layer.succeed(
  Announcements,
  Announcements.of({ announce: () => Effect.void }),
);

export const story = Story.make(Media, {
  layer: MediaHandlers.pipe(
    Layer.provide(Layer.mergeAll(MemorySigner, MemoryAssetIndex, QuietAnnouncements)),
  ),
  stub: [Bucket, Probe, Attachments],
});

/**
 * The story's clock stamps commands only: a query handler's `DateTime.now`
 * reads Effect's Clock, which `it.effect` starts at 1970. Set both.
 */
export const onDay =
  (time: string) =>
  <A, E, R>(run: Effect.Effect<A, E, R>) =>
    TestClock.setTime(Date.parse(time)).pipe(Effect.andThen(run));

export const everything = ["media:read", "media:upload", "media:delete"];

/** A member of a workspace, with every media permission unless told otherwise. */
export const as = (
  workspaceId: WorkspaceId = ws,
  permissions: ReadonlyArray<string> = everything,
) => Story.provide(CurrentActor, member(workspaceId, permissions));

/** What the pool may store, and what its other workspaces count. */
export const allowing = (bytes: number | null, pooled = 0) =>
  Story.provide(CurrentAllowance, { bytes, pooled });

export const keyFor = (assetId: MediaAssetId = a1, contentType: ContentType = "image/png") =>
  keyOf(ws, assetId, contentType);

export const create = (
  over: Partial<{
    assetId: MediaAssetId;
    workspaceId: WorkspaceId;
    contentType: string;
    byteSize: number;
    fileName: string;
    altText: string;
    aiGenerated: boolean;
  }> = {},
) =>
  CreateUpload.make({
    assetId: over.assetId ?? a1,
    workspaceId: over.workspaceId ?? ws,
    contentType: over.contentType ?? "image/png",
    byteSize: over.byteSize ?? 1000,
    ...(over.fileName === undefined ? {} : { fileName: over.fileName }),
    ...(over.altText === undefined ? {} : { altText: over.altText }),
    ...(over.aiGenerated === undefined ? {} : { aiGenerated: over.aiGenerated }),
  });

export const created = (
  over: Partial<{
    assetId: MediaAssetId;
    contentType: ContentType;
    byteSize: number;
    fileName: string | null;
    altText: string | null;
    aiGenerated: boolean;
    windowEndsAt: string;
  }> = {},
) => {
  const contentType = over.contentType ?? "image/png";
  const byteSize = over.byteSize ?? 1000;
  return UploadCreated.make({
    workspaceId: ws,
    contentType,
    byteSize,
    key: keyFor(over.assetId ?? a1, contentType),
    fileName: over.fileName ?? null,
    altText: over.altText ?? null,
    ...(over.aiGenerated === true ? { aiGenerated: true } : {}),
    plan: planOf(byteSize),
    windowEndsAt: DateTime.makeUnsafe(over.windowEndsAt ?? windowEnd),
  });
};

export const roomTaken = (bytes: number, usedAfter = bytes, assetId: MediaAssetId = a1) =>
  RoomTaken.make({ assetId, bytes, usedAfter });

export const image: Metadata = {
  width: 1200,
  height: 800,
  durationMs: null,
  codec: null,
  pages: null,
};

/** A ready PNG of 1,000 bytes, its room taken: the history a hold or a deletion starts from. */
export const readyImage = (assetId: MediaAssetId = a1, contentType: ContentType = "image/png") => {
  const key = keyFor(assetId, contentType);
  return [
    Story.given(
      Asset.ref(assetId),
      created({ assetId, contentType }),
      UploadFinished.make({ key, contentType, byteSize: 1000, parts: null }),
      UploadStored.make({ key, contentType }),
      AssetReady.make({ metadata: image }),
    ),
    Story.given(storage, roomTaken(1000, 1000, assetId)),
  ] as const;
};
