import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { Schedule } from "../Schedule/Schedule.ts";
import { RequestId } from "./Request.id.ts";

/** One step of a post's approvals: asked for, approved, sent back with what to change, or withdrawn. */
export const ApprovalStep = Schema.Union([
  Schema.TaggedStruct("Requested", {
    requestId: RequestId,
    by: UserId,
    asker: Schema.Literals(["person", "application"]),
    schedule: Schedule,
    at: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Approved", {
    requestId: RequestId,
    by: UserId,
    late: Schema.Boolean,
    at: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Rejected", {
    requestId: RequestId,
    by: UserId,
    comment: Schema.NullOr(Schema.String),
    at: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Withdrawn", { requestId: RequestId, at: Schema.DateTimeUtc }),
]);
export type ApprovalStep = typeof ApprovalStep.Type;

const HistoryState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  pending: Schema.NullOr(RequestId),
  steps: Schema.Array(ApprovalStep),
});

/**
 * A post's approvals as its workspace's members read them, oldest first:
 * each request, who asked and for when, and how it ended (approved, sent
 * back with the reviewer's comment, or withdrawn when the post was taken
 * back). A post that never waited has none.
 */
export class ApprovalHistory extends Domain.View(
  "ApprovalHistory",
  {
    from: [Post],
    key: Post,
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
    state: HistoryState,
    initial: { workspaceId: null, pending: null, steps: [] },
    evolve: {
      PostCreated: (s, e) => ({ ...s, workspaceId: e.workspaceId }),
      ApprovalRequested: (s, e, { at }) => ({
        ...s,
        pending: e.requestId,
        steps: [
          ...s.steps,
          // Asked again for another subject or time: the request before it ends.
          ...(s.pending === null ? [] : [{ _tag: "Withdrawn" as const, requestId: s.pending, at }]),
          {
            _tag: "Requested" as const,
            requestId: e.requestId,
            by: e.requestedBy,
            asker: e.asker,
            schedule: e.schedule,
            at,
          },
        ],
      }),
      PostApproved: (s, e, { at }) => ({
        ...s,
        pending: null,
        steps: [
          ...s.steps,
          { _tag: "Approved" as const, requestId: e.requestId, by: e.by, late: e.late, at },
        ],
      }),
      PostRejected: (s, e, { at }) => ({
        ...s,
        pending: null,
        steps: [
          ...s.steps,
          {
            _tag: "Rejected" as const,
            requestId: e.requestId,
            by: e.by,
            comment: e.comment ?? null,
            at,
          },
        ],
      }),
      // Taken back, or moved to a time that needs no approval: the request that waited ends.
      PostUnscheduled: (s, _e, { at }) =>
        s.pending === null
          ? s
          : {
              ...s,
              pending: null,
              steps: [...s.steps, { _tag: "Withdrawn" as const, requestId: s.pending, at }],
            },
      PostScheduled: (s, _e, { at }) =>
        s.pending === null
          ? s
          : {
              ...s,
              pending: null,
              steps: [...s.steps, { _tag: "Withdrawn" as const, requestId: s.pending, at }],
            },
      PostCancelled: (s, _e, { at }) =>
        s.pending === null
          ? s
          : {
              ...s,
              pending: null,
              steps: [...s.steps, { _tag: "Withdrawn" as const, requestId: s.pending, at }],
            },
    },
  },
  {
    description:
      "A post's approvals, oldest first: each request, who asked and for when, and whether it was approved, sent back with the reviewer's comment, or withdrawn. Needs post:read.",
  },
) {}

/** A member of the post's workspace with post:read; a post never written is not found. */
export const ApprovalHistoryLive = ApprovalHistory.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null)
        return yield* PostNotFound.make({ postId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
