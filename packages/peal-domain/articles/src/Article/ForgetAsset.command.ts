import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { ArticleId } from "./Article.id.ts";

/**
 * The library deleted a file the article showed: it is no longer its cover,
 * and each image of it in the body is an empty paragraph.
 */
export class AssetForgotten extends Domain.Event("AssetForgotten", { assetId: MediaAssetId }) {}

/**
 * The library deleted a file. A draft, an article that failed and one left
 * to check lose it, as each may still be sent; a scheduled or publishing
 * one held it, so the library never deleted it; one on its site keeps the
 * content it went out with. Sent by the server when the media model's
 * `Attachments.forget` is called; never refused.
 */
export class ForgetAsset extends Domain.Command(
  "ForgetAsset",
  { input: { articleId: ArticleId, assetId: MediaAssetId }, events: [AssetForgotten] },
  { description: "Takes a file the library deleted off an article that may still be sent." },
) {}
