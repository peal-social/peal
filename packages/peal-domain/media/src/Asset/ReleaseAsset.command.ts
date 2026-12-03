import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { Holder } from "./Holder.ts";

/** A post or an article no longer holds the file. */
export class AssetReleased extends Domain.Event("AssetReleased", { holder: Holder }) {}

/**
 * Let a file go: the post went out, was unscheduled or deleted, or the
 * article is done. Never refused, so it undoes a hold whatever happened
 * since; a holder that does not hold it records nothing.
 */
export class ReleaseAsset extends Domain.Command(
  "ReleaseAsset",
  {
    input: { assetId: MediaAssetId, holder: Holder },
    events: [AssetReleased],
  },
  {
    description:
      "Lets a file go once the post or article that held it is done or no longer going out. Never refused.",
  },
) {}
