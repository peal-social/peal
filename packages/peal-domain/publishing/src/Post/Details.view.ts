import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Post } from "./Post.aggregate.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { fold, liveFold, PostState } from "./PostState.ts";

/**
 * A post as its workspace's members read it: what it says, where it stands,
 * each target's status and live parts, and the approval it waits for (the
 * request and the subject a reviewer decides on). It folds the post's
 * events with the post's own functions, so it says what the post decides on.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Post],
    key: Post,
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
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
      ChangeRequested: (s, e) => liveFold.ChangeRequested(s, e),
      ChangeCallStarted: (s, e, { at }) => liveFold.ChangeCallStarted(s, e, at),
      ChangeCallEnded: (s, e) => liveFold.ChangeCallEnded(s, e),
      TargetRemoved: (s, e, { at }) => liveFold.TargetRemoved(s, e, at),
      TargetEdited: (s, e, { at }) => liveFold.TargetEdited(s, e, at),
      TargetPinned: (s, e) => liveFold.TargetPinned(s, e),
      TargetUnpinned: (s, e) => liveFold.TargetUnpinned(s, e),
      TargetCommentsUpdated: (s, e) => liveFold.TargetCommentsUpdated(s, e),
      TargetMetadataUpdated: (s, e, { at }) => liveFold.TargetMetadataUpdated(s, e, at),
      ChangeFailed: (s, e) => liveFold.ChangeFailed(s, e),
      HoldTaken: (s, e) => liveFold.HoldTaken(s, e),
      HoldReleased: (s, e) => liveFold.HoldReleased(s, e),
      TargetDropped: (s, e, { at }) => liveFold.TargetDropped(s, e, at),
    },
  },
  {
    description:
      "A post: what it says, its time, where it stands on each social account, and the approval it waits for (its request id and subject hash, which approving names). Needs post:read.",
  },
) {}

/** A member of the post's workspace with post:read; a post deleted or never written is not found. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Created")
        return yield* PostNotFound.make({ postId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
