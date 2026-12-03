import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { ChangeId, ChangeKind } from "./Change.ts";

/**
 * One change asked of the post once it was live: deleting it from a social
 * account's platform or editing one part's text there, who asked and when,
 * and where it stands: `pending`, `done` (with `alreadyGone` when the
 * platform had none of it to delete) or `failed` with its `code`.
 */
export const ChangeEntry = Schema.Struct({
  changeId: ChangeId,
  targetId: PostTargetId,
  kind: ChangeKind,
  part: Schema.NullOr(Schema.Int),
  requestedBy: Schema.NullOr(UserId),
  requestedAt: Schema.DateTimeUtc,
  status: Schema.Literals(["pending", "done", "failed"]),
  code: Schema.NullOr(Schema.String),
  alreadyGone: Schema.Boolean,
  endedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type ChangeEntry = typeof ChangeEntry.Type;

export const PostChangesState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  changes: Schema.Array(ChangeEntry),
});
export type PostChangesState = typeof PostChangesState.Type;

const ended = (
  s: PostChangesState,
  changeId: ChangeId,
  at: ChangeEntry["requestedAt"],
  f: (entry: ChangeEntry) => Partial<ChangeEntry>,
): PostChangesState => ({
  ...s,
  changes: s.changes.map((entry) =>
    entry.changeId === changeId && entry.status === "pending"
      ? { ...entry, ...f(entry), endedAt: at }
      : entry,
  ),
});

/**
 * Every change asked of a post once it was live, newest first, each with
 * where it stands (the post's own state keeps each target's last change
 * only). Never the text an edit asked for: what the part says now is the
 * post's.
 */
export class PostChanges extends Domain.View(
  "PostChanges",
  {
    from: [Post],
    key: Post,
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
    state: PostChangesState,
    initial: { workspaceId: null, changes: [] },
    evolve: {
      PostCreated: (s, e) => ({ ...s, workspaceId: e.workspaceId }),
      ChangeRequested: (s, e, { at }) =>
        s.changes.some((entry) => entry.changeId === e.changeId)
          ? s
          : {
              ...s,
              changes: [
                {
                  changeId: e.changeId,
                  targetId: e.targetId,
                  kind: e.kind,
                  part: e.part,
                  requestedBy: e.requestedBy,
                  requestedAt: at,
                  status: "pending" as const,
                  code: null,
                  alreadyGone: false,
                  endedAt: null,
                },
                ...s.changes,
              ],
            },
      TargetRemoved: (s, e, { at }) =>
        ended(s, e.changeId, at, () => ({ status: "done", alreadyGone: e.alreadyGone })),
      TargetEdited: (s, e, { at }) => ended(s, e.changeId, at, () => ({ status: "done" })),
      TargetPinned: (s, e, { at }) => ended(s, e.changeId, at, () => ({ status: "done" })),
      TargetUnpinned: (s, e, { at }) => ended(s, e.changeId, at, () => ({ status: "done" })),
      TargetCommentsUpdated: (s, e, { at }) => ended(s, e.changeId, at, () => ({ status: "done" })),
      TargetMetadataUpdated: (s, e, { at }) => ended(s, e.changeId, at, () => ({ status: "done" })),
      ChangeFailed: (s, e, { at }) =>
        ended(s, e.changeId, at, () => ({ status: "failed", code: e.code })),
      PostDeleted: () => ({ workspaceId: null, changes: [] }),
    },
  },
  {
    description:
      "The changes asked of a post once it was live (deleting it from a social account's platform, or editing a part's text there), newest first: who asked and when, and whether each is pending, done or failed, with its code. Needs post:read.",
  },
) {}

/** A member of the post's workspace with post:read; a post deleted or never written is not found. */
export const PostChangesLive = PostChanges.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null)
        return yield* PostNotFound.make({ postId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
