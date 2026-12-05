import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AttachmentNotFound,
  ConsentNeeded,
  ConversationNotFound,
  IdempotencyKeyReused,
  InvalidCursor,
  MessageNotFound,
  MessagePending,
  MessagesOff,
  MessagesUnavailable,
  NotUnconfirmed,
  PayloadNotSupported,
  ReplyEmpty,
  ReplyTooLong,
  WindowClosed,
} from "peal-contract/Errors";
import {
  defaultConversationPageSize,
  type ConversationMessageSchema,
  type ConversationSchema,
  type OutgoingMessageSchema,
} from "peal-contract/MessagesGroup";
import { PlatformSchema } from "peal-contract/platform";
import { PublicApi } from "peal-contract/PublicApi";
import type { ConversationState } from "peal-domain-inbox/Conversation/Conversation.aggregate";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  type ConversationRow,
  ConversationStore,
  type MessageRow,
} from "peal-domain-inbox/Conversation/ConversationStore";
import type { Message } from "peal-domain-inbox/Conversation/Message";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import type { OutgoingAttachment } from "peal-domain-inbox/Conversation/RichPayload";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { Platform as InboxPlatform, windowOf, windowOpen } from "peal-domain-inbox/Platform";
import type { AbilitiesRow } from "peal-domain-inbox/SocialAccount/Abilities.query";
import { isInPerson } from "peal-domain-shared/Credential";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { InboxGate } from "../Inbox/GateLive.ts";
import { InboxSettings } from "../Inbox/InboxSettings.ts";
import { answer, atSurface, callerOf, idempotency, workspaceOf } from "./Domain.ts";

type PublicConversation = typeof ConversationSchema.Type;
type PublicMessage = typeof ConversationMessageSchema.Type;
type PublicOutgoingMessage = typeof OutgoingMessageSchema.Type;

const isContractPlatform = Schema.is(PlatformSchema);
const isInboxPlatform = Schema.is(InboxPlatform);

const conversationIdPrefix = "conv_";
const messageIdPrefix = "msg_";

/** URL-safe public conversation id (no slashes, compatible with Peal's path spelling rules). */
export const encodePublicConversationId = (conversationId: ConversationId): string =>
  `${conversationIdPrefix}${Buffer.from(conversationId, "utf8").toString("base64url")}`;

/** Resolves a public `{conversationId}` path value back into the domain's `ConversationId`. */
export const resolveConversationId = (raw: string): ConversationId => {
  if (raw.startsWith(conversationIdPrefix)) {
    const decoded = Buffer.from(raw.slice(conversationIdPrefix.length), "base64url").toString(
      "utf8",
    );
    if (decoded !== "") return ConversationId.make(decoded);
  }
  return ConversationId.make(raw);
};

/** URL-safe public outgoing message id (no slashes, compatible with Peal's path spelling rules). */
export const encodePublicMessageId = (messageId: MessageId): string =>
  `${messageIdPrefix}${Buffer.from(messageId, "utf8").toString("base64url")}`;

/** Resolves a public `{messageId}` path value back into the domain's `MessageId`. */
export const resolveMessageId = (raw: string): MessageId => {
  if (raw.startsWith(messageIdPrefix)) {
    const decoded = Buffer.from(raw.slice(messageIdPrefix.length), "base64url").toString("utf8");
    if (decoded !== "") return MessageId.make(decoded);
  }
  return MessageId.make(raw);
};

const platformConversationIdOf = (row: ConversationRow): string => {
  const prefix = `${row.socialAccountId}/`;
  return row.conversationId.startsWith(prefix)
    ? row.conversationId.slice(prefix.length)
    : row.conversationId;
};

const outgoingMessageOf = (message: Message): PublicOutgoingMessage => {
  const { status } = message;
  return {
    id: encodePublicMessageId(message.messageId),
    text: message.text,
    status:
      status._tag === "Pending"
        ? "pending"
        : status._tag === "Sent"
          ? "sent"
          : status._tag === "Failed"
            ? "failed"
            : "unconfirmed",
    writtenAt: message.writtenAt,
    settledAt: status._tag === "Pending" ? null : status.at,
    platformMessageId: status._tag === "Sent" ? status.platformReplyId : null,
    failureReason: status._tag === "Failed" ? status.reason : null,
    unconfirmedReason: status._tag === "Unconfirmed" ? status.reason : null,
  };
};

const messageRowOf = (row: MessageRow): PublicMessage => ({
  platformMessageId: row.platformMessageId,
  fromSocialAccount: row.fromSocialAccount,
  senderId: row.senderId,
  text: row.text,
  sentAt: row.sentAt,
  attachmentCount: row.files,
  attachments: (row.attachments ?? []).map((att) => ({
    index: att.index,
    type: att.type,
    mimeType: att.mimeType,
    filename: att.filename,
    size: att.size,
  })),
});

const conversationOf = (
  row: ConversationRow,
  options: {
    readonly now: DateTime.Utc;
    readonly humanAgent: boolean;
    readonly abilities: AbilitiesRow | null;
    readonly messagesOn: boolean;
  },
): PublicConversation => {
  const win = windowOf(row.platform, row.lastFromOthersAt, options.humanAgent);
  const open = windowOpen(win, options.now);
  return {
    id: encodePublicConversationId(row.conversationId),
    platformConversationId: platformConversationIdOf(row),
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    status: "active",
    folder: row.request ? "requests" : "inbox",
    request: row.request,
    participants: row.participants.map((participant) => ({ ...participant })),
    lastMessageAt: row.lastMessageAt,
    lastFromOthersAt: row.lastFromOthersAt,
    readAt: row.readAt,
    unread: row.unread,
    replyWindow:
      win._tag === "Open"
        ? { state: "open", closesAt: null }
        : win._tag === "Until"
          ? open
            ? { state: "until", closesAt: win.at }
            : { state: "shut", closesAt: win.at }
          : { state: "shut", closesAt: null },
    canSend: options.messagesOn && options.abilities?.messages === "available" && open,
  };
};

/**
 * The direct messages group (`/api/v1/inbox`), over the inbox Api in process.
 * Preserves Meta's 24h window, 7-day HUMAN_AGENT human-session-only guard,
 * Idempotency-Key deduplication, at-most-once delivery sagas, and Unconfirmed
 * settlement.
 */
export const MessagesGroupLive = HttpApiBuilder.group(PublicApi, "messages", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;
    const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;
    const conversationStoreOption = yield* Effect.serviceOption(ConversationStore);
    const inboxGateOption = yield* Effect.serviceOption(InboxGate);
    const settingsOption = yield* Effect.serviceOption(InboxSettings);
    const serverHumanAgent = Option.match(settingsOption, {
      onNone: () => false,
      onSome: (settings) => settings.humanAgent === true,
    });

    const commandOptions = (
      workspaceId: string,
      operation: string,
      key: string | undefined,
      requestHeaders: Headers.Headers,
      body: unknown,
    ) => {
      const { commandId } = idempotency(workspaceId, operation, key, body);
      return {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      };
    };

    const partialFailuresOf = Effect.fn(function* (
      workspaceId: WorkspaceId,
      filter: { readonly socialAccountId?: string; readonly platform?: string },
    ) {
      const holdings = yield* socialAccountsInternal.Holdings.get(workspaceId, {
        atLeast: [],
      });
      const accountIds = holdings?.accounts ?? [];
      const failures: Array<{
        readonly socialAccountId: string;
        readonly platform: typeof PlatformSchema.Type;
        readonly reason: "reconnectNeeded" | "disabled";
      }> = [];
      for (const accountId of accountIds) {
        if (filter.socialAccountId !== undefined && accountId !== filter.socialAccountId) continue;
        const access = yield* socialAccountsInternal.Access.get(accountId, { atLeast: [] });
        if (access === null || access._tag !== "Connected") continue;
        if (filter.platform !== undefined && access.platform !== filter.platform) continue;
        if (!isContractPlatform(access.platform)) continue;
        if (access.reconnectNeeded) {
          failures.push({
            socialAccountId: accountId,
            platform: access.platform,
            reason: "reconnectNeeded",
          });
        } else if (access.disabled) {
          failures.push({
            socialAccountId: accountId,
            platform: access.platform,
            reason: "disabled",
          });
        }
      }
      return failures;
    }, Effect.orDie);

    const outboxOf = (conversationId: ConversationId, apiHeaders: Headers.Headers) =>
      inbox.Outbox.get(conversationId, { headers: apiHeaders }).pipe(
        Effect.match({
          onSuccess: (state): ConversationState => state ?? { _tag: "Absent" },
          onFailure: (): ConversationState => ({ _tag: "Absent" }),
        }),
      );

    const accountContextOf = Effect.fn(function* (
      socialAccountIds: ReadonlyArray<SocialAccountId>,
      apiHeaders: Headers.Headers,
    ) {
      const unique = [...new Set(socialAccountIds)];
      const entries = yield* Effect.forEach(
        unique,
        (socialAccountId) =>
          Effect.all({
            socialAccountId: Effect.succeed(socialAccountId),
            abilities: inbox
              .Abilities({ socialAccountId }, { headers: apiHeaders })
              .pipe(Effect.orElseSucceed((): AbilitiesRow | null => null)),
            messaging: inbox.Messaging.get(socialAccountId, { headers: apiHeaders }).pipe(
              Effect.orElseSucceed(() => null),
            ),
          }),
        { concurrency: 8 },
      );
      return new Map(
        entries.map((entry) => [
          entry.socialAccountId,
          {
            abilities: entry.abilities,
            messagesOn: entry.messaging?._tag === "On",
          },
        ]),
      );
    });

    const loadConversation = Effect.fn(function* (
      conversationId: ConversationId,
      apiHeaders: Headers.Headers,
    ) {
      const page = yield* inbox
        .Conversations({ conversationId }, { headers: apiHeaders, take: 1 })
        .pipe(answer({ ConsentNeeded }));
      const row = page.entries[0];
      if (row === undefined) {
        return yield* ConversationNotFound.make({
          conversationId: encodePublicConversationId(conversationId),
        });
      }
      return row;
    });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const { actor, workspaceId } = yield* callerOf(
            request.headers,
            headers["peal-workspace"],
            { write: false },
          );
          const apiHeaders = atSurface("api", request.headers);
          const page = yield* inbox
            .Conversations(
              {
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform !== undefined && isInboxPlatform(query.platform)
                  ? { platform: query.platform }
                  : {}),
                ...(query.status === undefined ? {} : { status: query.status }),
                ...(query.unread === undefined ? {} : { unread: query.unread === "true" }),
                ...(query.updatedSince === undefined ? {} : { updatedSince: query.updatedSince }),
                ...(query.folder === undefined ? {} : { folder: query.folder }),
              },
              {
                headers: apiHeaders,
                take: query.limit ?? defaultConversationPageSize,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
              },
            )
            .pipe(answer({ ConsentNeeded, InvalidCursor }));
          const [now, accountMap, partialFailures] = yield* Effect.all([
            DateTime.now,
            accountContextOf(
              page.entries.map((row) => row.socialAccountId),
              apiHeaders,
            ),
            partialFailuresOf(workspaceId, {
              ...(query.socialAccountId === undefined
                ? {}
                : { socialAccountId: query.socialAccountId }),
              ...(query.platform === undefined ? {} : { platform: query.platform }),
            }),
          ]);
          const humanAgent = serverHumanAgent && actor._tag === "Member" && isInPerson(actor.via);
          return {
            items: page.entries.map((row) => {
              const ctx = accountMap.get(row.socialAccountId);
              return conversationOf(row, {
                now,
                humanAgent,
                abilities: ctx?.abilities ?? null,
                messagesOn: ctx?.messagesOn ?? false,
              });
            }),
            nextCursor: page.cursor,
            partialFailures,
          };
        }),
      )
      .handle(
        "unreadCount",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const result = yield* inbox
            .UnreadCount(
              {
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform !== undefined && isInboxPlatform(query.platform)
                  ? { platform: query.platform }
                  : {}),
              },
              { headers: apiHeaders },
            )
            .pipe(answer({ ConsentNeeded }));
          return {
            total: result.total,
            bySocialAccount: result.bySocialAccount.map((entry) => ({
              socialAccountId: entry.socialAccountId,
              platform: entry.platform,
              count: entry.count,
            })),
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const { actor } = yield* callerOf(request.headers, headers["peal-workspace"], {
            write: false,
          });
          const apiHeaders = atSurface("api", request.headers);
          const conversationId = resolveConversationId(params.conversationId);
          const row = yield* loadConversation(conversationId, apiHeaders);
          const [now, accountMap, outbox] = yield* Effect.all([
            DateTime.now,
            accountContextOf([row.socialAccountId], apiHeaders),
            outboxOf(conversationId, apiHeaders),
          ]);
          const ctx = accountMap.get(row.socialAccountId);
          const humanAgent = serverHumanAgent && actor._tag === "Member" && isInPerson(actor.via);
          return {
            ...conversationOf(row, {
              now,
              humanAgent,
              abilities: ctx?.abilities ?? null,
              messagesOn: ctx?.messagesOn ?? false,
            }),
            outgoingMessages: outbox._tag === "Known" ? outbox.messages.map(outgoingMessageOf) : [],
          };
        }),
      )
      .handle(
        "listMessages",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { actor } = yield* callerOf(request.headers, headers["peal-workspace"], {
            write: false,
          });
          const apiHeaders = atSurface("api", request.headers);
          const conversationId = resolveConversationId(params.conversationId);
          const [row, messagesPage, outbox, now] = yield* Effect.all([
            loadConversation(conversationId, apiHeaders),
            inbox
              .Messages(
                { conversationId },
                {
                  headers: apiHeaders,
                  take: query.limit ?? defaultConversationPageSize,
                  ...(query.cursor === undefined ? {} : { after: query.cursor }),
                },
              )
              .pipe(answer({ ConsentNeeded, ConversationNotFound, InvalidCursor })),
            outboxOf(conversationId, apiHeaders),
            DateTime.now,
          ]);
          const accountMap = yield* accountContextOf([row.socialAccountId], apiHeaders);
          const ctx = accountMap.get(row.socialAccountId);
          const humanAgent = serverHumanAgent && actor._tag === "Member" && isInPerson(actor.via);
          return {
            conversation: conversationOf(row, {
              now,
              humanAgent,
              abilities: ctx?.abilities ?? null,
              messagesOn: ctx?.messagesOn ?? false,
            }),
            items: messagesPage.entries.map(messageRowOf),
            outgoingMessages: outbox._tag === "Known" ? outbox.messages.map(outgoingMessageOf) : [],
            nextCursor: messagesPage.cursor,
          };
        }),
      )
      .handle(
        "send",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const conversationId = resolveConversationId(params.conversationId);
          const text = payload.text ?? "";
          const attachments: ReadonlyArray<OutgoingAttachment> | undefined =
            payload.attachments === undefined
              ? undefined
              : payload.attachments.map((att) => ({
                  type: att.type,
                  ...(att.mediaId === undefined ? {} : { mediaId: MediaAssetId.make(att.mediaId) }),
                  ...(att.attachmentUrl === undefined ? {} : { attachmentUrl: att.attachmentUrl }),
                  ...(att.filename === undefined ? {} : { filename: att.filename }),
                }));
          const { reply } = yield* inbox
            .SendMessage(
              {
                conversationId,
                text,
                ...(attachments === undefined ? {} : { attachments }),
                ...(payload.buttons === undefined ? {} : { buttons: payload.buttons }),
                ...(payload.quickReplies === undefined
                  ? {}
                  : { quickReplies: payload.quickReplies }),
                ...(payload.cards === undefined ? {} : { cards: payload.cards }),
              },
              commandOptions(
                workspaceId,
                "messages.send",
                headers["idempotency-key"],
                request.headers,
                {
                  conversationId,
                  text,
                  attachments: payload.attachments,
                  buttons: payload.buttons,
                  quickReplies: payload.quickReplies,
                  cards: payload.cards,
                },
              ),
            )
            .pipe(
              answer({
                ConsentNeeded,
                ConversationNotFound: () =>
                  ConversationNotFound.make({ conversationId: params.conversationId }),
                MessagesOff,
                MessagesUnavailable,
                WindowClosed,
                ReplyEmpty,
                ReplyTooLong,
                PayloadNotSupported,
                MessagePending: (rejection: { readonly messageId: MessageId }) =>
                  MessagePending.make({ messageId: encodePublicMessageId(rejection.messageId) }),
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const outbox = yield* outboxOf(conversationId, apiHeaders);
          const found =
            outbox._tag === "Known"
              ? outbox.messages.find((each) => each.messageId === reply.messageId)
              : undefined;
          const mapped = found === undefined ? undefined : outgoingMessageOf(found);
          return {
            messageId: encodePublicMessageId(reply.messageId),
            conversationId: encodePublicConversationId(conversationId),
            status: mapped?.status ?? "pending",
            platformMessageId: mapped?.platformMessageId ?? null,
          };
        }),
      )
      .handle(
        "getAttachment",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const conversationId = resolveConversationId(params.conversationId);
          // Enforces messages:read, OAuth consent, and workspace ownership.
          const row = yield* loadConversation(conversationId, apiHeaders);
          const platformConversationId = platformConversationIdOf(row);
          const stored = Option.isSome(conversationStoreOption)
            ? yield* conversationStoreOption.value.message(conversationId, params.messageId)
            : Option.none();
          const cached = Option.isSome(stored)
            ? stored.value.attachments?.[params.index]
            : undefined;
          if (cached !== undefined && cached.url !== null) {
            return {
              index: cached.index,
              type: cached.type,
              url: cached.url,
              mimeType: cached.mimeType,
              filename: cached.filename,
              size: cached.size,
            };
          }
          if (Option.isSome(inboxGateOption)) {
            const live = yield* inboxGateOption.value
              .through(row.socialAccountId, ({ adapter, secret }) =>
                adapter.messages?.getAttachment === undefined
                  ? Effect.succeed(null)
                  : adapter.messages.getAttachment({
                      secret,
                      platformConversationId,
                      platformMessageId: params.messageId,
                      index: params.index,
                    }),
              )
              .pipe(Effect.orElseSucceed(() => null));
            if (live !== null) {
              return {
                index: live.index,
                type: live.type,
                url: live.url,
                mimeType: live.mimeType,
                filename: live.filename,
                size: live.size,
              };
            }
          }
          if (cached !== undefined) {
            return {
              index: cached.index,
              type: cached.type,
              url: cached.url,
              mimeType: cached.mimeType,
              filename: cached.filename,
              size: cached.size,
            };
          }
          return yield* AttachmentNotFound.make({
            messageId: params.messageId,
            index: params.index,
          });
        }),
      )
      .handle(
        "confirm",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const conversationId = resolveConversationId(params.conversationId);
          const messageId = resolveMessageId(params.messageId);
          yield* inbox
            .ConfirmMessage(
              { conversationId, messageId, found: payload.found },
              commandOptions(
                workspaceId,
                "messages.confirm",
                headers["idempotency-key"],
                request.headers,
                { conversationId, messageId, found: payload.found },
              ),
            )
            .pipe(
              answer({
                ConsentNeeded,
                ConversationNotFound: () =>
                  ConversationNotFound.make({ conversationId: params.conversationId }),
                MessageNotFound: () => MessageNotFound.make({ messageId: params.messageId }),
                NotUnconfirmed,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          return {
            conversationId: encodePublicConversationId(conversationId),
            messageId: encodePublicMessageId(messageId),
            status: payload.found ? ("sent" as const) : ("failed" as const),
          };
        }),
      )
      .handle(
        "markRead",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const conversationId = resolveConversationId(params.conversationId);
          yield* inbox
            .MarkConversationRead(
              { conversationId },
              commandOptions(
                workspaceId,
                "messages.markRead",
                headers["idempotency-key"],
                request.headers,
                { conversationId },
              ),
            )
            .pipe(
              answer({
                ConsentNeeded,
                ConversationNotFound: () =>
                  ConversationNotFound.make({ conversationId: params.conversationId }),
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const [outbox, now] = yield* Effect.all([
            outboxOf(conversationId, apiHeaders),
            DateTime.now,
          ]);
          return {
            conversationId: encodePublicConversationId(conversationId),
            readAt: (outbox._tag === "Known" ? outbox.readAt : null) ?? now,
            unread: false,
          };
        }),
      );
  }),
);
