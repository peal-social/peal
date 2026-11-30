import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { FailureReason } from "peal-domain-inbox/Comment/Reply";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MessagesRead,
  type ReadComment,
  type ReadConversation,
  type ReadReview,
  type Sending,
} from "./InboxPlatforms.ts";

/**
 * How the fake platform answers the next calls that send:
 *
 * - `answer`: it takes the call and says so;
 * - `refuse`: it takes nothing and says why (`reason`);
 * - `late`: it takes the call and answers after `after`;
 * - `lose`: it takes the call, then the answer is lost (the adapter
 *   breaks): the call reached the platform, and nobody was told.
 */
export type FakeInboxMode =
  | { readonly _tag: "answer" }
  | { readonly _tag: "refuse"; readonly reason: FailureReason }
  | { readonly _tag: "late"; readonly after: Duration.Input }
  | { readonly _tag: "lose" };

/** What the fake platform holds, and what it was sent. Synthetic content only. */
export interface FakeInboxState {
  /** Comments under each post, by the post's id on the platform. */
  readonly comments: Map<string, Array<ReadComment>>;
  readonly reviews: Array<ReadReview>;
  readonly conversations: Map<string, ReadConversation>;
  /** Every call that sent something, in order: the kind, the key it was sent under, and its text. */
  readonly sent: Array<{ readonly kind: "reply" | "review" | "message" | "private"; readonly key: string; readonly text: string }>;
  /** Every read made, by kind: how many calls reached the platform. */
  readonly reads: Array<"comments" | "reviews" | "messages">;
  mode: FakeInboxMode;
  /** Whether reads are put off (the platform slowing the account). */
  putOff: boolean;
  /** Whether a read of messages finds the sign-in no longer grants them. */
  ungranted: boolean;
}

/** The fake platform, for tests and the local entry: its adapter, and its state to set and look at. */
export class FakeInbox extends Context.Service<
  FakeInbox,
  { readonly adapter: InboxAdapter; readonly state: FakeInboxState; readonly set: (mode: FakeInboxMode) => Effect.Effect<void> }
>()("Peal/Inbox/FakeInbox") {}

export const makeFakeInbox = (): FakeInbox["Service"] => {
  const state: FakeInboxState = {
    comments: new Map(),
    reviews: [],
    conversations: new Map(),
    sent: [],
    reads: [],
    mode: { _tag: "answer" },
    putOff: false,
    ungranted: false,
  };
  const found = (kind: FakeInboxState["sent"][number]["kind"], key: string) =>
    state.sent.find((each) => each.kind === kind && each.key === key);
  const sending = (
    kind: FakeInboxState["sent"][number]["kind"],
    key: string,
    text: string,
    made: () => void,
  ): Effect.Effect<Sending, InboxRefused> =>
    Effect.suspend(() => {
      const mode = state.mode;
      if (mode._tag === "refuse") return Effect.fail(new InboxRefused({ reason: mode.reason }));
      state.sent.push({ kind, key, text });
      made();
      const answer: Sending = { _tag: "Sent", platformReplyId: `fake-${kind}-${state.sent.length}`, permalink: null };
      if (mode._tag === "lose") return Effect.die(new Error("the fake platform lost its answer"));
      if (mode._tag === "late") return Effect.as(Effect.sleep(mode.after), answer);
      return Effect.succeed(answer);
    });
  // A call never seen to end: found under its key, or proven never made.
  const finding = (kind: FakeInboxState["sent"][number]["kind"], key: string): Effect.Effect<Sending, InboxRefused> =>
    Effect.sync(() => found(kind, key)).pipe(
      Effect.flatMap((made) =>
        made === undefined
          ? Effect.fail(new InboxRefused({ reason: "platformUnavailable" }))
          : Effect.succeed<Sending>({ _tag: "Sent", platformReplyId: `fake-${kind}-found`, permalink: null }),
      ),
    );
  const putOff = { _tag: "PutOff" as const, until: null };
  const adapter: InboxAdapter = {
    readComments: ({ platformPostId }) =>
      Effect.sync((): CommentsRead => {
        state.reads.push("comments");
        if (state.putOff) return putOff;
        const comments = state.comments.get(platformPostId);
        return comments === undefined
          ? { _tag: "Missing" }
          : { _tag: "Read", complete: true, comments: [...comments], refreshBy: null };
      }),
    reply: ({ platformCommentId, idempotencyKey, text }) =>
      sending("reply", idempotencyKey, text, () => {
        for (const [, comments] of state.comments) {
          const parent = comments.find((each) => each.platformCommentId === platformCommentId);
          if (parent === undefined) continue;
          comments.push({ ...parent, platformCommentId: `own-${idempotencyKey}`, parentId: platformCommentId, fromSocialAccount: true, text, author: null });
        }
      }),
    findReply: ({ idempotencyKey }) => finding("reply", idempotencyKey),
    readReviews: () =>
      Effect.sync(() => {
        state.reads.push("reviews");
        return state.putOff ? putOff : { _tag: "Read" as const, complete: true, reviews: [...state.reviews] };
      }),
    replyToReview: ({ platformReviewId, idempotencyKey, text }) =>
      sending("review", idempotencyKey, text, () => {
        const index = state.reviews.findIndex((each) => each.platformReviewId === platformReviewId);
        const review = state.reviews[index];
        if (review !== undefined) state.reviews[index] = { ...review, locationReply: text.trim() };
      }),
    findReviewReply: ({ platformReviewId, text }) =>
      Effect.sync(() => {
        const review = state.reviews.find((each) => each.platformReviewId === platformReviewId);
        if (review === undefined) return "Unknown" as const;
        return review.locationReply === text.trim() ? ("Shown" as const) : ("NotShown" as const);
      }),
    readMessages: () =>
      Effect.sync((): MessagesRead => {
        state.reads.push("messages");
        if (state.ungranted) return { _tag: "Ungranted" };
        if (state.putOff) return putOff;
        return { _tag: "Read", listedWhole: true, conversations: [...state.conversations.values()] };
      }),
    sendMessage: ({ platformConversationId, idempotencyKey, text, startedAt }) =>
      sending("message", idempotencyKey, text, () => {
        const conversation = state.conversations.get(platformConversationId);
        if (conversation === undefined) return;
        state.conversations.set(platformConversationId, {
          ...conversation,
          revision: `${conversation.revision ?? ""}+`,
          messages: [
            ...conversation.messages,
            { platformMessageId: `own-${idempotencyKey}`, fromSocialAccount: true, senderId: null, text, sentAt: startedAt, files: 0 },
          ],
        });
      }),
    findMessage: ({ idempotencyKey }) => finding("message", idempotencyKey),
    replyPrivately: ({ idempotencyKey, text }) => sending("private", idempotencyKey, text, () => undefined),
    findPrivateReply: ({ idempotencyKey }) => finding("private", idempotencyKey),
  };
  return {
    adapter,
    state,
    set: (mode) => Effect.sync(() => void (state.mode = mode)),
  };
};

/** A fresh fake platform each time the Layer is built. */
export const FakeInboxLive = Layer.sync(FakeInbox, makeFakeInbox);

/** A short wait, for `late`. */
export const lateBy = (millis: number): FakeInboxMode => ({ _tag: "late", after: Duration.millis(millis) });
