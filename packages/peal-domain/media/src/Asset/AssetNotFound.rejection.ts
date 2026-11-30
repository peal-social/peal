import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/** No file of the caller's workspace has this id: never created, expired, deleted, or another workspace's. */
export class AssetNotFound extends Domain.Rejection(
  "AssetNotFound",
  { assetId: MediaAssetId },
  { httpApiStatus: 404, description: "No file of this workspace has this id." },
) {}
