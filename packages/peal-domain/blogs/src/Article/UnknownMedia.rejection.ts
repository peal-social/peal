import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/** Files the article shows that the workspace's library does not have ready as images. */
export class UnknownMedia extends Domain.Rejection(
  "UnknownMedia",
  { assetIds: Schema.NonEmptyArray(MediaAssetId) },
  {
    httpApiStatus: 422,
    description: "The article shows files the library does not have ready as images.",
  },
) {}
