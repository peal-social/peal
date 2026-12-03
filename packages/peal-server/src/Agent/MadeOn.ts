import * as DateTime from "effect/DateTime";
import type { Change } from "peal-domain-agent/Approval/Change";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { grace } from "peal-domain-publishing/Schedule/Schedule";

/**
 * Whether the post reads as the change leaves it, as publishing decides it:
 * a draft, or its time at the change's instant (waiting for it, for an
 * approval, or gone out at it). Publishing gives a time up to `grace`
 * before now the time now, so a time up to `grace` after the instant is
 * the same change.
 */
export const madeOn = (
  change: Change,
  post: Extract<PostState, { readonly _tag: "Created" }>,
): boolean => {
  if (change._tag === "UnschedulePost") return post.status._tag === "Draft";
  const { status } = post;
  if (
    status._tag !== "Scheduled" &&
    status._tag !== "PendingApproval" &&
    status._tag !== "Publishing" &&
    status._tag !== "Finished"
  ) {
    return false;
  }
  const at = status.schedule.at;
  return (
    !DateTime.isLessThan(at, change.at) &&
    !DateTime.isGreaterThan(at, DateTime.addDuration(change.at, grace))
  );
};
