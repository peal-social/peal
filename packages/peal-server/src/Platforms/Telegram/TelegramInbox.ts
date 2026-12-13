import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Telegram from "@distilled.cloud/telegram/telegram";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { hmacSha256 } from "../../Hashes.ts";
import {
  type InboxAdapter,
  InboxRefused,
  type MessageCalls,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import { digestKeyOf } from "../../Inbox/InboxSettings.ts";
import { isLoopback, publicUrlConfig } from "../../PublicUrl.ts";
import { telegramSettings } from "../ChatAndSiteSettings.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import type { SdkFailure } from "../SdkFailure.ts";
import { answerAs } from "../SdkHttp.ts";
import { defaultTelegramApi, onBot } from "./Bot.ts";

const SentMessage = Schema.Struct({
  message_id: Schema.Finite,
});

const FileInfo = Schema.Struct({
  file_id: Schema.String,
  file_size: Schema.optionalKey(Schema.Finite),
  file_path: Schema.optionalKey(Schema.String),
});

/**
 * Derives a deterministic, URL/header-safe Telegram `secret_token`
 * (`X-Telegram-Bot-Api-Secret-Token`, 1–256 chars `[A-Za-z0-9_-]`) per
 * connected social account from `PEAL_INBOX_DIGEST_KEY`.
 */
export const telegramWebhookSecret = (
  digestKey: Redacted.Redacted<string>,
  socialAccountId: SocialAccountId | string,
): Effect.Effect<string> =>
  Effect.map(
    hmacSha256(Redacted.value(digestKey), `telegram-webhook:${socialAccountId}`),
    Base64Url.encode,
  );

const mapTelegramSendFailure = (failure: SdkFailure): Effect.Effect<Sending, InboxRefused> => {
  if (failure._tag === "Unreadable") {
    return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failure._tag === "NoAnswer") {
    return failure.noAnswer.sent === "unsent"
      ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
      : Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  if (failure.status === 401) return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  if (failure.status === 429) return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
  if (failure.status >= 500) {
    return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  return Effect.fail(InboxRefused.make({ reason: "refused" }));
};

const mapTelegramActionFailure = (failure: SdkFailure): InboxRefused => {
  if (failure._tag === "Answered") {
    if (failure.status === 401) return InboxRefused.make({ reason: "reconnectNeeded" });
    if (failure.status === 429) return InboxRefused.make({ reason: "rateLimited" });
    if (failure.status < 500) return InboxRefused.make({ reason: "refused" });
  }
  return InboxRefused.make({ reason: "platformUnavailable" });
};

/**
 * Telegram Bot API direct messaging adapter, built natively on
 * `@distilled.cloud/telegram` routed over `PlatformHttp` (`onBot`).
 *
 * Inbound messages arrive via signed webhooks (`/api/platform-events/telegram/:accountId`
 * verified with `X-Telegram-Bot-Api-Secret-Token`). Bot tokens are never
 * returned in attachment download URLs.
 */
export const telegramInbox = (options?: {
  readonly api?: string;
  readonly publicUrl?: string;
  readonly digestKey?: Redacted.Redacted<string> | null;
}) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const api = (options?.api ?? defaultTelegramApi).replace(/\/+$/u, "");

    const messages: MessageCalls = {
      read: () =>
        Effect.succeed({
          _tag: "Read" as const,
          listedWhole: false,
          conversations: [],
        }),
      send: ({ secret, platformConversationId, text, attachments }) => {
        const chatId = platformConversationId.trim();
        if (chatId === "") {
          return Effect.fail(InboxRefused.make({ reason: "conversationGone" }));
        }
        const first = attachments?.[0];
        const caption = text.trim().length > 0 ? text : undefined;
        const call =
          first === undefined
            ? Telegram.sendMessage({ chat_id: chatId, text })
            : first.type === "image"
              ? Telegram.sendPhoto({
                  chat_id: chatId,
                  photo: first.url,
                  ...(caption === undefined ? {} : { caption }),
                })
              : first.type === "video"
                ? Telegram.sendVideo({
                    chat_id: chatId,
                    video: first.url,
                    ...(caption === undefined ? {} : { caption }),
                  })
                : first.type === "audio"
                  ? Telegram.sendAudio({
                      chat_id: chatId,
                      audio: first.url,
                      ...(caption === undefined ? {} : { caption }),
                    })
                  : Telegram.sendDocument({
                      chat_id: chatId,
                      document: first.url,
                      ...(caption === undefined ? {} : { caption }),
                    });

        return call.pipe(
          answerAs(SentMessage),
          onBot(http, api, secret.accessToken),
          Effect.map((msg): Sending => ({
            _tag: "Sent",
            platformReplyId: String(msg.message_id),
            permalink: null,
          })),
          Effect.catch(mapTelegramSendFailure),
        );
      },
      find: () => Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "interrupted" }),
      openConversation: ({ participantId, participantUsername }) => {
        const raw = (participantId ?? participantUsername ?? "").trim();
        if (raw === "") return Effect.fail(InboxRefused.make({ reason: "refused" }));
        const isNumeric = /^-?\d{1,20}$/u.test(raw);
        const target = isNumeric ? raw : raw.startsWith("@") ? raw : `@${raw}`;
        return Effect.succeed({
          platformConversationId: target,
          participant: {
            platformId: target,
            handle: isNumeric ? "" : target,
            displayName: null,
          },
        });
      },
      sendTyping: ({ secret, platformConversationId, active }) =>
        active
          ? Telegram.sendChatAction({
              chat_id: platformConversationId,
              action: "typing",
            }).pipe(
              Effect.provide(ResponseValidation.lenient),
              onBot(http, api, secret.accessToken),
              Effect.mapError(mapTelegramActionFailure),
              Effect.asVoid,
            )
          : Effect.void,
      react: ({ secret, platformConversationId, platformMessageId, action, emoji }) => {
        const messageId = Number(platformMessageId);
        if (!Number.isInteger(messageId)) {
          return Effect.fail(InboxRefused.make({ reason: "refused" }));
        }
        return Telegram.setMessageReaction({
          chat_id: platformConversationId,
          message_id: messageId,
          reaction: action === "add" ? [{ type: "emoji", emoji: emoji ?? "👍" }] : [],
        }).pipe(
          Effect.provide(ResponseValidation.lenient),
          onBot(http, api, secret.accessToken),
          Effect.mapError(mapTelegramActionFailure),
          Effect.asVoid,
        );
      },
      editMessage: ({ secret, platformConversationId, platformMessageId, text }) => {
        const messageId = Number(platformMessageId);
        if (!Number.isInteger(messageId)) {
          return Effect.fail(InboxRefused.make({ reason: "refused" }));
        }
        return Telegram.editMessageText({
          chat_id: platformConversationId,
          message_id: messageId,
          text,
        }).pipe(
          Effect.provide(ResponseValidation.lenient),
          onBot(http, api, secret.accessToken),
          Effect.mapError(mapTelegramActionFailure),
          Effect.asVoid,
        );
      },
      deleteMessage: ({ secret, platformConversationId, platformMessageId }) => {
        const messageId = Number(platformMessageId);
        if (!Number.isInteger(messageId)) {
          return Effect.fail(InboxRefused.make({ reason: "refused" }));
        }
        return Telegram.deleteMessage({
          chat_id: platformConversationId,
          message_id: messageId,
        }).pipe(
          Effect.provide(ResponseValidation.lenient),
          onBot(http, api, secret.accessToken),
          Effect.mapError(mapTelegramActionFailure),
          Effect.asVoid,
        );
      },
      getAttachment: ({ secret, platformMessageId, index }) =>
        index !== 0
          ? Effect.succeed(null)
          : Telegram.getFile({ file_id: platformMessageId }).pipe(
              answerAs(FileInfo),
              onBot(http, api, secret.accessToken),
              Effect.mapBoth({
                onFailure: mapTelegramActionFailure,
                onSuccess: (file) => ({
                  index: 0,
                  type: "file" as const,
                  platformAttachmentId: file.file_id,
                  // Never expose the bot token embedded in Telegram's `/file/bot<token>/<path>` URL.
                  url: null,
                  mimeType: null,
                  filename: file.file_path ?? null,
                  size: file.file_size ?? null,
                }),
              }),
            ),
      follow: ({ secret, socialAccountId }) => {
        const publicUrl = options?.publicUrl;
        const digestKey = options?.digestKey;
        if (
          socialAccountId === undefined ||
          publicUrl === undefined ||
          isLoopback(publicUrl) ||
          digestKey === undefined ||
          digestKey === null
        ) {
          return Effect.void;
        }
        const base = publicUrl.replace(/\/+$/u, "");
        return telegramWebhookSecret(digestKey, socialAccountId).pipe(
          Effect.flatMap((secretToken) =>
            Telegram.setWebhook({
              url: `${base}/api/platform-events/telegram/${encodeURIComponent(socialAccountId)}`,
              secret_token: secretToken,
              allowed_updates: ["message", "edited_message"],
            }),
          ),
          Effect.provide(ResponseValidation.lenient),
          onBot(http, api, secret.accessToken),
          Effect.mapError(mapTelegramActionFailure),
          Effect.asVoid,
        );
      },
      unfollow: ({ secret }) =>
        options?.publicUrl !== undefined && !isLoopback(options.publicUrl)
          ? Telegram.deleteWebhook({ drop_pending_updates: false }).pipe(
              Effect.provide(ResponseValidation.lenient),
              onBot(http, api, secret.accessToken),
              Effect.mapError(mapTelegramActionFailure),
              Effect.asVoid,
            )
          : Effect.void,
    };

    const adapter: InboxAdapter = { messages };
    return adapter;
  });

/** Telegram's entry in the real inbox registry (always available; bots connect with their own token). */
export const telegramInboxEntry = Effect.gen(function* () {
  const [{ api }, publicUrl, digestKey] = yield* Effect.all(
    [
      telegramSettings.pipe(Effect.orDie),
      publicUrlConfig.pipe(Effect.orDie),
      digestKeyOf.pipe(Effect.orDie),
    ],
    { concurrency: 1 },
  );

  return {
    telegram: yield* telegramInbox({ api, publicUrl, digestKey }),
  };
});
