import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { CurrentClearance } from "./Clearance.context.ts";

/**
 * Asks the outside what a decision cannot, before a command that sends an
 * article (`ScheduleArticle`, `RetryArticle`) or changes it on its site
 * (`UpdateArticle`) reaches its decision, and provides the answers as
 * `CurrentClearance`. List it after `Session` and `Audited`.
 *
 * The server implements it:
 *
 * 1. The content the command sends: `UpdateArticle`'s own, otherwise the
 *    article's as the internal `Outgoing` view holds it. Its files are
 *    `assetsShown(content)`.
 * 2. `approvalRequired`: whether the publishing model's admission rule
 *    (`admissionOf`) would hold a post of this actor in this workspace.
 * 3. `overPlan`: billing's limits for the workspace.
 * 4. Each file: the media model's `HoldAsset` with holder
 *    `{ type: "article", id: articleId }`, then whether it is an image.
 *    A file the hold refuses is `missing`.
 * 5. Run the command. If it is refused, send `ReleaseAsset` for each file
 *    whose `HoldAsset` recorded `AssetHeld` just now (a refused command
 *    holds nothing new); the holds the article already had stay.
 *
 * A hold the decision keeps is listed in its event (`held`), and given
 * back by the `Release` policy when the article stops going out.
 */
export class Clearance extends RpcMiddleware.Service<Clearance, { provides: CurrentClearance }>()(
  "Peal/Articles/Clearance",
) {}
