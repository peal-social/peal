import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/** The post shows or names files that are not the workspace's, or not ready. */
export class UnknownMedia extends Domain.Rejection(
  "UnknownMedia",
  { assetIds: Schema.Array(MediaAssetId) },
  {
    httpApiStatus: 422,
    description: "The post shows or names files that are not the workspace's, or not ready yet.",
  },
) {}
