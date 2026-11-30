import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The article that holds a file, in the media model's words (`Holder`). */
const Holder = Schema.Struct({ type: Schema.Literal("article"), id: Schema.String });

/**
 * The media model, as articles need it: an article on its way holds the
 * files it shows, so the library never deletes one under it. The server
 * implements it with media's internal Api (`HoldAsset`, `ReleaseAsset`).
 *
 * - `hold` is what the `Clearance` middleware asks for each file before a
 *   command that sends the article decides. `Missing` for a file not of the
 *   workspace, deleted, not ready or audio; holding twice is one hold.
 * - `release` lets a file go. Never refused: releasing what is not held
 *   does nothing, so the `Release` policy may run twice.
 */
export class Media extends Domain.ExternalSystem(
  "Media",
  {
    hold: {
      args: { assetId: MediaAssetId, workspaceId: WorkspaceId, holder: Holder },
      success: Schema.Union([
        Schema.TaggedStruct("Held", { image: Schema.Boolean }),
        Schema.TaggedStruct("Missing", {}),
      ]),
    },
    release: { args: { assetId: MediaAssetId, holder: Holder } },
  },
  { description: "The media library's holds: a file an article is on its way with is never deleted under it." },
) {}

/** The holder an article is to the media model. */
export const holderOf = (articleId: string) => ({ type: "article" as const, id: articleId });
