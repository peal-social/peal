import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Month, monthOf, scheduleOf, type When } from "../Schedule/Schedule.ts";

/** The claim a post makes on its month: one per post and month, `<postId>@<month>`. */
export const claimIdOf = (postId: PostId, month: Month): string => `${postId}@${month}`;

/**
 * The month a post asked for `when` at `now` claims: that of the time the
 * decision gives it (`scheduleOf`: a time up to a minute ago is now), or
 * none when there is none to give: a time already past (the decision
 * refuses it, `ScheduleInPast`, and billing takes no claim on a month
 * gone), or the queue's next free time when it has none (`next`, as
 * `nextSlotOf` gives it).
 */
export const monthClaimed = (
  when: When,
  now: DateTime.Utc,
  next: DateTime.Utc | undefined,
): Month | undefined => {
  if (when._tag === "NextSlot") return next === undefined ? undefined : monthOf(next);
  const schedule = scheduleOf(when, now);
  return schedule === undefined ? undefined : monthOf(schedule.at);
};

/**
 * Whether a post waiting for approval in `month` still claims it at `now`:
 * not once the month is over, since its time passed and its approval is
 * late, which sends nothing.
 */
export const stillClaims = (month: Month, now: DateTime.Utc): boolean => month >= monthOf(now);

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
        Schema.TaggedStruct("Refused", {
          month: Month,
          reason: Schema.Literals(["monthFull", "overPlan"]),
        }),
      ]),
    },
    release: { args: ClaimArgs },
  },
  {
    description:
      "Billing's monthly allowance of posts: claimed when a post gets its time, given back when it stops going out.",
  },
) {}
