import type { DateTime } from "effect";
import type { Anchor } from "peal-domain-publishing/Review/AddComment.command";
import type { ThreadState } from "peal-domain-publishing/Review/Thread.aggregate";

// A post's comments as the review shows them: thread by thread, each the
// comment that started it, about the whole post or some words of it on one
// channel, then its answers, and whether it is resolved. Members read
// threads with who wrote each comment; a visitor reads them without a
// member's id (the `Visit` query's threads): both show as `ShownThread`.

export type { Anchor } from "peal-domain-publishing/Review/AddComment.command";

/** Who wrote a comment: a member (by id, where the reader may know it), or a visitor under the name they gave. */
export type ShownAuthor =
  | { readonly _tag: "Member"; readonly userId?: string | undefined }
  | { readonly _tag: "Visitor"; readonly name: string };

/** One comment of a thread. Its text is plain text, shown as text. */
export interface ShownComment {
  readonly author: ShownAuthor;
  readonly text: string;
  readonly at: DateTime.Utc;
}

/** A thread as the review shows it. */
export interface ShownThread {
  readonly id: string;
  readonly anchor: Anchor | null;
  readonly comments: readonly ShownComment[];
  readonly resolved: boolean;
}

/** A thread the model holds, for its workspace's members. */
export type OpenThread = Extract<ThreadState, { readonly _tag: "Open" }>;

/** A member's thread as the review shows it. */
export const shownThreadOf = (id: string, thread: OpenThread): ShownThread => ({
  anchor: thread.anchor,
  comments: thread.comments.map((comment) => ({
    at: comment.at,
    author:
      comment.author._tag === "Member"
        ? { _tag: "Member", userId: comment.author.userId }
        : { _tag: "Visitor", name: comment.author.name },
    text: comment.text,
  })),
  id,
  resolved: thread.resolution !== null,
});

/** Words of a channel's text a new comment is about. */
export interface ChosenWords {
  readonly channelId: string;
  readonly quote: string;
  readonly start: number;
}

/** A comment to send: a new thread (`threadId` null) or an answer in one. */
export interface NewComment {
  readonly threadId: string | null;
  readonly anchor: Anchor | null;
  readonly text: string;
}

/**
 * Whether the words a thread is about are still where they were, in the
 * text the channel receives now: a quote is kept so the comment still
 * means something once the text changes.
 */
export const stillSays = (
  anchor: Anchor,
  textOf: (channelId: string) => string | undefined
): boolean => {
  if (anchor.selection === null) {
    return true;
  }

  const text = textOf(anchor.socialAccountId);
  const { quote, start } = anchor.selection;

  return (
    text !== undefined && text.slice(start, start + quote.length) === quote
  );
};
