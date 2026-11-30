import * as Domain from "@alchemy.run/domain";
import { Post } from "./Post.aggregate.ts";
import { fold, PostState } from "./PostState.ts";

/**
 * What the platforms' gate reads to send a part: the post's content and
 * each target, by the post's id, so no text travels in a saga's payload or
 * a call. Internal: no middleware, served only in process.
 */
export class Outgoing extends Domain.View(
  "Outgoing",
  {
    from: [Post],
    key: Post,
    state: PostState,
    initial: { _tag: "Absent" },
    evolve: {
      PostCreated: (s, e) => fold.PostCreated(s, e),
      PostEdited: (s, e) => fold.PostEdited(s, e),
      PostScheduled: (s, e) => fold.PostScheduled(s, e),
      ApprovalRequested: (s, e) => fold.ApprovalRequested(s, e),
      PostApproved: (s, e) => fold.PostApproved(s, e),
      PostRejected: (s, e) => fold.PostRejected(s, e),
      PostUnscheduled: (s, e) => fold.PostUnscheduled(s, e),
      PostCancelled: (s, e, { at }) => fold.PostCancelled(s, e, at),
      PostDeleted: (s, e) => fold.PostDeleted(s, e),
      PublishingStarted: (s, e, { at }) => fold.PublishingStarted(s, e, at),
      PostMissed: (s, e, { at }) => fold.PostMissed(s, e, at),
      CallStarted: (s, e, { at }) => fold.CallStarted(s, e, at),
      CallEnded: (s, e, { at }) => fold.CallEnded(s, e, at),
      TargetSettled: (s, e, { at }) => fold.TargetSettled(s, e, at),
      PostFinished: (s, e, { at }) => fold.PostFinished(s, e, at),
      TargetRetried: (s, e, { at }) => fold.TargetRetried(s, e, at),
    },
  },
  { description: "A post's content and targets, for the platforms' gate to send, in process only." },
) {}
