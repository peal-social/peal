import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MediaAssetId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { MediaAsset } from "../src/publishing/MediaAsset.aggregate.ts";
import {
  DeleteMediaAsset,
  MediaDeleted,
  MediaNotFound,
  MediaUploadReserved,
  ReserveMediaUpload,
} from "../src/publishing/MediaAsset.command.ts";
import { LibraryFile } from "../src/publishing/MediaLibrary.middleware.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { Publishing, PublishingHandlers } from "../src/publishing/Publishing.model.ts";
import { humanMember } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

const story = Story.make(Publishing, { layer: PublishingHandlers, stub: [PublishDispatcher] });

const mediaId = MediaAssetId.make("med_rest");
const workspaceId = WorkspaceId.make("ws_media");
const otherId = WorkspaceId.make("ws_other");
const ownerId = UserId.make("usr_owner");
const mediaRef = MediaAsset.ref(mediaId);

const asOwnerOf = (id: WorkspaceId) =>
  Story.provide(CurrentActor, humanMember(id, ownerId, "owner"));

const inLibrary = (listed: boolean) => Story.provide(LibraryFile, { listed });

const deleteFrom = (id: WorkspaceId) =>
  Story.when(new DeleteMediaAsset({ mediaId, workspaceId: id }));

const reservedByOther = {
  byteSize: 9,
  contentType: "image/png" as const,
  fileName: "a.png",
  mediaId,
  storageKey: `workspaces/${otherId}/media/${mediaId}/a.png`,
  workspaceId: otherId,
};

describe("deleting a file that a command registered", () => {
  it.effect("needs nothing from the library", () =>
    story(
      asOwnerOf(otherId),
      inLibrary(false),
      Story.when(new ReserveMediaUpload(reservedByOther)),
      Story.then(mediaRef, new MediaUploadReserved(reservedByOther)),
      Story.replied({ mediaId }),
      deleteFrom(otherId),
      Story.then(mediaRef, new MediaDeleted({ mediaId, workspaceId: otherId })),
    ),
  );
});

describe("deleting a file that no command registered", () => {
  it.effect("needs it in the library of the workspace, and the right to change its media", () =>
    story(
      asOwnerOf(workspaceId),
      inLibrary(false),
      deleteFrom(workspaceId),
      Story.rejected(new MediaNotFound()),
      inLibrary(true),
      asOwnerOf(otherId),
      deleteFrom(workspaceId),
      Story.rejected(new Forbidden({ reason: "Actor does not belong to this workspace." })),
      Story.provide(CurrentActor, humanMember(workspaceId, ownerId, "approver")),
      deleteFrom(workspaceId),
      Story.rejected(new Forbidden({ reason: 'Role "approver" lacks "media:write".' })),
      asOwnerOf(workspaceId),
      deleteFrom(workspaceId),
      Story.then(mediaRef, new MediaDeleted({ mediaId, workspaceId })),
      // Sent again, it finds the file deleted, whatever the library says by then.
      inLibrary(false),
      deleteFrom(workspaceId),
      Story.then(mediaRef),
    ),
  );

  it.effect("works when another workspace registered a file of its own under the same id", () =>
    story(
      asOwnerOf(otherId),
      Story.when(new ReserveMediaUpload(reservedByOther)),
      Story.then(mediaRef, new MediaUploadReserved(reservedByOther)),
      Story.replied({ mediaId }),
      asOwnerOf(workspaceId),
      inLibrary(false),
      deleteFrom(workspaceId),
      Story.rejected(new MediaNotFound()),
      inLibrary(true),
      deleteFrom(workspaceId),
      Story.then(mediaRef, new MediaDeleted({ mediaId, workspaceId })),
      asOwnerOf(otherId),
      deleteFrom(otherId),
      Story.then(mediaRef, new MediaDeleted({ mediaId, workspaceId: otherId })),
    ),
  );
});
