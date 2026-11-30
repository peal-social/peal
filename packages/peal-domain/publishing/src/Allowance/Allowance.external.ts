import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import type { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Month } from "../Schedule/Schedule.ts";

/** The claim a post makes on its month: one per post and month, `<postId>@<month>`. */
export const claimIdOf = (postId: PostId, month: Month): string => `${postId}@${month}`;

const ClaimArgs = { claimId: Schema.String, workspaceId: WorkspaceId, month: Month };

/**
 * The billing model, as publishing needs it: the monthly allowance of
 * posts. The server implements it with billing's internal Api.
 *
 * - `claim` takes one unit of the workspace's posts going out in `month`,
 *   under `claimId`. Asking again under the same id spends nothing
 *   (`fresh: false`) and is never refused `monthFull`, since the unit is
 *   held, but is refused `overPlan` when the workspace is over its plan now
 *   (an approval asks again: one in a workspace over its plan is refused
 *   whole). A workspace over its plan (more social accounts or members than it
 *   pays for) is refused `overPlan`; a full month `monthFull`. Billing off
 *   (a self-hosted server without Stripe) grants everything.
 * - `release` gives a claim back. Releasing one already given back, or
 *   never made, does nothing.
 */
export class Allowance extends Domain.ExternalSystem(
  "Allowance",
  {
    claim: {
      args: ClaimArgs,
      success: Schema.Union([
        Schema.TaggedStruct("Granted", { month: Month, fresh: Schema.Boolean }),
        Schema.TaggedStruct("Refused", { month: Month, reason: Schema.Literals(["monthFull", "overPlan"]) }),
      ]),
    },
    release: { args: ClaimArgs },
  },
  { description: "Billing's monthly allowance of posts: claimed when a post gets its time, given back when it stops going out." },
) {}
