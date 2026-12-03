import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { PostNotReviewable } from "./MakeLink.command.ts";
import { Reviewer } from "./Reviewer.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * Words of a post's text a comment is about: the words themselves, kept as
 * a quote so the comment still means something once the text changes, and
 * where they started when it was written.
 */
export const Selection = Schema.Struct({
  quote: Schema.String,
  start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** What a thread is about, when not the whole post: the post on one social account, and maybe some of its words. */
export const Anchor = Schema.Struct({
  socialAccountId: SocialAccountId,
  selection: Schema.NullOr(Selection),
});
export type Anchor = typeof Anchor.Type;

/** Someone started a thread on a post, about the whole post or what `anchor` says. Its text is plain text. */
export class ThreadStarted extends Domain.Event("ThreadStarted", {
  workspaceId: WorkspaceId,
  postId: PostId,
  anchor: Schema.NullOr(Anchor),
  author: Reviewer,
  text: Schema.String,
}) {}

/** Someone answered in a thread. Its text is plain text. */
export class CommentAdded extends Domain.Event("CommentAdded", {
  author: Reviewer,
  text: Schema.String,
}) {}

/**
 * What is wrong with a comment: its `text` is empty or too long, the
 * visitor's `name` is, the `quote` is, or the `anchor` names a social account the
 * post does not go to, or is given for an answer.
 */
export class CommentRejected extends Domain.Rejection(
  "CommentRejected",
  { problem: Schema.Literals(["text", "name", "quote", "anchor"]) },
  {
    httpApiStatus: 422,
    description: "The comment cannot be kept: its text, the name, the quote or what it is about.",
  },
) {}

/** The thread is another post's. */
export class ThreadNotFound extends Domain.Rejection(
  "ThreadNotFound",
  { threadId: ThreadId },
  { httpApiStatus: 404, description: "No thread of this post has this id." },
) {}

/**
 * Comment on a post: start a thread under `threadId`, or answer in the one
 * it names. A thread's first comment may be about the post on one social account,
 * and some of its words.
 */
export class AddComment extends Domain.Command(
  "AddComment",
  {
    middleware: [Session, Audited],
    input: {
      threadId: ThreadId,
      postId: PostId,
      anchor: Schema.NullOr(Anchor),
      text: Schema.String,
    },
    events: [ThreadStarted, CommentAdded],
    rejects: [MissingPermission, PostNotFound, PostNotReviewable, CommentRejected, ThreadNotFound],
    reply: { comments: Schema.Int },
  },
  {
    description:
      "Comments on a post that may still be reviewed: starts a thread under its id, or answers in it. A first comment may be about the post on one social account, and some of its words. Kept as plain text. Needs post:create or post:approve; staff acting as a member never comment.",
  },
) {}
