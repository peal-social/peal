import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { schedulePosts } from "../Permissions.ts";
import { Queue } from "../Queue/Queue.aggregate.ts";
import { InvalidTransition } from "./InvalidTransition.rejection.ts";
import { place, queueAsked, standingOf } from "./Placement.ts";
import { Post } from "./Post.aggregate.ts";
import { PostChanged } from "./PostChanged.rejection.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { stateDigestOf } from "./PostState.ts";
import { SchedulePost } from "./SchedulePost.command.ts";

/**
 * Give a post its time, as one decision across the post, the workspace's
 * settings (does it wait for an approval?) and the queue's slot (is it
 * free?). The month's room was claimed of billing before the decision
 * (`MonthlyAllowance`); the deadline is armed after it, by `Timing`. Every
 * instance commits, or none does: two posts asking for one slot cannot both
 * get it, and a post never waits for an approval without its time.
 */
export class Scheduling extends Domain.Decision(SchedulePost, {
  reads: { post: Post, settings: Settings, queue: Queue },
  keyOf: (cmd) => ({ post: cmd.postId, settings: cmd.workspaceId, queue: queueAsked(cmd.queueId) }),
  decide: Effect.fn(function* ({ post, settings, queue }, cmd, { now }) {
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.postId });
    if (cmd.expectedRevision !== undefined || cmd.expectedDigest !== undefined) {
      const actor = yield* CurrentActor;
      if (actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
        return yield* MissingPermission.make({ permission: schedulePosts });
      }
      if (
        (cmd.expectedRevision !== undefined && s.revision !== cmd.expectedRevision) ||
        (cmd.expectedDigest !== undefined && stateDigestOf(s) !== cmd.expectedDigest)
      ) {
        return yield* PostChanged.make();
      }
    }
    if (
      s.status._tag !== "Draft" &&
      s.status._tag !== "Scheduled" &&
      s.status._tag !== "PendingApproval"
    ) {
      return yield* InvalidTransition.make({ status: s.status._tag, action: "schedule" });
    }
    const asked = queue[0];
    const placed = yield* place({
      postId: cmd.postId,
      workspaceId: cmd.workspaceId,
      content: s.content,
      targets: s.targets,
      when: cmd.when,
      queueId: cmd.queueId,
      approvals: settings.state.approvals,
      queue: asked?.state,
      revision: s.revision,
      requests: s.requests,
      approvedSubject: s.approvedSubject,
      status: s.status,
      now,
    });

    return [
      post.record(placed.postEvent),
      ...(asked !== undefined && placed.slotEvent !== undefined
        ? [asked.record(placed.slotEvent)]
        : []),
    ];
  }),
  reply: ({ post }) => standingOf(post),
  transitions: {
    /** A post that gets its time, or waits for one, takes a revision no earlier deadline was armed for. */
    ARevisionNeverRepeats: ({ before, after }) =>
      before.post._tag !== "Created" ||
      after.post._tag !== "Created" ||
      after.post.revision >= before.post.revision,
  },
}) {}
