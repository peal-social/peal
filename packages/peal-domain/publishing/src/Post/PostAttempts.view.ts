import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { Post } from "./Post.aggregate.ts";
import { PostNotFound } from "./PostNotFound.rejection.ts";
import { Outcome } from "./Target.ts";

/**
 * One call Peal made to a platform for the post: on which target and
 * social account, in which round (a retry starts the next), for which part
 * and which try, when it started, and how it ended (`outcome`, null while
 * it is under way).
 */
export const Attempt = Schema.Struct({
  targetId: PostTargetId,
  socialAccountId: Schema.NullOr(SocialAccountId),
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
  startedAt: Schema.DateTimeUtc,
  endedAt: Schema.NullOr(Schema.DateTimeUtc),
  outcome: Schema.NullOr(Outcome),
});
export type Attempt = typeof Attempt.Type;

export const PostAttemptsState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  // Each target's social account, as the post last named them.
  accounts: Schema.Array(
    Schema.Struct({ targetId: PostTargetId, socialAccountId: SocialAccountId }),
  ),
  attempts: Schema.Array(Attempt),
});
export type PostAttemptsState = typeof PostAttemptsState.Type;

const accountsOf = (
  targets: ReadonlyArray<{
    readonly targetId: PostTargetId;
    readonly socialAccountId: SocialAccountId;
  }>,
) => targets.map(({ targetId, socialAccountId }) => ({ targetId, socialAccountId }));

const same = (
  attempt: Attempt,
  e: {
    readonly targetId: string;
    readonly round: number;
    readonly part: number;
    readonly attempt: number;
  },
) =>
  attempt.targetId === e.targetId &&
  attempt.round === e.round &&
  attempt.part === e.part &&
  attempt.attempt === e.attempt;

/**
 * Every call Peal made to a platform for a post, oldest first, every round
 * kept (the post's own state keeps a target's last round only): what a
 * member reads to see what was tried, and how each try ended.
 */
export class PostAttempts extends Domain.View(
  "PostAttempts",
  {
    from: [Post],
    key: Post,
    middleware: [Session],
    rejects: [MissingPermission, PostNotFound],
    state: PostAttemptsState,
    initial: { workspaceId: null, accounts: [], attempts: [] },
    evolve: {
      PostCreated: (s, e) => ({
        ...s,
        workspaceId: e.workspaceId,
        accounts: accountsOf(e.targets),
      }),
      PostEdited: (s, e) => ({ ...s, accounts: accountsOf(e.targets) }),
      CallStarted: (s, e, { at }) =>
        s.attempts.some((attempt) => same(attempt, e))
          ? s
          : {
              ...s,
              attempts: [
                ...s.attempts,
                {
                  targetId: e.targetId,
                  socialAccountId:
                    s.accounts.find((each) => each.targetId === e.targetId)?.socialAccountId ??
                    null,
                  round: e.round,
                  part: e.part,
                  attempt: e.attempt,
                  startedAt: at,
                  endedAt: null,
                  outcome: null,
                },
              ],
            },
      CallEnded: (s, e, { at }) => ({
        ...s,
        attempts: s.attempts.map((attempt) =>
          same(attempt, e) && attempt.outcome === null
            ? { ...attempt, endedAt: at, outcome: e.outcome }
            : attempt,
        ),
      }),
      PostDeleted: () => ({ workspaceId: null, accounts: [], attempts: [] }),
    },
  },
  {
    description:
      "Every call Peal made to a platform for a post, oldest first, every round kept: its target and social account, its part and try, when it started and ended, and how (null while under way). Needs post:read.",
  },
) {}

/** A member of the post's workspace with post:read; a post deleted or never written is not found. */
export const PostAttemptsLive = PostAttempts.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state.workspaceId === null)
        return yield* PostNotFound.make({ postId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
