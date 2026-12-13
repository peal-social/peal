import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { DmRichPayload } from "peal-domain-inbox/Automation/Actions";
import { renderDmRichPayload, renderTemplate } from "peal-domain-inbox/Automation/Template";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import type { FailureReason } from "peal-domain-inbox/Comment/Reply";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import type {
  MessageButton,
  MessageCard,
  MessageTemplate,
  QuickReply,
} from "peal-domain-inbox/Conversation/RichPayload";
import { Gate, ReplyRefused } from "peal-domain-inbox/Gate.external";
import {
  likeCommentAllowed,
  likePostAllowed,
  moderationAllowed,
  pinAllowed,
  Platform as InboxPlatform,
} from "peal-domain-inbox/Platform";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { ThreadIndex } from "peal-domain-inbox/Thread/ThreadIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PlatformCalls } from "../Platforms/Calls.ts";
import { MediaFiles } from "../Platforms/MediaFiles.ts";
import type { Secret } from "../SocialAccounts/TokenVault.ts";
import { AccountDirectory } from "./AccountDirectory.ts";
import { InboxMeter } from "./InboxMeter.ts";
import {
  type InboxAdapter,
  InboxPlatforms,
  InboxRefused,
  type Keyed,
  type ResolvedOutgoingAttachment,
  type Sending,
} from "./InboxPlatforms.ts";
import { InboxReader } from "./InboxReader.ts";
import { InboxSettings } from "./InboxSettings.ts";
import { readThreadWith } from "./ReadThread.ts";

const isInboxPlatform = Schema.is(InboxPlatform);

/** The social account's adapter, its workspace and the token in force, inside its gate. */
export interface Granted {
  readonly adapter: InboxAdapter;
  readonly secret: Secret;
  readonly workspaceId: WorkspaceId;
  readonly platform: InboxPlatform;
}

/** Peal refused the call before any platform was asked, or the gate did not take it: nothing went out. */
const refused = (reason: FailureReason) => InboxRefused.make({ reason });

/**
 * The social accounts' gate as the inbox calls platforms
 * (`PlatformCalls.withToken`): one call at a time per social account,
 * whichever model makes it. Inside it, the call reads the social account's
 * `Access` (whose it is, whether it may be used) and the token in force,
 * renewed first if it ran out, and hands them to the platform's adapter;
 * an adapter's `reconnectNeeded` (the platform refused the token) renews
 * it once and tries again, and a second refusal marks the account. A
 * social account gone or turned off is `socialAccountUnavailable`, one
 * waiting for a reconnect `reconnectNeeded`; a platform this server does
 * not read, without an adapter or a token, or a gate that did not take
 * the call, `platformUnavailable`. A call the gate lost after taking it is
 * a defect, which every caller reads as a call that may have gone out.
 */
export class InboxGate extends Context.Service<
  InboxGate,
  {
    readonly through: <A>(
      socialAccountId: SocialAccountId,
      call: (granted: Granted) => Effect.Effect<A, InboxRefused>,
    ) => Effect.Effect<A, InboxRefused>;
  }
>()("Peal/Inbox/InboxGate") {}

/** The platform refused the social account's token: what an adapter answers for it, and the gate renews on. */
const isTokenRefused = (error: InboxRefused) => error.reason === "reconnectNeeded";

export const InboxGateLive = Layer.effect(
  InboxGate,
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const adapters = yield* InboxPlatforms;
    const settings = yield* InboxSettings;

    return InboxGate.of({
      through: (socialAccountId, call) =>
        calls
          .withToken(
            socialAccountId,
            (grant, access) =>
              Effect.gen(function* () {
                const platform = access.platform;
                if (
                  !isInboxPlatform(platform) ||
                  (!settings.platforms.has(platform) && !settings.messages.has(platform))
                ) {
                  return yield* refused("platformUnavailable");
                }
                const adapter = adapters.of(platform);
                if (adapter === undefined) return yield* refused("platformUnavailable");
                return yield* call({
                  adapter,
                  secret: grant.secret,
                  workspaceId: access.workspaceId,
                  platform,
                });
              }),
            isTokenRefused,
          )
          .pipe(
            Effect.catchTag("Unusable", ({ reason }) =>
              Effect.fail(
                refused(
                  Match.value(reason).pipe(
                    Match.withReturnType<FailureReason>(),
                    Match.literals({
                      reconnectNeeded: () => "reconnectNeeded",
                      noAdapter: () => "platformUnavailable",
                      noToken: () => "platformUnavailable",
                    }),
                    Match.orElse(() => "socialAccountUnavailable"),
                  ),
                ),
              ),
            ),
            // A renewal the platform did not answer, or a gate that did not take the call: nothing went out.
            Effect.catchTag(["Unavailable", "NotTaken"], () =>
              Effect.fail(refused("platformUnavailable")),
            ),
            Effect.catchTag("Lost", () => Effect.die(new Error("the gate lost the call"))),
          ),
    });
  }),
);

const toRefused = (error: InboxRefused) => ReplyRefused.make({ reason: error.reason });

/**
 * The inbox's `Gate`, through {@link InboxGate}. Ids only travel: the text
 * comes from the inbox's views (`Outgoing`, `MessageOutgoing`,
 * `ReviewOutgoing`), the platform's ids from the stores. Just before the
 * request each call checks that what it sends is still pending, that the
 * comment, the review or the conversation is still there, and, for a
 * message or a private reply, that the social account's messages are still
 * on in its workspace: anything else is refused, nothing sent. Every send
 * is keyed by the reply's or message's id, which every run of it shares.
 * A moderation or a review reply's withdrawal sets a state on the
 * platform: it needs the adapter's call, and is `platformUnavailable`
 * where the adapter has none.
 */
export const GateLive = Gate.toLayer(
  Effect.gen(function* () {
    const inbox = yield* InboxGate;
    const reader = yield* InboxReader;
    const directory = yield* AccountDirectory;
    const comments = yield* CommentStore;
    const threads = yield* ThreadIndex;
    const reviews = yield* ReviewStore;
    const conversations = yield* ConversationStore;
    const mediaFilesOption = yield* Effect.serviceOption(MediaFiles);
    const meterOption = yield* Effect.serviceOption(InboxMeter);
    const settingsOption = yield* Effect.serviceOption(InboxSettings);

    const pendingText = (
      items: ReadonlyArray<{
        readonly id: string;
        readonly text: string;
        readonly pending: boolean;
      }>,
      id: string,
    ) => Option.fromUndefinedOr(items.find((item) => item.id === id && item.pending)?.text);

    const commentCall = Effect.fn(function* (
      args: {
        readonly socialAccountId: SocialAccountId;
        readonly commentId: string;
        readonly replyId: string;
        readonly startedAt: never;
      },
      lookUp: boolean,
      pick: (adapter: InboxAdapter) =>
        | ((
            call: Keyed & {
              readonly platformCommentId: string;
              readonly attachmentUrl?: string;
              readonly dmPayload?: DmRichPayload;
            },
          ) => Effect.Effect<Sending, InboxRefused>)
        | undefined,
      messages: boolean,
    ) {
      return yield* inbox.through(args.socialAccountId, ({ adapter, secret, workspaceId }) =>
        Effect.gen(function* () {
          // A kind of call the platform's adapter has not: refused before anything is read or sent.
          const run = pick(adapter);
          if (run === undefined) return yield* refused("platformUnavailable");
          const outgoing = yield* reader.comment(args.commentId);
          const item = outgoing.items.find((each) => each.id === args.replyId && each.pending);
          if (item === undefined && !lookUp) return yield* refused("stranded");
          const [fact] = yield* comments.facts([CommentId.make(args.commentId)]);
          if (fact === undefined || (!fact.shown && !lookUp)) return yield* refused("commentGone");
          if (messages && !lookUp) {
            const on = yield* reader.messagesSwitch(args.socialAccountId);
            if (on._tag !== "On" || on.workspaceId !== workspaceId)
              return yield* refused("messagesOff");
          }
          const threadRow = yield* threads.get(fact.threadId);
          const rawText = item?.text ?? "";
          const text = item?.automated === true ? renderTemplate(rawText, fact.author) : rawText;
          if (!lookUp && text.trim() === "") return yield* refused("refused");
          const dmPayload =
            item?.dmPayload !== undefined && item.automated === true
              ? renderDmRichPayload(item.dmPayload, fact.author)
              : item?.dmPayload;
          return yield* run({
            secret,
            platformCommentId: fact.platformCommentId,
            ...(Option.isSome(threadRow) ? { platformPostId: threadRow.value.platformPostId } : {}),
            text,
            idempotencyKey: args.replyId,
            startedAt: args.startedAt,
            ...(item?.attachmentUrl === undefined ? {} : { attachmentUrl: item.attachmentUrl }),
            ...(dmPayload === undefined ? {} : { dmPayload }),
          });
        }),
      );
    });

    const postCommentCall = Effect.fn(function* (
      args: {
        readonly socialAccountId: SocialAccountId;
        readonly threadId: string;
        readonly replyId: string;
        readonly startedAt: never;
      },
      lookUp: boolean,
      pick: (adapter: InboxAdapter) =>
        | ((
            call: Keyed & {
              readonly platformPostId: string;
              readonly attachmentUrl?: string;
            },
          ) => Effect.Effect<Sending, InboxRefused>)
        | undefined,
    ) {
      return yield* inbox.through(args.socialAccountId, ({ adapter, secret }) =>
        Effect.gen(function* () {
          const run = pick(adapter);
          if (run === undefined) return yield* refused("platformUnavailable");
          const outgoing = yield* reader.thread(args.threadId);
          const item = outgoing.items.find((each) => each.id === args.replyId && each.pending);
          if (item === undefined && !lookUp) return yield* refused("stranded");
          const row = yield* threads.get(ThreadId.make(args.threadId));
          const platformPostId =
            outgoing.platformPostId ?? (row._tag === "Some" ? row.value.platformPostId : null);
          if (platformPostId === null) return yield* refused("commentGone");
          return yield* run({
            secret,
            platformPostId,
            text: item?.text ?? "",
            idempotencyKey: args.replyId,
            startedAt: args.startedAt,
            ...(item?.attachmentUrl === undefined ? {} : { attachmentUrl: item.attachmentUrl }),
          });
        }),
      );
    });

    const messageCall = Effect.fn(function* (
      args: {
        readonly socialAccountId: SocialAccountId;
        readonly conversationId: string;
        readonly messageId: string;
        readonly startedAt: never;
      },
      lookUp: boolean,
      pick: (adapter: InboxAdapter) =>
        | ((
            call: Keyed & {
              readonly platformConversationId: string;
              readonly humanAgent?: boolean;
              readonly dmPayload?: DmRichPayload;
              readonly attachments?: ReadonlyArray<ResolvedOutgoingAttachment>;
              readonly buttons?: ReadonlyArray<MessageButton>;
              readonly quickReplies?: ReadonlyArray<QuickReply>;
              readonly cards?: ReadonlyArray<MessageCard>;
              readonly template?: MessageTemplate;
            },
          ) => Effect.Effect<Sending, InboxRefused>)
        | undefined,
    ) {
      return yield* inbox.through(
        args.socialAccountId,
        ({ adapter, secret, workspaceId, platform }) =>
          Effect.gen(function* () {
            const run = pick(adapter);
            if (run === undefined) return yield* refused("platformUnavailable");
            const outgoing = yield* reader.conversation(args.conversationId);
            const item = outgoing.items.find((each) => each.id === args.messageId && each.pending);
            if (item === undefined && !lookUp) return yield* refused("stranded");
            if (!lookUp) {
              const on = yield* reader.messagesSwitch(args.socialAccountId);
              if (on._tag !== "On" || on.workspaceId !== outgoing.workspaceId)
                return yield* refused("messagesOff");
            }
            const fact = yield* conversations.facts(ConversationId.make(args.conversationId));
            if (Option.isNone(fact)) return yield* refused("conversationGone");
            const participant = fact.value.participants[0] ?? null;
            const rawText = item?.text ?? "";
            const text = item?.automated === true ? renderTemplate(rawText, participant) : rawText;
            const dmPayload =
              item?.dmPayload !== undefined && item.automated === true
                ? renderDmRichPayload(item.dmPayload, participant)
                : item?.dmPayload;

            let resolvedAttachments: ReadonlyArray<ResolvedOutgoingAttachment> | undefined;
            if (!lookUp && item?.attachments !== undefined && item.attachments.length > 0) {
              const resolved: Array<ResolvedOutgoingAttachment> = [];
              for (const att of item.attachments) {
                if (att.attachmentUrl !== undefined) {
                  resolved.push({
                    type: att.type,
                    url: att.attachmentUrl,
                    ...(att.filename === undefined ? {} : { filename: att.filename }),
                  });
                } else if (att.mediaId !== undefined) {
                  if (Option.isNone(mediaFilesOption) || outgoing.workspaceId === null) {
                    return yield* refused("refused");
                  }
                  const delivered = yield* mediaFilesOption.value
                    .deliver({
                      workspaceId: outgoing.workspaceId,
                      assetId: att.mediaId,
                      minutes: 60,
                    })
                    .pipe(
                      Effect.mapError((err) =>
                        err._tag === "Unavailable"
                          ? refused("platformUnavailable")
                          : refused("refused"),
                      ),
                    );
                  resolved.push({
                    type: att.type,
                    url: delivered.download.url,
                    mimeType: delivered.contentType,
                    ...(att.filename === undefined ? {} : { filename: att.filename }),
                  });
                }
              }
              resolvedAttachments = resolved;
            }
            const hasRich =
              dmPayload !== undefined ||
              (resolvedAttachments !== undefined && resolvedAttachments.length > 0) ||
              (item?.buttons !== undefined && item.buttons.length > 0) ||
              (item?.quickReplies !== undefined && item.quickReplies.length > 0) ||
              (item?.cards !== undefined && item.cards.length > 0) ||
              item?.template !== undefined;
            if (!lookUp && !hasRich && text.trim() === "") return yield* refused("refused");

            const metering =
              !lookUp && Option.isSome(meterOption)
                ? {
                    meter: meterOption.value,
                    key: { workspaceId, platform, readId: `dm-send:${args.messageId}` },
                  }
                : null;
            const claimed = metering === null ? null : yield* metering.meter.claim(metering.key);
            if (claimed === "refused") {
              return yield* refused("rateLimited");
            }

            return yield* run({
              secret,
              platformConversationId: fact.value.platformConversationId,
              text,
              idempotencyKey: args.messageId,
              startedAt: args.startedAt,
              // Whether the model let it go under the Human Agent tag, read at delivery.
              humanAgent: item?.humanAgent ?? false,
              ...(dmPayload === undefined ? {} : { dmPayload }),
              ...(resolvedAttachments === undefined ? {} : { attachments: resolvedAttachments }),
              ...(item?.buttons === undefined ? {} : { buttons: item.buttons }),
              ...(item?.quickReplies === undefined ? {} : { quickReplies: item.quickReplies }),
              ...(item?.cards === undefined ? {} : { cards: item.cards }),
              ...(item?.template === undefined ? {} : { template: item.template }),
            }).pipe(
              Effect.tapError(() =>
                metering !== null && claimed !== null
                  ? metering.meter.giveBack(metering.key, claimed)
                  : Effect.void,
              ),
            );
          }),
      );
    });

    const asGate = <A>(effect: Effect.Effect<A, InboxRefused>) =>
      effect.pipe(Effect.mapError(toRefused));

    return {
      reply: (args) =>
        asGate(commentCall(args as never, false, (adapter) => adapter.comments?.reply, false)),
      findReply: (args) =>
        asGate(commentCall(args as never, true, (adapter) => adapter.comments?.findReply, false)),
      commentOnPost: (args) =>
        asGate(postCommentCall(args as never, false, (adapter) => adapter.comments?.comment)),
      findPostComment: (args) =>
        asGate(postCommentCall(args as never, true, (adapter) => adapter.comments?.findComment)),
      replyPrivately: (args) =>
        asGate(commentCall(args as never, false, (adapter) => adapter.privateReplies?.send, true)),
      findPrivateReply: (args) =>
        asGate(commentCall(args as never, true, (adapter) => adapter.privateReplies?.find, true)),
      sendMessage: (args) =>
        asGate(messageCall(args as never, false, (adapter) => adapter.messages?.send)),
      findMessage: (args) =>
        asGate(messageCall(args as never, true, (adapter) => adapter.messages?.find)),
      replyToReview: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              const calls = adapter.reviews;
              if (calls === undefined) return yield* refused("platformUnavailable");
              const outgoing = yield* reader.review(args.reviewId);
              const text = pendingText(outgoing.items, args.replyId);
              if (Option.isNone(text)) return yield* refused("stranded");
              const fact = yield* reviews.facts(args.reviewId);
              if (Option.isNone(fact)) return yield* refused("reviewGone");
              const answer = yield* calls.reply({
                secret,
                platformReviewId: fact.value.platformReviewId,
                text: text.value,
                idempotencyKey: args.replyId,
                startedAt: args.startedAt,
              });

              return answer._tag === "Sent" ? { _tag: "Sent" as const } : answer;
            }),
          ),
        ),
      moderate: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret, platform }) =>
            Effect.gen(function* () {
              if (adapter.moderate === undefined) {
                return yield* refused("platformUnavailable");
              }
              const [fact] = yield* comments.facts([args.commentId]);
              if (fact === undefined) {
                // A comment the store no longer holds: the platform dropped it, which a delete wanted.
                if (args.action === "delete") return {};
                return yield* refused("commentGone");
              }
              if (!moderationAllowed(platform, args.action, fact.fromSocialAccount)) {
                return yield* refused("platformUnavailable");
              }
              const threadRow = yield* threads.get(fact.threadId);
              yield* adapter.moderate({
                secret,
                platformCommentId: fact.platformCommentId,
                ...(Option.isSome(threadRow)
                  ? { platformPostId: threadRow.value.platformPostId }
                  : {}),
                action: args.action,
              });

              return {};
            }),
          ),
        ),
      reactComment: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret, platform }) =>
            Effect.gen(function* () {
              if (adapter.likeComment === undefined || !likeCommentAllowed(platform)) {
                return yield* refused("platformUnavailable");
              }
              const [fact] = yield* comments.facts([args.commentId]);
              if (fact === undefined) return yield* refused("commentGone");
              yield* adapter.likeComment({
                secret,
                platformCommentId: fact.platformCommentId,
                action: args.action,
              });

              return {};
            }),
          ),
        ),
      reactPost: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret, platform }) =>
            Effect.gen(function* () {
              if (adapter.likePost === undefined || !likePostAllowed(platform)) {
                return yield* refused("platformUnavailable");
              }
              const row = yield* threads.get(args.threadId);
              if (Option.isNone(row)) return yield* refused("commentGone");
              yield* adapter.likePost({
                secret,
                platformPostId: row.value.platformPostId,
                action: args.action,
              });

              return {};
            }),
          ),
        ),
      pinComment: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret, platform }) =>
            Effect.gen(function* () {
              if (adapter.pinComment === undefined || !pinAllowed(platform)) {
                return yield* refused("platformUnavailable");
              }
              const [fact] = yield* comments.facts([args.commentId]);
              if (fact === undefined) return yield* refused("commentGone");
              const threadRow = yield* threads.get(fact.threadId);
              yield* adapter.pinComment({
                secret,
                platformCommentId: fact.platformCommentId,
                ...(Option.isSome(threadRow)
                  ? { platformPostId: threadRow.value.platformPostId }
                  : {}),
                action: args.action,
              });

              return {};
            }),
          ),
        ),
      withdrawReviewReply: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              const deleteReply = adapter.reviews?.deleteReply;
              if (deleteReply === undefined) return yield* refused("platformUnavailable");
              const fact = yield* reviews.facts(args.reviewId);
              if (Option.isNone(fact)) return yield* refused("reviewGone");
              yield* deleteReply({ secret, platformReviewId: fact.value.platformReviewId });

              return {};
            }),
          ),
        ),
      stopMessages: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret, platform }) =>
            Effect.gen(function* () {
              const unfollow = adapter.messages?.unfollow;
              // A platform that tells the server nothing has nothing to stop.
              if (unfollow === undefined) return {};
              // A Page's subscription is the Page's, shared by every Peal account on it: kept while another still wants its messages.
              const others = (yield* directory.of(platform, secret.account?.id ?? "")).filter(
                (each) => each !== args.socialAccountId,
              );
              for (const other of others) {
                if ((yield* reader.messagesSwitch(other))._tag === "On") return {};
              }
              yield* unfollow({ secret });

              return {};
            }),
          ),
        ),
      findReviewReply: (args) =>
        inbox
          .through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              const calls = adapter.reviews;
              if (calls === undefined) return { _tag: "Unknown" as const };
              const outgoing = yield* reader.review(args.reviewId);
              const text = Option.fromUndefinedOr(
                outgoing.items.find((item) => item.id === args.replyId)?.text,
              );
              const fact = yield* reviews.facts(args.reviewId);
              if (Option.isNone(text) || Option.isNone(fact)) return { _tag: "Unknown" as const };
              const found = yield* calls.findReply({
                secret,
                platformReviewId: fact.value.platformReviewId,
                text: text.value,
              });

              return { _tag: found };
            }),
          )
          .pipe(
            Effect.catchTag("InboxRefused", () => Effect.succeed({ _tag: "Unknown" as const })),
          ),
      checkFollower: (args) =>
        inbox
          .through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              if (adapter.checkFollower === undefined) return { _tag: "Unknown" as const };
              const [fact] = yield* comments.facts([args.commentId]);
              const platformUserId = fact?.author?.platformId;
              if (platformUserId === undefined || platformUserId === "") {
                return { _tag: "Unknown" as const };
              }
              const follows = yield* adapter.checkFollower({ secret, platformUserId });

              return follows ? { _tag: "Following" as const } : { _tag: "NotFollowing" as const };
            }),
          )
          .pipe(
            Effect.catchTag("InboxRefused", () => Effect.succeed({ _tag: "Unknown" as const })),
          ),
      checkFollowerByConversation: (args) =>
        inbox
          .through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              if (adapter.checkFollower === undefined) return { _tag: "Unknown" as const };
              const fact = yield* conversations.facts(args.conversationId);
              const platformUserId = Option.isSome(fact)
                ? fact.value.participants[0]?.platformId
                : undefined;
              if (platformUserId === undefined || platformUserId === "") {
                return { _tag: "Unknown" as const };
              }
              const follows = yield* adapter.checkFollower({ secret, platformUserId });

              return follows ? { _tag: "Following" as const } : { _tag: "NotFollowing" as const };
            }),
          )
          .pipe(
            Effect.catchTag("InboxRefused", () => Effect.succeed({ _tag: "Unknown" as const })),
          ),
      readThread: (args) =>
        Effect.gen(function* () {
          const existing = yield* threads.get(args.threadId);
          const platformPostId =
            args.platformPostId !== ""
              ? args.platformPostId
              : Option.match(existing, { onNone: () => "", onSome: (row) => row.platformPostId });
          if (platformPostId === "" || Option.isNone(settingsOption)) return {};
          const now = yield* DateTime.now;
          const internal = yield* reader.internal;
          const meter = Option.getOrElse(meterOption, () => ({
            claim: () => Effect.succeed({ metered: false } as const),
            giveBack: () => Effect.void,
          }));
          const row = Option.match(existing, {
            onNone: () => ({
              threadId: args.threadId,
              workspaceId: args.workspaceId,
              socialAccountId: args.socialAccountId,
              platform: args.platform,
              postId: null,
              platformPostId,
              publishedAt: now,
              nextReadAt: now,
            }),
            onSome: (found) => found,
          });
          yield* readThreadWith(
            {
              inbox: internal,
              gate: inbox,
              store: comments,
              settings: settingsOption.value,
              meter,
            },
            row,
            now,
          );

          return {};
        }),
    };
  }),
);
