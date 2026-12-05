import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { DmRichPayload } from "peal-domain-inbox/Automation/Actions";
import { Author } from "peal-domain-inbox/Comment/CommentStore";
import { FailureReason } from "peal-domain-inbox/Comment/Reply";
import { Participant } from "peal-domain-inbox/Conversation/ConversationStore";
import { InboundAttachment } from "peal-domain-inbox/Conversation/RichPayload";
import { MentionKind } from "peal-domain-inbox/Mention/MentionStore";
import { type FakeStateStore, fakeStateOnPostgres, memoryFakeState } from "../SharedFakeState.ts";
import {
  type CommentsRead,
  type InboxAdapter,
  InboxRefused,
  type MessagesRead,
  type Sending,
} from "./InboxPlatforms.ts";

/**
 * How the fake platform answers the next calls that send:
 *
 * - `answer`: it takes the call and says so;
 * - `refuse`: it takes nothing and says why (`reason`);
 * - `late`: it takes the call and answers after `millis`;
 * - `lose`: it takes the call, then the answer is lost (the adapter
 *   breaks): the call reached the platform, and nobody was told.
 */
export const FakeInboxMode = Schema.Union([
  Schema.TaggedStruct("answer", {}),
  Schema.TaggedStruct("refuse", { reason: FailureReason }),
  Schema.TaggedStruct("late", { millis: Schema.Int }),
  Schema.TaggedStruct("lose", {}),
]);
export type FakeInboxMode = typeof FakeInboxMode.Type;

/** A comment the fake platform shows under a post (`ReadComment`). */
export const FakeComment = Schema.Struct({
  platformCommentId: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Author),
  fromSocialAccount: Schema.Boolean,
  text: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  writtenAt: Schema.DateTimeUtc,
});
export type FakeComment = typeof FakeComment.Type;

/** A review of a location the fake platform shows (`ReadReview`). */
export const FakeReview = Schema.Struct({
  platformReviewId: Schema.String,
  reviewer: Schema.NullOr(Schema.String),
  stars: Schema.NullOr(Schema.Number),
  recommendationType: Schema.Literals(["positive", "negative"]).pipe(
    Schema.NullOr,
    Schema.optionalKey,
  ),
  text: Schema.String,
  photos: Schema.Int,
  updatedAt: Schema.DateTimeUtc,
  locationReply: Schema.NullOr(Schema.String),
});
export type FakeReview = typeof FakeReview.Type;

/** A public mention/tag the fake platform shows (`ReadMention`). */
export const FakeMention = Schema.Struct({
  platformMentionId: Schema.String,
  kind: MentionKind,
  mediaId: Schema.NullOr(Schema.String),
  commentId: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Author),
  text: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  mentionedAt: Schema.DateTimeUtc,
});
export type FakeMention = typeof FakeMention.Type;

/** A Messenger custom label the fake platform holds (`ReadLabel`). */
export const FakeLabel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});
export type FakeLabel = typeof FakeLabel.Type;

/** A conversation the fake platform shows (`ReadConversation`). */
export const FakeConversation = Schema.Struct({
  platformConversationId: Schema.String,
  participants: Schema.Array(Participant),
  request: Schema.Boolean,
  revision: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  messages: Schema.Array(
    Schema.Struct({
      platformMessageId: Schema.String,
      fromSocialAccount: Schema.Boolean,
      senderId: Schema.NullOr(Schema.String),
      text: Schema.String,
      sentAt: Schema.DateTimeUtc,
      files: Schema.Int,
      attachments: InboundAttachment.pipe(Schema.Array, Schema.optionalKey),
    }),
  ),
  deleted: Schema.Array(Schema.String),
});
export type FakeConversation = typeof FakeConversation.Type;

const SentKind = Schema.Literals([
  "reply",
  "review",
  "mention",
  "message",
  "private",
  "moderate",
  "withdraw",
  "typing",
  "react",
  "edit",
  "delete",
  "threadControl",
]);
type SentKind = typeof SentKind.Type;

/** What the fake platform holds, and what it was sent. Synthetic content only. */
export const FakeInboxState = Schema.Struct({
  /** Comments under each post, by the post's id on the platform. */
  comments: Schema.Record(Schema.String, Schema.Array(FakeComment)),
  reviews: Schema.Array(FakeReview),
  mentions: FakeMention.pipe(Schema.Array, Schema.optionalKey),
  labels: FakeLabel.pipe(Schema.Array, Schema.optionalKey),
  conversationLabels: Schema.Record(Schema.String, Schema.Array(Schema.String)).pipe(
    Schema.optionalKey,
  ),
  /** Conversations, by their id on the platform. */
  conversations: Schema.Record(Schema.String, FakeConversation),
  /**
   * Every call that sent something, in order: the kind, the key it was sent
   * under, and its text (a moderation: the comment's id and the action; a
   * withdrawal: the review's id).
   */
  sent: Schema.Array(
    Schema.Struct({
      kind: SentKind,
      key: Schema.String,
      text: Schema.String,
      dmPayload: Schema.optionalKey(DmRichPayload),
    }),
  ),
  /** Every read made, by kind: how many calls reached the platform. */
  reads: Schema.Array(Schema.Literals(["comments", "reviews", "mentions", "messages"])),
  /** Live Instagram follow status by `platformUserId` for follower-gate tests. */
  followers: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  mode: FakeInboxMode,
  /** Whether reads are put off (the platform slowing the account). */
  putOff: Schema.Boolean,
  /** Whether a read of messages finds the sign-in no longer grants them. */
  ungranted: Schema.Boolean,
});
export type FakeInboxState = typeof FakeInboxState.Type;

/** The fake inbox as it starts: nothing shown, nothing sent. */
export const emptyFakeInbox: FakeInboxState = {
  comments: {},
  reviews: [],
  mentions: [],
  labels: [],
  conversationLabels: {},
  conversations: {},
  sent: [],
  reads: [],
  followers: {},
  mode: { _tag: "answer" },
  putOff: false,
  ungranted: false,
};

/**
 * The fake platform, for tests and the local entry: its adapter, its state
 * to look at, and the changes a test makes to what it shows (`change`).
 */
export class FakeInbox extends Context.Service<
  FakeInbox,
  {
    readonly adapter: InboxAdapter &
      Required<
        Pick<
          InboxAdapter,
          | "comments"
          | "reviews"
          | "mentions"
          | "labels"
          | "messages"
          | "privateReplies"
          | "moderate"
          | "likeComment"
          | "likePost"
        >
      >;
    /** What it holds and was sent, now. */
    readonly state: Effect.Effect<FakeInboxState>;
    /** Changes what it holds, as one step: a comment, a review or a conversation planted. */
    readonly change: (change: (state: FakeInboxState) => FakeInboxState) => Effect.Effect<void>;
    readonly set: (mode: FakeInboxMode) => Effect.Effect<void>;
  }
>()("Peal/Inbox/FakeInbox") {}

/** Where the fake inbox keeps its state: this process's memory, or a row every process shares. */
export type FakeInboxStore = FakeStateStore<FakeInboxState>;

/** Comments planted under a post, after those it shows already. */
export const plantComments =
  (platformPostId: string, comments: ReadonlyArray<FakeComment>) =>
  (state: FakeInboxState): FakeInboxState => ({
    ...state,
    comments: {
      ...state.comments,
      [platformPostId]: [...(state.comments[platformPostId] ?? []), ...comments],
    },
  });

/** A conversation planted, in place of one with the same id. */
export const plantConversation =
  (conversation: FakeConversation) =>
  (state: FakeInboxState): FakeInboxState => ({
    ...state,
    conversations: { ...state.conversations, [conversation.platformConversationId]: conversation },
  });

/** A review planted, after those it shows already. */
export const plantReview =
  (review: FakeReview) =>
  (state: FakeInboxState): FakeInboxState => ({ ...state, reviews: [...state.reviews, review] });

/** A mention planted, after those it shows already. */
export const plantMention =
  (mention: FakeMention) =>
  (state: FakeInboxState): FakeInboxState => ({
    ...state,
    mentions: [...(state.mentions ?? []), mention],
  });

/** Plants live follower statuses by `platformUserId` for follower-gate tests. */
export const plantFollowers =
  (followers: Readonly<Record<string, boolean>>) =>
  (state: FakeInboxState): FakeInboxState => ({
    ...state,
    followers: { ...state.followers, ...followers },
  });

const reading = (kind: FakeInboxState["reads"][number]) => (state: FakeInboxState) => ({
  ...state,
  reads: [...state.reads, kind],
});

/** The fake inbox over a store of its state: the same answers in memory or shared. */
export const makeFakeInbox = (store: FakeInboxStore): FakeInbox["Service"] => {
  const putOff = { _tag: "PutOff" as const, until: null };
  // One step: the mode read, and the call taken (or not) with what it changes.
  const sending = (
    kind: SentKind,
    key: string,
    text: string,
    made: (state: FakeInboxState, platformReplyId: string) => FakeInboxState,
    dmPayload?: DmRichPayload,
  ): Effect.Effect<Sending, InboxRefused> =>
    store
      .update(
        (
          state,
        ): readonly [
          { readonly mode: FakeInboxMode; readonly platformReplyId: string },
          FakeInboxState,
        ] => {
          if (state.mode._tag === "refuse")
            return [{ mode: state.mode, platformReplyId: "" }, state];
          const platformReplyId = `fake-${kind}-${state.sent.length + 1}`;
          const sent = {
            ...state,
            sent: [
              ...state.sent,
              { kind, key, text, ...(dmPayload === undefined ? {} : { dmPayload }) },
            ],
          };
          return [{ mode: state.mode, platformReplyId }, made(sent, platformReplyId)];
        },
      )
      .pipe(
        Effect.flatMap(({ mode, platformReplyId }) => {
          if (mode._tag === "refuse")
            return Effect.fail(InboxRefused.make({ reason: mode.reason }));
          const answer: Sending = { _tag: "Sent", platformReplyId, permalink: null };
          if (mode._tag === "lose")
            return Effect.die(new Error("the fake platform lost its answer"));
          if (mode._tag === "late")
            return Effect.as(Effect.sleep(`${mode.millis} millis` as Duration.Input), answer);
          return Effect.succeed(answer);
        }),
      );
  const read = <A>(pick: (state: FakeInboxState) => A) =>
    store.update((state) => [pick(state), state] as const);
  // A call never seen to end: found under its key, with the id its send gave, or proven never made.
  const finding = (kind: SentKind, key: string): Effect.Effect<Sending, InboxRefused> =>
    read((state) => state.sent.findIndex((each) => each.kind === kind && each.key === key)).pipe(
      Effect.flatMap((index) =>
        index === -1
          ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
          : Effect.succeed<Sending>({
              _tag: "Sent",
              platformReplyId: `fake-${kind}-${index + 1}`,
              permalink: null,
            }),
      ),
    );
  const adapter = {
    comments: {
      read: ({ platformPostId }) =>
        store.update((before): readonly [CommentsRead, FakeInboxState] => {
          const state = reading("comments")(before);
          if (state.putOff) return [putOff, state];
          const comments = state.comments[platformPostId];
          return [
            comments === undefined
              ? { _tag: "Missing" }
              : { _tag: "Read", complete: true, comments: [...comments], refreshBy: null },
            state,
          ];
        }),
      reply: ({ platformCommentId, idempotencyKey, text }) =>
        sending("reply", idempotencyKey, text, (state, platformReplyId) => ({
          ...state,
          comments: Object.fromEntries(
            Object.entries(state.comments).map(([post, comments]) => {
              const parent = comments.find((each) => each.platformCommentId === platformCommentId);
              return [
                post,
                parent === undefined
                  ? comments
                  : [
                      ...comments,
                      {
                        ...parent,
                        platformCommentId: platformReplyId,
                        parentId: platformCommentId,
                        fromSocialAccount: true,
                        text,
                        author: null,
                      },
                    ],
              ];
            }),
          ),
        })),
      findReply: ({ idempotencyKey }) => finding("reply", idempotencyKey),
      comment: ({ platformPostId, idempotencyKey, text, startedAt }) =>
        sending("reply", idempotencyKey, text, (state, platformReplyId) => ({
          ...state,
          comments: {
            ...state.comments,
            [platformPostId]: [
              ...(state.comments[platformPostId] ?? []),
              {
                platformCommentId: platformReplyId,
                parentId: null,
                author: null,
                fromSocialAccount: true,
                text,
                permalink: null,
                writtenAt: startedAt,
              },
            ],
          },
        })),
      findComment: ({ idempotencyKey }) => finding("reply", idempotencyKey),
    },
    reviews: {
      read: () =>
        store.update((before) => {
          const state = reading("reviews")(before);
          return [
            state.putOff
              ? putOff
              : { _tag: "Read" as const, complete: true, reviews: [...state.reviews] },
            state,
          ] as const;
        }),
      reply: ({ platformReviewId, idempotencyKey, text }) =>
        sending("review", idempotencyKey, text, (state) => ({
          ...state,
          reviews: state.reviews.map((review) =>
            review.platformReviewId === platformReviewId
              ? { ...review, locationReply: text.trim() }
              : review,
          ),
        })),
      findReply: ({ platformReviewId, text }) =>
        read((state) => {
          const review = state.reviews.find((each) => each.platformReviewId === platformReviewId);
          if (review === undefined) return "Unknown" as const;
          return review.locationReply === text.trim() ? ("Shown" as const) : ("NotShown" as const);
        }),
      deleteReply: ({ platformReviewId }) =>
        sending("withdraw", platformReviewId, "", (state) => ({
          ...state,
          reviews: state.reviews.map((review) =>
            review.platformReviewId === platformReviewId
              ? { ...review, locationReply: null }
              : review,
          ),
        })).pipe(Effect.asVoid),
    },
    mentions: {
      read: () =>
        store.update((before) => {
          const state = reading("mentions")(before);
          return [
            state.putOff
              ? putOff
              : { _tag: "Read" as const, complete: true, mentions: [...(state.mentions ?? [])] },
            state,
          ] as const;
        }),
      reply: ({ idempotencyKey, text }) => sending("mention", idempotencyKey, text, (s) => s),
    },
    labels: {
      listLabels: () => read((state) => [...(state.labels ?? [])]),
      createLabel: ({ name }) =>
        store.update((state) => {
          const existing = state.labels ?? [];
          const created = { id: `fake-label-${existing.length + 1}`, name };
          return [created, { ...state, labels: [...existing, created] }] as const;
        }),
      deleteLabel: ({ labelId }) =>
        store
          .update((state) => {
            const labels = (state.labels ?? []).filter((l) => l.id !== labelId);
            const conversationLabels = Object.fromEntries(
              Object.entries(state.conversationLabels ?? {}).map(([psid, ids]) => [
                psid,
                ids.filter((id) => id !== labelId),
              ]),
            );
            return [undefined, { ...state, labels, conversationLabels }] as const;
          })
          .pipe(Effect.asVoid),
      listConversationLabels: ({ psid }) =>
        read((state) => {
          const assigned = new Set(state.conversationLabels?.[psid] ?? []);
          return (state.labels ?? []).filter((l) => assigned.has(l.id));
        }),
      assignLabel: ({ labelId, psid }) =>
        store
          .update((state) => {
            const current = state.conversationLabels?.[psid] ?? [];
            const next = current.includes(labelId) ? current : [...current, labelId];
            return [
              undefined,
              {
                ...state,
                conversationLabels: { ...state.conversationLabels, [psid]: next },
              },
            ] as const;
          })
          .pipe(Effect.asVoid),
      removeLabel: ({ labelId, psid }) =>
        store
          .update((state) => {
            const current = state.conversationLabels?.[psid] ?? [];
            return [
              undefined,
              {
                ...state,
                conversationLabels: {
                  ...state.conversationLabels,
                  [psid]: current.filter((id) => id !== labelId),
                },
              },
            ] as const;
          })
          .pipe(Effect.asVoid),
    },
    messages: {
      read: () =>
        store.update((before): readonly [MessagesRead, FakeInboxState] => {
          const state = reading("messages")(before);
          if (state.ungranted) return [{ _tag: "Ungranted" }, state];
          if (state.putOff) return [putOff, state];
          return [
            { _tag: "Read", listedWhole: true, conversations: Object.values(state.conversations) },
            state,
          ];
        }),
      send: ({ platformConversationId, idempotencyKey, text, startedAt, dmPayload, attachments }) =>
        sending(
          "message",
          idempotencyKey,
          text,
          (state, platformReplyId) => {
            const conversation = state.conversations[platformConversationId];
            if (conversation === undefined) return state;
            return plantConversation({
              ...conversation,
              revision: `${conversation.revision ?? ""}+`,
              messages: [
                ...conversation.messages,
                {
                  platformMessageId: platformReplyId,
                  fromSocialAccount: true,
                  senderId: null,
                  text,
                  sentAt: startedAt,
                  files: attachments?.length ?? 0,
                  ...(attachments === undefined || attachments.length === 0
                    ? {}
                    : {
                        attachments: attachments.map((att, index) => ({
                          index,
                          type: att.type,
                          platformAttachmentId: `${platformReplyId}-att-${index}`,
                          url: att.url,
                          mimeType: att.mimeType ?? null,
                          filename: att.filename ?? null,
                          size: null,
                        })),
                      }),
                },
              ],
            })(state);
          },
          dmPayload,
        ),
      find: ({ idempotencyKey }) => finding("message", idempotencyKey),
      openConversation: ({ participantId, participantUsername }) =>
        store.update((state) => {
          const target = (participantId ?? participantUsername ?? "").trim();
          const platformConversationId = `conv-${target}`;
          const handle =
            participantUsername === undefined
              ? `@${target}`
              : participantUsername.startsWith("@")
                ? participantUsername
                : `@${participantUsername}`;
          const participant = {
            platformId: participantId ?? target,
            handle,
            displayName: null,
          };
          const nextState =
            state.conversations[platformConversationId] !== undefined
              ? state
              : plantConversation({
                  platformConversationId,
                  participants: [participant],
                  request: false,
                  revision: "outbound-1",
                  complete: true,
                  messages: [],
                  deleted: [],
                })(state);
          return [{ platformConversationId, participant }, nextState] as const;
        }),
      acceptRequest: ({ platformConversationId }) =>
        store
          .update((state) => {
            const conv = state.conversations[platformConversationId];
            if (conv === undefined) return [undefined, state] as const;
            return [undefined, plantConversation({ ...conv, request: false })(state)] as const;
          })
          .pipe(Effect.asVoid),
      sendTyping: ({ platformConversationId, active }) =>
        sending("typing", platformConversationId, active ? "on" : "off", (state) => state).pipe(
          Effect.asVoid,
        ),
      react: ({ platformConversationId, platformMessageId, action, emoji }) =>
        sending(
          "react",
          `${platformConversationId}:${platformMessageId}`,
          action === "add" ? `add:${emoji ?? ""}` : `remove:${emoji ?? ""}`,
          (state) => state,
        ).pipe(Effect.asVoid),
      editMessage: ({ platformConversationId, platformMessageId, text }) =>
        sending("edit", `${platformConversationId}:${platformMessageId}`, text, (state) => {
          const conv = state.conversations[platformConversationId];
          if (conv === undefined) return state;
          return plantConversation({
            ...conv,
            messages: conv.messages.map((msg) =>
              msg.platformMessageId === platformMessageId ? { ...msg, text } : msg,
            ),
          })(state);
        }).pipe(Effect.asVoid),
      deleteMessage: ({ platformConversationId, platformMessageId }) =>
        sending("delete", `${platformConversationId}:${platformMessageId}`, "", (state) => {
          const conv = state.conversations[platformConversationId];
          if (conv === undefined) return state;
          return plantConversation({
            ...conv,
            messages: conv.messages.filter((msg) => msg.platformMessageId !== platformMessageId),
          })(state);
        }).pipe(Effect.asVoid),
      threadControl: ({ platformConversationId, action, targetAppId }) =>
        sending(
          "threadControl",
          platformConversationId,
          `${action}:${targetAppId ?? ""}`,
          (state) => state,
        ).pipe(Effect.asVoid),
      getAttachment: ({ platformConversationId, platformMessageId, index }) =>
        read((state) => {
          const conv = state.conversations[platformConversationId];
          const msg = conv?.messages.find((each) => each.platformMessageId === platformMessageId);
          return msg?.attachments?.[index] ?? null;
        }),
    },
    privateReplies: {
      send: ({ idempotencyKey, text, dmPayload }) =>
        sending("private", idempotencyKey, text, (state) => state, dmPayload),
      find: ({ idempotencyKey }) => finding("private", idempotencyKey),
    },
    moderate: ({ platformCommentId, action }) =>
      sending("moderate", platformCommentId, action, (state) =>
        action === "delete"
          ? {
              ...state,
              comments: Object.fromEntries(
                Object.entries(state.comments).map(([post, comments]) => [
                  post,
                  comments.filter((each) => each.platformCommentId !== platformCommentId),
                ]),
              ),
            }
          : state,
      ).pipe(Effect.asVoid),
    likeComment: ({ platformCommentId, action }) =>
      sending("moderate", `like:comment:${platformCommentId}`, action, (state) => state).pipe(
        Effect.asVoid,
      ),
    likePost: ({ platformPostId, action }) =>
      sending("moderate", `like:post:${platformPostId}`, action, (state) => state).pipe(
        Effect.asVoid,
      ),
    pinComment: ({ platformCommentId, action }) =>
      sending("moderate", `pin:comment:${platformCommentId}`, action, (state) => state).pipe(
        Effect.asVoid,
      ),
    checkFollower: ({ platformUserId }) =>
      read((state) => state.followers?.[platformUserId] === true),
  } satisfies InboxAdapter;
  return {
    adapter,
    state: read((state) => state),
    change: (change) => store.update((state) => [undefined, change(state)] as const),
    set: (mode) => store.update((state) => [undefined, { ...state, mode }] as const),
  };
};

/** The fake inbox over the store `makeStore` builds. */
export const fakeInboxOver = <E, R>(makeStore: Effect.Effect<FakeInboxStore, E, R>) =>
  Layer.effect(FakeInbox, Effect.map(makeStore, makeFakeInbox));

/** A fresh fake platform in this process's memory each time the Layer is built. */
export const FakeInboxLive = fakeInboxOver(Effect.sync(() => memoryFakeState(emptyFakeInbox)));

/**
 * The fake inbox's state shared by every process of a developer's stage
 * (`SharedFakeState.ts`): the test routes plant comments and read what was
 * sent on the Api, while the runners' sweeps read and their sagas reply.
 */
export const fakeInboxOnPostgres = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  fakeStateOnPostgres(url, "inbox", FakeInboxState, emptyFakeInbox);

/** A short wait, for `late`. */
export const lateBy = (millis: number): FakeInboxMode => ({ _tag: "late", millis });
