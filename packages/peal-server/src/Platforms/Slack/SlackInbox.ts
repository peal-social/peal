import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Chat from "@distilled.cloud/slack/chat";
import * as Conversations from "@distilled.cloud/slack/conversations";
import { Credentials } from "@distilled.cloud/slack/Credentials";
import * as Files from "@distilled.cloud/slack/files";
import * as Reactions from "@distilled.cloud/slack/reactions";
import { Retry } from "@distilled.cloud/slack/Retry";
import * as Users from "@distilled.cloud/slack/users";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Participant } from "peal-domain-inbox/Conversation/ConversationStore";
import type { InboundAttachment } from "peal-domain-inbox/Conversation/RichPayload";
import {
  type InboxAdapter,
  InboxRefused,
  type MessageCalls,
  type MessagesRead,
  type ReadConversation,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { slackSettings } from "../ChatAndSiteSettings.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { type SdkFailure, sdkFailureOf } from "../SdkFailure.ts";
import { answerAs, withSdk } from "../SdkHttp.ts";
import { defaultSlackApi, defaultSlackUploads, type SlackSettings } from "./SlackAdapter.ts";

const clockSkew = Duration.minutes(2);
const maxFileBytes = 25 * 1024 * 1024;

const authErrorCodes: ReadonlySet<string> = new Set([
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
]);

const ungrantedCodes: ReadonlySet<string> = new Set([
  "missing_scope",
  "not_allowed_token_type",
  "ekm_access_denied",
]);

const goneCodes: ReadonlySet<string> = new Set([
  "channel_not_found",
  "is_archived",
  "message_not_found",
]);

const SlackChannelItem = Schema.Struct({
  id: Schema.String,
  user: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  is_im: Schema.optionalKey(Schema.Boolean),
  is_mpim: Schema.optionalKey(Schema.Boolean),
});

const SlackConversationsListAnswer = Schema.Struct({
  channels: SlackChannelItem.pipe(Schema.Array, Schema.optionalKey),
});

const SlackFileItem = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  mimetype: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Schema.Finite),
});

const SlackMessageItem = Schema.Struct({
  ts: Schema.String,
  text: Schema.optionalKey(Schema.String),
  user: Schema.optionalKey(Schema.String),
  bot_id: Schema.optionalKey(Schema.String),
  subtype: Schema.optionalKey(Schema.String),
  files: SlackFileItem.pipe(Schema.Array, Schema.optionalKey),
});

const SlackHistoryAnswer = Schema.Struct({
  messages: SlackMessageItem.pipe(Schema.Array, Schema.optionalKey),
});

const SlackOpenAnswer = Schema.Struct({
  channel: Schema.optionalKey(Schema.Struct({ id: Schema.String })),
});

const SlackPostAnswer = Schema.Struct({
  ts: Schema.optionalKey(Schema.String),
});

const SlackUploadTicket = Schema.Struct({
  upload_url: Schema.String,
  file_id: Schema.String,
});

const SlackCompleteUploadAnswer = Schema.Struct({
  files: Schema.Struct({ id: Schema.optionalKey(Schema.String) }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
});

const SlackUserInfoAnswer = Schema.Struct({
  user: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      name: Schema.optionalKey(Schema.String),
      real_name: Schema.optionalKey(Schema.String),
      profile: Schema.optionalKey(
        Schema.Struct({
          display_name: Schema.optionalKey(Schema.String),
          real_name: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
});

export interface SlackTarget {
  readonly channel: string;
  readonly threadTs: string | undefined;
}

/** Splits `"C123:1700000000.000100"` into `{ channel, threadTs }`, or `{ channel, threadTs: undefined }`. */
export const parseSlackTarget = (platformConversationId: string): SlackTarget => {
  const idx = platformConversationId.indexOf(":");
  if (idx === -1) return { channel: platformConversationId.trim(), threadTs: undefined };
  const channel = platformConversationId.slice(0, idx).trim();
  const threadTs = platformConversationId.slice(idx + 1).trim();
  return { channel, threadTs: threadTs === "" ? undefined : threadTs };
};

const slackTsToUtc = (ts: string): DateTime.Utc | null => {
  const seconds = Number(ts);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return DateTime.makeUnsafe(Math.round(seconds * 1000));
};

const attachmentTypeFromMime = (mime: string | undefined): InboundAttachment["type"] => {
  if (mime === undefined) return "file";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
};

const normalizeEmojiName = (emoji: string | undefined): string => {
  const cleaned = (emoji ?? "thumbsup").trim().replace(/^:+|:+$/gu, "");
  return cleaned === "" ? "thumbsup" : cleaned;
};

const mapSlackSendFailure = (failure: SdkFailure): Effect.Effect<Sending, InboxRefused> => {
  if (failure._tag === "Unreadable") {
    return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failure._tag === "NoAnswer") {
    return failure.noAnswer.sent === "unsent"
      ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
      : Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failure.status === 401 || (failure.code !== null && authErrorCodes.has(failure.code))) {
    return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  }
  if (failure.status === 429 || failure.code === "ratelimited" || failure.code === "rate_limited") {
    return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
  }
  if (failure.code !== null && goneCodes.has(failure.code)) {
    return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
  }
  if (failure.status >= 500) {
    return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  return Effect.fail(InboxRefused.make({ reason: "refused" }));
};

const mapSlackActionFailure = (failure: SdkFailure): InboxRefused => {
  if (failure._tag === "Answered") {
    if (failure.status === 401 || (failure.code !== null && authErrorCodes.has(failure.code))) {
      return InboxRefused.make({ reason: "reconnectNeeded" });
    }
    if (
      failure.status === 429 ||
      failure.code === "ratelimited" ||
      failure.code === "rate_limited"
    ) {
      return InboxRefused.make({ reason: "rateLimited" });
    }
    if (failure.code !== null && goneCodes.has(failure.code)) {
      return InboxRefused.make({ reason: "conversationGone" });
    }
    if (failure.status < 500) return InboxRefused.make({ reason: "refused" });
  }
  return InboxRefused.make({ reason: "platformUnavailable" });
};

/**
 * Slack DMs & bot-mention thread adapter, built natively on `@distilled.cloud/slack`
 * (`conversations`, `chat`, `files`, `reactions`, `users`) routed through `PlatformHttp`.
 *
 * Supports both direct message channels (`D…`) and threaded bot mentions
 * (`<channelId>:<threadTs>`), bidirectional file uploads via `getUploadURLExternal`
 * + `completeUploadExternal`, reactions, message edits, and deletes.
 */
export const slackInbox = (options?: { readonly api?: string; readonly uploads?: string }) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const api = (options?.api ?? defaultSlackApi).replace(/\/+$/u, "");
    const uploadsOrigin = new URL(options?.uploads ?? defaultSlackUploads).origin;

    const onSlack =
      (token: string) =>
      <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(
          withSdk(
            { credentials: Credentials, retry: Retry },
            { token: Redacted.make(token), apiBaseUrl: api },
          ),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError(sdkFailureOf),
        );

    const lookupUser = (secret: Secret, userId: string): Effect.Effect<Participant> =>
      Users.usersInfo({ user: userId }).pipe(
        answerAs(SlackUserInfoAnswer),
        onSlack(secret.accessToken),
        Effect.map((info): Participant => {
          const u = info.user;
          const handle = u?.name ? `@${u.name}` : "";
          const displayName =
            u?.profile?.display_name || u?.profile?.real_name || u?.real_name || null;
          return { platformId: userId, handle, displayName };
        }),
        Effect.orElseSucceed((): Participant => ({
          platformId: userId,
          handle: "",
          displayName: null,
        })),
      );

    const messages: MessageCalls = {
      read: ({ secret }) =>
        Effect.gen(function* () {
          const listed = yield* Conversations.listConversations({
            types: "im,mpim",
            exclude_archived: true,
            limit: 100,
          }).pipe(
            answerAs(SlackConversationsListAnswer),
            onSlack(secret.accessToken),
            Effect.result,
          );

          if (listed._tag === "Failure") {
            const f = listed.failure;
            if (f._tag === "Answered") {
              if (f.status === 401 || (f.code !== null && authErrorCodes.has(f.code))) {
                return yield* InboxRefused.make({ reason: "reconnectNeeded" });
              }
              if (f.code !== null && ungrantedCodes.has(f.code)) {
                return { _tag: "Ungranted" } satisfies MessagesRead;
              }
            }
            return { _tag: "PutOff", until: null } satisfies MessagesRead;
          }

          const userCache = new Map<string, Participant>();
          const conversations: Array<ReadConversation> = [];
          for (const ch of listed.success.channels ?? []) {
            const history = yield* Conversations.conversationsHistory({
              channel: ch.id,
              limit: 50,
            }).pipe(answerAs(SlackHistoryAnswer), onSlack(secret.accessToken), Effect.result);
            if (history._tag === "Failure") {
              if (
                history.failure._tag === "Answered" &&
                history.failure.code !== null &&
                ungrantedCodes.has(history.failure.code)
              ) {
                return { _tag: "Ungranted" } satisfies MessagesRead;
              }
              continue;
            }
            const items: Array<ReadConversation["messages"][number]> = [];
            for (const msg of history.success.messages ?? []) {
              const sentAt = slackTsToUtc(msg.ts);
              if (sentAt === null) continue;
              const fromSocialAccount = msg.bot_id !== undefined || msg.subtype === "bot_message";
              const attachments: Array<InboundAttachment> = (msg.files ?? []).map((f, index) => ({
                index,
                type: attachmentTypeFromMime(f.mimetype),
                platformAttachmentId: f.id ?? null,
                // Slack file URLs require bot bearer auth; keep metadata only.
                url: null,
                mimeType: f.mimetype ?? null,
                filename: f.name ?? null,
                size: f.size ?? null,
              }));
              items.push({
                platformMessageId: msg.ts,
                fromSocialAccount,
                senderId: msg.user ?? msg.bot_id ?? null,
                text: msg.text ?? "",
                sentAt,
                files: attachments.length,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
            }
            const participants: Array<Participant> = [];
            if (ch.user !== undefined && ch.user !== "") {
              let cached = userCache.get(ch.user);
              if (cached === undefined) {
                cached = yield* lookupUser(secret, ch.user);
                userCache.set(ch.user, cached);
              }
              participants.push(cached);
            }
            conversations.push({
              platformConversationId: ch.id,
              participants,
              request: false,
              revision: items[0]?.platformMessageId ?? null,
              complete: false,
              messages: items,
              deleted: [],
            });
          }

          return {
            _tag: "Read",
            listedWhole: true,
            conversations,
          } satisfies MessagesRead;
        }),
      send: ({ secret, platformConversationId, text, attachments }) =>
        Effect.gen(function* () {
          const { channel, threadTs } = parseSlackTarget(platformConversationId);
          if (channel === "") {
            return yield* InboxRefused.make({ reason: "conversationGone" });
          }

          const first = attachments?.[0];
          if (first !== undefined) {
            const parsedUrl = yield* Effect.try({
              try: () => new URL(first.url),
              catch: () => InboxRefused.make({ reason: "refused" }),
            });
            const downloaded = yield* http
              .send({
                url: parsedUrl,
                method: "GET",
                headers: {},
                body: null,
                maxBytes: maxFileBytes,
              })
              .pipe(Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })));
            if (downloaded.status < 200 || downloaded.status >= 300) {
              return yield* InboxRefused.make({ reason: "refused" });
            }
            const filename =
              first.filename ??
              (parsedUrl.pathname.split("/").at(-1) || `attachment.${first.type}`);
            const ticket = yield* Files.getUploadURLExternal({
              filename,
              length: downloaded.body.byteLength,
            }).pipe(
              answerAs(SlackUploadTicket),
              onSlack(secret.accessToken),
              Effect.mapError(mapSlackActionFailure),
            );
            const uploadUrl = URL.parse(ticket.upload_url);
            if (uploadUrl === null || uploadUrl.origin !== uploadsOrigin) {
              return yield* InboxRefused.make({ reason: "platformUnavailable" });
            }
            const uploaded = yield* http
              .send({
                url: uploadUrl,
                method: "POST",
                headers: { "content-type": first.mimeType ?? "application/octet-stream" },
                body: downloaded.body,
              })
              .pipe(Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })));
            if (uploaded.status < 200 || uploaded.status >= 300) {
              return yield* InboxRefused.make({ reason: "platformUnavailable" });
            }
            return yield* Files.completeUploadExternal({
              files: [{ id: ticket.file_id }],
              channel_id: channel,
              ...(threadTs === undefined ? {} : { thread_ts: threadTs }),
              ...(text.trim().length > 0 ? { initial_comment: text } : {}),
            }).pipe(
              answerAs(SlackCompleteUploadAnswer),
              onSlack(secret.accessToken),
              Effect.map((completed): Sending => ({
                _tag: "Sent",
                platformReplyId: completed.files?.[0]?.id ?? ticket.file_id,
                permalink: null,
              })),
              Effect.catch(mapSlackSendFailure),
            );
          }

          return yield* Chat.postMessage({
            channel,
            text,
            ...(threadTs === undefined ? {} : { thread_ts: threadTs }),
          }).pipe(
            answerAs(SlackPostAnswer),
            onSlack(secret.accessToken),
            Effect.map((posted): Sending =>
              posted.ts === undefined
                ? { _tag: "Unconfirmed", reason: "noResponse" }
                : { _tag: "Sent", platformReplyId: posted.ts, permalink: null },
            ),
            Effect.catch(mapSlackSendFailure),
          );
        }),
      find: ({ secret, platformConversationId, text, startedAt }) =>
        Effect.gen(function* () {
          const unconfirmed: Sending = { _tag: "Unconfirmed", reason: "noResponse" };
          const { channel, threadTs } = parseSlackTarget(platformConversationId);
          if (channel === "") return unconfirmed;
          const oldest = String(
            Math.floor(
              DateTime.toEpochMillis(DateTime.subtractDuration(startedAt, clockSkew)) / 1000,
            ),
          );
          const call =
            threadTs !== undefined
              ? Conversations.conversationsReplies({ channel, ts: threadTs, oldest, limit: 20 })
              : Conversations.conversationsHistory({ channel, oldest, limit: 20 });
          const answer = yield* call.pipe(
            answerAs(SlackHistoryAnswer),
            onSlack(secret.accessToken),
            Effect.result,
          );
          if (answer._tag === "Failure") {
            if (
              answer.failure._tag === "Answered" &&
              (answer.failure.status === 401 ||
                (answer.failure.code !== null && authErrorCodes.has(answer.failure.code)))
            ) {
              return yield* InboxRefused.make({ reason: "reconnectNeeded" });
            }
            return unconfirmed;
          }

          const normalized = text.trim();
          const matches = (answer.success.messages ?? []).filter(
            (msg) =>
              (msg.bot_id !== undefined || msg.subtype === "bot_message") &&
              (msg.text ?? "").trim() === normalized,
          );
          const [only, ...others] = matches;
          if (only === undefined || others.length > 0) return unconfirmed;
          return {
            _tag: "Sent",
            platformReplyId: only.ts,
            permalink: null,
          } satisfies Sending;
        }),
      openConversation: ({ secret, participantId, participantUsername }) =>
        Effect.gen(function* () {
          let userId = participantId?.trim() ?? "";
          if (userId === "" && participantUsername !== undefined) {
            const raw = participantUsername.trim();
            if (raw.includes("@") && !raw.startsWith("@")) {
              const byEmail = yield* Users.lookupByEmail({ email: raw }).pipe(
                answerAs(SlackUserInfoAnswer),
                onSlack(secret.accessToken),
                Effect.mapError(mapSlackActionFailure),
              );
              userId = byEmail.user?.id ?? "";
            }
          }
          if (userId === "") {
            return yield* InboxRefused.make({ reason: "refused" });
          }
          const opened = yield* Conversations.conversationsOpen({
            users: userId,
            return_im: true,
          }).pipe(
            answerAs(SlackOpenAnswer),
            onSlack(secret.accessToken),
            Effect.mapError(mapSlackActionFailure),
          );
          const channelId = opened.channel?.id;
          if (channelId === undefined || channelId === "") {
            return yield* InboxRefused.make({ reason: "platformUnavailable" });
          }
          const participant = yield* lookupUser(secret, userId);

          return { platformConversationId: channelId, participant };
        }),
      react: ({ secret, platformConversationId, platformMessageId, action, emoji }) => {
        const { channel } = parseSlackTarget(platformConversationId);
        if (channel === "") return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
        const name = normalizeEmojiName(emoji);
        const call =
          action === "add"
            ? Reactions.addReaction({ channel, timestamp: platformMessageId, name })
            : Reactions.removeReaction({ channel, timestamp: platformMessageId, name });
        return call.pipe(
          Effect.provide(ResponseValidation.lenient),
          onSlack(secret.accessToken),
          Effect.mapError(mapSlackActionFailure),
          Effect.asVoid,
        );
      },
      editMessage: ({ secret, platformConversationId, platformMessageId, text }) => {
        const { channel } = parseSlackTarget(platformConversationId);
        if (channel === "") return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
        return Chat.updateChat({ channel, ts: platformMessageId, text }).pipe(
          Effect.provide(ResponseValidation.lenient),
          onSlack(secret.accessToken),
          Effect.mapError(mapSlackActionFailure),
          Effect.asVoid,
        );
      },
      deleteMessage: ({ secret, platformConversationId, platformMessageId }) => {
        const { channel } = parseSlackTarget(platformConversationId);
        if (channel === "") return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
        return Chat.deleteChat({ channel, ts: platformMessageId }).pipe(
          Effect.provide(ResponseValidation.lenient),
          onSlack(secret.accessToken),
          Effect.mapError(mapSlackActionFailure),
          Effect.asVoid,
        );
      },
    };

    const adapter: InboxAdapter = { messages };
    return adapter;
  });

/** Slack's entry in the real inbox registry (registered when `SLACK_CLIENT_ID` & `SLACK_CLIENT_SECRET` are set). */
export const slackInboxEntry = Effect.gen(function* () {
  const settings: SlackSettings | null = yield* slackSettings;

  return settings === null
    ? {}
    : { slack: yield* slackInbox({ api: settings.api, uploads: settings.uploads }) };
}).pipe(Effect.orDie);
