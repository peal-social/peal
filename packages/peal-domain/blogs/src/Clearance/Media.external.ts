import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/** The article that holds a file, in the media model's words (`Holder`). */
const Holder = Schema.Struct({ type: Schema.Literal("article"), id: Schema.String });

/**
 * The media model, as articles need it: an article on its way holds the
 * files it shows, so the library never deletes one under it. The holds
 * are made by the server's `Clearance` middleware before a command that
 * sends the article decides (media's `HoldAsset`, named after that
 * command), and reach the decision as `CurrentClearance`; no handler of
 * the model holds a file. What the model asks itself is the release, which
 * the server implements with media's `ReleaseAsset`:
 *
 * - `release` lets a file go. Never refused: releasing what is not held
 *   does nothing, so the `Release` policy may run twice. `occurrence` is
 *   the event that asked (`<stream>:<seq>`), which the server names its
 *   command to media after, so a second run asks once.
 */
export class Media extends Domain.ExternalSystem(
  "Media",
  {
    release: { args: { assetId: MediaAssetId, holder: Holder, occurrence: Schema.String } },
  },
  { description: "The media library's holds, given back once an article is no longer on its way." },
) {}

/** The holder an article is to the media model. */
export const holderOf = (articleId: string) => ({ type: "article" as const, id: articleId });
