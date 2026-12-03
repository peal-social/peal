import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DetailsState } from "../src/Asset/Details.view.ts";
import { type FileCopy, memoryPersonalData, PersonalData } from "../src/PersonalData.ts";

// The media library's part of a person's copy of their data: the files of
// the workspaces they alone belong to, with their names. Synthetic.

const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");

const file = (id: string, workspaceId: string | null, status: string | null): FileCopy => ({
  assetId: MediaAssetId.make(id),
  file: Schema.decodeUnknownSync(DetailsState)({
    workspaceId,
    status,
    contentType: "image/png",
    kind: "image",
    byteSize: 68,
    fileName: `${id}.png`,
    altText: null,
    aiGenerated: false,
    createdAt: null,
    probe: null,
    probeFinal: false,
    metadata: null,
    rejection: null,
    holders: [],
  }),
});

describe("the media library's part of a person's copy", () => {
  it.effect(
    "the files of their own workspace, with their names; none of a shared one, none gone",
    () =>
      Effect.gen(function* () {
        const port = yield* PersonalData;
        const { files } = yield* port.of({
          userId: UserId.make("user-copy"),
          workspaces: [
            { workspaceId: alone, alone: true },
            { workspaceId: shared, alone: false },
          ],
        });
        assert.deepStrictEqual(
          files.map(({ file: { fileName } }) => fileName),
          ["mine.png"],
        );
      }).pipe(
        Effect.provide(
          memoryPersonalData([
            file("mine", alone, "ready"),
            file("gone", alone, null),
            file("teams", shared, "ready"),
          ]),
        ),
      ),
  );
});
