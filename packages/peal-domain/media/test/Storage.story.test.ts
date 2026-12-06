import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { EraseFolder, FolderErased } from "../src/Storage/EraseFolder.command.ts";
import { ReleaseRoom, RoomReleased } from "../src/Storage/ReleaseRoom.command.ts";
import { Usage } from "../src/Storage/Usage.view.ts";
import { Bucket, FolderNotOwned } from "../src/Systems/Bucket.external.ts";
import {
  a1,
  a2,
  allowing,
  as,
  asset2,
  at,
  create,
  roomTaken,
  storage,
  story,
  ws,
} from "./fixtures.ts";

describe("a workspace's storage", () => {
  it.effect("gives a file's room back once, and never counts below nothing", () =>
    story(
      Story.given(storage, roomTaken(1000)),
      Story.when(ReleaseRoom.make({ workspaceId: ws, assetId: a1, bytes: 1000 }), {
        commandId: "release:a1",
      }),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 1000, usedAfter: 0 })),
      // The same release redelivered gives back nothing more.
      Story.when(ReleaseRoom.make({ workspaceId: ws, assetId: a1, bytes: 1000 }), {
        commandId: "release:a1",
      }),
      Story.then(storage),
      Story.when(ReleaseRoom.make({ workspaceId: ws, assetId: a1, bytes: 500 })),
      Story.then(storage, RoomReleased.make({ assetId: a1, bytes: 500, usedAfter: 0 })),
      Story.when(ReleaseRoom.make({ workspaceId: ws, assetId: a1, bytes: 0 })),
      Story.then(storage),
      Story.view(Usage, storage, { bytes: 0 }),
    ),
  );
});

describe("erasing a workspace", () => {
  it.effect("empties its folder in the bucket, once, and counts nothing after", () =>
    story(
      Story.given(storage, roomTaken(1000)),
      Story.when(EraseFolder.make({ workspaceId: ws })),
      Story.then(storage, FolderErased.make()),
      Story.call(Bucket.empty, { workspaceId: ws }),
      Story.succeed(Bucket.empty, undefined),
      Story.view(Usage, storage, { bytes: 0 }),
      Story.when(EraseFolder.make({ workspaceId: ws })),
      Story.then(storage),
    ),
  );

  it.effect("a folder this database does not own keeps its files", () =>
    story(
      Story.when(EraseFolder.make({ workspaceId: ws })),
      Story.then(storage, FolderErased.make()),
      Story.call(Bucket.empty, { workspaceId: ws }),
      Story.fail(Bucket.empty, FolderNotOwned.make({ reason: "foreign" })),
    ),
  );

  it.effect("refuses new uploads after the workspace is erased, leaving usage at zero", () =>
    story(
      Story.clock(at),
      as(),
      allowing(null),
      Story.given(storage, roomTaken(1000)),
      Story.when(EraseFolder.make({ workspaceId: ws })),
      Story.then(storage, FolderErased.make()),
      Story.call(Bucket.empty, { workspaceId: ws }),
      Story.succeed(Bucket.empty, undefined),
      Story.when(create({ assetId: a2, byteSize: 500 })),
      Story.rejected(MissingPermission.make({ permission: "media:upload" })),
      Story.then(asset2),
      Story.then(storage),
      Story.when(ReleaseRoom.make({ workspaceId: ws, assetId: a1, bytes: 1000 })),
      Story.then(storage),
      Story.view(Usage, storage, { bytes: 0 }),
    ),
  );
});
