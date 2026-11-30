import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";

/**
 * A file the article shows, as the media model answered the hold the
 * `Clearance` middleware asked for: held, and an image or not; or missing
 * (not of the workspace, deleted, or not ready), and not held.
 */
export const HeldFile = Schema.Struct({
  assetId: MediaAssetId,
  answer: Schema.Literals(["image", "notImage", "missing"]),
});
export type HeldFile = typeof HeldFile.Type;

/**
 * What the outside said before a command that would send an article, or
 * change it on its site, reached its decision:
 *
 * - `approvalRequired`: a post of this actor would wait for an approval in
 *   the workspace (the publishing model's rule). Articles have no approval,
 *   so they are refused there, as the old server refused them.
 * - `overPlan`: the workspace holds more social accounts or members than its plan.
 * - `files`: each file of the content the command sends, held for the
 *   article (`holder: article/<id>`) or missing.
 */
export const ClearanceAnswer = Schema.Struct({
  approvalRequired: Schema.Boolean,
  overPlan: Schema.Boolean,
  files: Schema.Array(HeldFile),
});
export type ClearanceAnswer = typeof ClearanceAnswer.Type;

/** The answer `Clearance` provides; `decide` reads it as it reads the actor. */
export class CurrentClearance extends Domain.RequestContext<CurrentClearance>()(
  "Peal/Articles/CurrentClearance",
  ClearanceAnswer,
) {}
