import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentStore } from "peal-domain-inbox/Comment/CommentStore";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type { FailureReason } from "peal-domain-inbox/Comment/Reply";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { Gate, ReplyRefused } from "peal-domain-inbox/Gate.external";
import { Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import { ReviewStore } from "peal-domain-inbox/Review/ReviewStore";
import { Gate as SocialAccountGate } from "peal-domain-social-accounts/Gate";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Secret } from "../SocialAccounts/TokenVault.ts";
import { TokenVault } from "../SocialAccounts/TokenVault.ts";
import { InboxReader } from "./InboxReader.ts";
import { type InboxAdapter, InboxPlatforms, InboxRefused, type Sending } from "./InboxPlatforms.ts";
import { InboxSettings } from "./InboxSettings.ts";

const isInboxPlatform = Schema.is(InboxPlatform);

/** The social account's adapter, its workspace and the token in force, inside its gate. */
export interface Granted {
  readonly adapter: InboxAdapter;
  readonly secret: Secret;
  readonly workspaceId: WorkspaceId;
  readonly platform: InboxPlatform;
}

/** Peal refused the call before any platform was asked, or the gate did not take it: nothing went out. */
const refused = (reason: FailureReason) => new InboxRefused({ reason });

/**
 * The social accounts' gate as the inbox calls platforms: one call at a
 * time per social account, whichever model makes it. Inside it, the call
 * reads the social account's `Access` (whose it is, whether it may be used)
 * and the token in force, and hands them to the platform's adapter. A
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

export const InboxGateLive = Layer.effect(
  InboxGate,
  Effect.gen(function* () {
    const gate = yield* SocialAccountGate;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const adapters = yield* InboxPlatforms;
    const vault = yield* TokenVault;
    const settings = yield* InboxSettings;
    return InboxGate.of({
      through: (socialAccountId, call) =>
        gate
          .serial(
            socialAccountId,
            Effect.gen(function* () {
              const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie);
              if (access === null || access._tag !== "Connected" || access.disabled) {
                return yield* refused("socialAccountUnavailable");
              }
              if (access.reconnectNeeded) return yield* refused("reconnectNeeded");
              const platform = access.platform;
              if (!isInboxPlatform(platform) || !settings.platforms.has(platform)) {
                return yield* refused("platformUnavailable");
              }
              const adapter = adapters.of(platform);
              if (adapter === undefined) return yield* refused("platformUnavailable");
              const set = yield* vault.current(socialAccountId);
              if (Option.isNone(set)) return yield* refused("platformUnavailable");
              return yield* call({ adapter, secret: set.value.secret, workspaceId: access.workspaceId, platform });
            }),
          )
          .pipe(
            Effect.catchTag("NotTaken", () => Effect.fail(refused("platformUnavailable"))),
            Effect.catchTag("Lost", () => Effect.die(new Error("the gate lost the call"))),
          ),
    });
  }),
);

const toRefused = (error: InboxRefused) => new ReplyRefused({ reason: error.reason });

/**
 * The inbox's `Gate`, through {@link InboxGate}. Ids only travel: the text
 * comes from the inbox's views (`Outgoing`, `MessageOutgoing`,
 * `ReviewOutgoing`), the platform's ids from the stores. Just before the
 * request each call checks that what it sends is still pending, that the
 * comment, the review or the conversation is still there, and, for a
 * message or a private reply, that the social account's messages are still
 * on in its workspace: anything else is refused, nothing sent. Every send
 * is keyed by the reply's or message's id, which every run of it shares.
 */
export const GateLive = Gate.toLayer(
  Effect.gen(function* () {
    const inbox = yield* InboxGate;
    const reader = yield* InboxReader;
    const comments = yield* CommentStore;
    const reviews = yield* ReviewStore;
    const conversations = yield* ConversationStore;

    const pendingText = (items: ReadonlyArray<{ readonly id: string; readonly text: string; readonly pending: boolean }>, id: string) =>
      Option.fromUndefinedOr(items.find((item) => item.id === id && item.pending)?.text);

    const commentCall = Effect.fn(function* (
      args: { readonly socialAccountId: SocialAccountId; readonly commentId: string; readonly replyId: string; readonly startedAt: never },
      lookUp: boolean,
      run: (adapter: InboxAdapter, call: Parameters<InboxAdapter["reply"]>[0]) => Effect.Effect<Sending, InboxRefused>,
      messages: boolean,
    ) {
      return yield* inbox.through(args.socialAccountId, ({ adapter, secret, workspaceId }) =>
        Effect.gen(function* () {
          const outgoing = yield* reader.comment(args.commentId);
          const text = pendingText(outgoing.items, args.replyId);
          if (Option.isNone(text) && !lookUp) return yield* refused("stranded");
          const [fact] = yield* comments.facts([CommentId.make(args.commentId)]);
          if (fact === undefined || (!fact.shown && !lookUp)) return yield* refused("commentGone");
          if (messages && !lookUp) {
            const on = yield* reader.messagesSwitch(args.socialAccountId);
            if (on._tag !== "On" || on.workspaceId !== workspaceId) return yield* refused("messagesOff");
          }
          return yield* run(adapter, {
            secret,
            platformCommentId: fact.platformCommentId,
            text: Option.getOrElse(text, () => ""),
            idempotencyKey: args.replyId,
            startedAt: args.startedAt,
          });
        }),
      );
    });

    const messageCall = Effect.fn(function* (
      args: { readonly socialAccountId: SocialAccountId; readonly conversationId: string; readonly messageId: string; readonly startedAt: never },
      lookUp: boolean,
      run: (adapter: InboxAdapter, call: Parameters<InboxAdapter["sendMessage"]>[0]) => Effect.Effect<Sending, InboxRefused>,
    ) {
      return yield* inbox.through(args.socialAccountId, ({ adapter, secret }) =>
        Effect.gen(function* () {
          const outgoing = yield* reader.conversation(args.conversationId);
          const text = pendingText(outgoing.items, args.messageId);
          if (Option.isNone(text) && !lookUp) return yield* refused("stranded");
          if (!lookUp) {
            const on = yield* reader.messagesSwitch(args.socialAccountId);
            if (on._tag !== "On" || on.workspaceId !== outgoing.workspaceId) return yield* refused("messagesOff");
          }
          const fact = yield* conversations.facts(ConversationId.make(args.conversationId));
          if (Option.isNone(fact)) return yield* refused("conversationGone");
          return yield* run(adapter, {
            secret,
            platformConversationId: fact.value.platformConversationId,
            text: Option.getOrElse(text, () => ""),
            idempotencyKey: args.messageId,
            startedAt: args.startedAt,
          });
        }),
      );
    });

    const asGate = <A>(effect: Effect.Effect<A, InboxRefused>) => effect.pipe(Effect.mapError(toRefused));

    return {
      reply: (args) => asGate(commentCall(args as never, false, (adapter, call) => adapter.reply(call), false)),
      findReply: (args) => asGate(commentCall(args as never, true, (adapter, call) => adapter.findReply(call), false)),
      replyPrivately: (args) =>
        asGate(commentCall(args as never, false, (adapter, call) => adapter.replyPrivately(call), true)),
      findPrivateReply: (args) =>
        asGate(commentCall(args as never, true, (adapter, call) => adapter.findPrivateReply(call), true)),
      sendMessage: (args) => asGate(messageCall(args as never, false, (adapter, call) => adapter.sendMessage(call))),
      findMessage: (args) => asGate(messageCall(args as never, true, (adapter, call) => adapter.findMessage(call))),
      replyToReview: (args) =>
        asGate(
          inbox.through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              const outgoing = yield* reader.review(args.reviewId);
              const text = pendingText(outgoing.items, args.replyId);
              if (Option.isNone(text)) return yield* refused("stranded");
              const fact = yield* reviews.facts(args.reviewId);
              if (Option.isNone(fact)) return yield* refused("reviewGone");
              const answer = yield* adapter.replyToReview({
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
      findReviewReply: (args) =>
        inbox
          .through(args.socialAccountId, ({ adapter, secret }) =>
            Effect.gen(function* () {
              const outgoing = yield* reader.review(args.reviewId);
              const text = Option.fromUndefinedOr(outgoing.items.find((item) => item.id === args.replyId)?.text);
              const fact = yield* reviews.facts(args.reviewId);
              if (Option.isNone(text) || Option.isNone(fact)) return { _tag: "Unknown" as const };
              const found = yield* adapter.findReviewReply({ secret, platformReviewId: fact.value.platformReviewId, text: text.value });
              return { _tag: found };
            }),
          )
          .pipe(Effect.catchTag("InboxRefused", () => Effect.succeed({ _tag: "Unknown" as const }))),
    };
  }),
);
