import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { DmRichPayload } from "peal-domain-inbox/Automation/Actions";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import type {
  MessageButton,
  MessageCard,
  MessageTemplate,
  OutgoingAttachment,
  QuickReply,
} from "peal-domain-inbox/Conversation/RichPayload";
import { InternalApi as InboxInternalApi } from "peal-domain-inbox/InternalApi.api";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { SwitchState } from "peal-domain-inbox/SocialAccount/Switch.view";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

type Internal = typeof InboxInternalApi.Client.Service;

interface OutgoingText {
  readonly socialAccountId: SocialAccountId | null;
  readonly workspaceId: WorkspaceId | null;
  readonly platformPostId?: string | null;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly pending: boolean;
    readonly automated?: boolean;
    readonly humanAgent?: boolean;
    readonly attachmentUrl?: string;
    readonly dmPayload?: DmRichPayload;
    readonly attachments?: ReadonlyArray<OutgoingAttachment>;
    readonly buttons?: ReadonlyArray<MessageButton>;
    readonly quickReplies?: ReadonlyArray<QuickReply>;
    readonly cards?: ReadonlyArray<MessageCard>;
    readonly template?: MessageTemplate;
  }>;
}

/**
 * What the server's ports read of the inbox while they serve it: the texts
 * the gate sends (`Outgoing`, `MessageOutgoing`, `ReviewOutgoing`), and the
 * two switches the middlewares and the gate check (`Switch`, `Consents`).
 * The ports are part of what hosts the model, so its client cannot be
 * built before them: the reader waits for it, which {@link fillInboxReader}
 * hands over once the model is up, in the same build.
 */
export class InboxReader extends Context.Service<
  InboxReader,
  {
    readonly comment: (commentId: string) => Effect.Effect<OutgoingText>;
    readonly thread: (threadId: string) => Effect.Effect<OutgoingText>;
    readonly conversation: (conversationId: string) => Effect.Effect<OutgoingText>;
    readonly review: (reviewId: string) => Effect.Effect<OutgoingText>;
    readonly messagesSwitch: (socialAccountId: SocialAccountId) => Effect.Effect<SwitchState>;
    readonly applications: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<string>>;
    readonly internal: Effect.Effect<Internal>;
    readonly fill: (internal: Internal) => Effect.Effect<void>;
  }
>()("Peal/Inbox/InboxReader") {}

/** An empty reader: one per build. */
export const InboxReaderSlot = Layer.effect(
  InboxReader,
  Effect.map(Deferred.make<Internal>(), (client) => {
    const read = <A, E>(f: (internal: Internal) => Effect.Effect<A, E>) =>
      Deferred.await(client).pipe(Effect.flatMap((internal) => Effect.orDie(f(internal))));
    return InboxReader.of({
      comment: (commentId) =>
        read((internal) => internal.Outgoing.get(CommentId.make(commentId), { atLeast: [] })).pipe(
          Effect.map((v) => ({
            socialAccountId: v?.socialAccountId ?? null,
            workspaceId: null,
            items: (v?.replies ?? []).map((r) => ({
              id: r.replyId,
              text: r.text,
              pending: r.pending,
              ...(r.automated === undefined ? {} : { automated: r.automated }),
              ...(r.attachmentUrl === undefined ? {} : { attachmentUrl: r.attachmentUrl }),
              ...(r.dmPayload === undefined ? {} : { dmPayload: r.dmPayload }),
            })),
          })),
        ),
      thread: (threadId) =>
        read((internal) =>
          internal.ThreadOutgoing.get(ThreadId.make(threadId), { atLeast: [] }),
        ).pipe(
          Effect.map((v) => ({
            socialAccountId: v?.socialAccountId ?? null,
            workspaceId: null,
            platformPostId: v?.platformPostId ?? null,
            items: (v?.comments ?? []).map((c) => ({
              id: c.replyId,
              text: c.text,
              pending: c.pending,
              ...(c.attachmentUrl === undefined ? {} : { attachmentUrl: c.attachmentUrl }),
            })),
          })),
        ),
      conversation: (conversationId) =>
        read((internal) =>
          internal.MessageOutgoing.get(ConversationId.make(conversationId), { atLeast: [] }),
        ).pipe(
          Effect.map((v) => ({
            socialAccountId: v?.socialAccountId ?? null,
            workspaceId: v?.workspaceId ?? null,
            items: (v?.messages ?? []).map((m) => ({
              id: m.messageId,
              text: m.text,
              pending: m.pending,
              humanAgent: m.humanAgent,
              ...(m.automated === undefined ? {} : { automated: m.automated }),
              ...(m.dmPayload === undefined ? {} : { dmPayload: m.dmPayload }),
              ...(m.attachments === undefined ? {} : { attachments: m.attachments }),
              ...(m.buttons === undefined ? {} : { buttons: m.buttons }),
              ...(m.quickReplies === undefined ? {} : { quickReplies: m.quickReplies }),
              ...(m.cards === undefined ? {} : { cards: m.cards }),
              ...(m.template === undefined ? {} : { template: m.template }),
            })),
          })),
        ),
      review: (reviewId) =>
        read((internal) =>
          internal.ReviewOutgoing.get(ReviewId.make(reviewId), { atLeast: [] }),
        ).pipe(
          Effect.map((v) => ({
            socialAccountId: null,
            workspaceId: null,
            items: (v?.replies ?? []).map((r) => ({ id: r.replyId, text: r.text, pending: true })),
          })),
        ),
      messagesSwitch: (socialAccountId) =>
        read((internal) => internal.Switch.get(socialAccountId, { atLeast: [] })).pipe(
          Effect.map((v): SwitchState => v ?? { _tag: "Off" }),
        ),
      applications: (workspaceId) =>
        read((internal) => internal.Consents.get(workspaceId, { atLeast: [] })).pipe(
          Effect.map((v) => v?.applications ?? []),
        ),
      internal: Deferred.await(client),
      fill: (internal) => Deferred.succeed(client, internal).pipe(Effect.asVoid),
    });
  }),
);

/** Hands the reader the inbox's internal client. */
export const fillInboxReader = Layer.effectDiscard(
  Effect.gen(function* () {
    const reader = yield* InboxReader;
    const internal = yield* InboxInternalApi.Client;
    yield* reader.fill(internal);
  }),
);
