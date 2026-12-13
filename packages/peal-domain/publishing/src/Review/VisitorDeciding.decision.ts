import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AllowanceClaim } from "../Allowance/Claim.context.ts";
import { ApprovalChanged } from "../Approval/ApprovalChanged.rejection.ts";
import { PostApproved } from "../Approval/ApprovePost.command.ts";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { nothingFreed } from "../Post/Freed.ts";
import { standingOf } from "../Post/Placement.ts";
import { freedBy, Post } from "../Post/Post.aggregate.ts";
import { assetsOf } from "../Post/PostState.ts";
import { isPast } from "../Schedule/Schedule.ts";
import { DecideThroughLink } from "./DecideThroughLink.command.ts";
import { DecidedThroughLink, Link } from "./Link.aggregate.ts";
import { Thread } from "./Thread.aggregate.ts";
import { admitted } from "./Visiting.ts";
import { VisitorWindow, WriteCounted, windowsOf } from "./VisitorWindow.aggregate.ts";
import { WorkspaceOverPlan } from "./WorkspaceOverPlan.rejection.ts";
import { writing } from "./Writing.ts";

/**
 * A visitor's decision on the link's post, as one decision across the
 * link, the post, the thread that says why changes are asked, and the
 * visitor's two windows. The post is released or sent back as a member's
 * decision would: `PostApproved` or `PostRejected`, which name the member
 * who made the link, since the visitor has no social account, and
 * `DecidedThroughLink` on the link, the record of who decided under which
 * name. An approval past the post's time sends it back to draft, still
 * approved, and gives back its slot and its month.
 */
export class VisitorDeciding extends Domain.Decision(DecideThroughLink, {
  reads: { link: Link, post: Post, thread: Thread, windows: VisitorWindow },
  keyOf: (cmd) => ({
    link: cmd.linkId,
    post: cmd.postId,
    thread: cmd.decision._tag === "RequestChanges" ? [cmd.decision.threadId] : [],
    windows: windowsOf(cmd.addressDigest, cmd.linkId, cmd.window),
  }),
  decide: Effect.fn(function* ({ link, post, thread, windows }, cmd, { now }) {
    const visit = yield* admitted(link.state, post.state, windows, cmd, now, "approve");
    const written = visit.post;
    const pending = written.status;
    if (
      pending._tag !== "PendingApproval" ||
      pending.requestId !== cmd.requestId ||
      pending.subjectHash !== cmd.subjectHash
    ) {
      return yield* ApprovalChanged.make();
    }
    const counted = windows.map((window: (typeof windows)[number]) =>
      window.record(WriteCounted.make()),
    );
    const by = visit.link.madeBy;
    const revision = written.revision + 1;
    if (cmd.decision._tag === "Approve") {
      const late = isPast(pending.schedule, now);
      // The month is claimed again, as for a member's approval: a workspace
      // that went over its plan while the post waited has it refused.
      const claim = yield* AllowanceClaim;
      if (!late && (claim._tag === "Refused" || claim.month !== pending.month))
        return yield* WorkspaceOverPlan.make();
      const released = late ? assetsOf(written) : [];
      return [
        post.record(
          PostApproved.make({
            requestId: pending.requestId,
            subjectHash: pending.subjectHash,
            by,
            late,
            revision,
            freed: late ? freedBy(written) : nothingFreed,
            ...(released.length > 0 ? { released } : {}),
          }),
        ),
        link.record(
          DecidedThroughLink.make({
            requestId: pending.requestId,
            decision: "approved",
            name: visit.name,
          }),
        ),
        ...counted,
      ];
    }
    const [asked] = thread;
    if (asked === undefined) return yield* ApprovalChanged.make();
    const why = yield* writing(
      asked.state,
      cmd.decision.threadId,
      cmd.postId,
      written,
      null,
      cmd.decision.text,
      {
        _tag: "Visitor",
        linkId: cmd.linkId,
        name: visit.name,
      },
    );

    const released = assetsOf(written);
    return [
      post.record(
        PostRejected.make({
          requestId: pending.requestId,
          by,
          revision,
          freed: freedBy(written),
          ...(released.length > 0 ? { released } : {}),
        }),
      ),
      link.record(
        DecidedThroughLink.make({
          requestId: pending.requestId,
          decision: "changesRequested",
          name: visit.name,
        }),
      ),
      asked.record(why),
      ...counted,
    ];
  }),
  reply: ({ post }) => ({ status: standingOf(post).status }),
}) {}
