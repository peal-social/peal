import type { Checked } from "@distilled.cloud/core/config";
import {
  Credentials as WhatsAppCredentials,
  DEFAULT_API_VERSION,
  type Config as WhatsAppConfig,
} from "@distilled.cloud/whatsapp/Credentials";
import { Retry as WhatsAppRetry } from "@distilled.cloud/whatsapp/Retry";
import {
  type Message as WhatsAppMessage,
  type TemplateComponent,
  getMedia,
  sendMessage,
  subscribeToWabaWebhooks,
  unsubscribeFromWabaWebhooks,
} from "@distilled.cloud/whatsapp/whatsapp";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import type {
  InboundAttachment,
  MessageAttachmentType,
  MessageButton,
  MessageTemplate,
  QuickReply,
} from "peal-domain-inbox/Conversation/RichPayload";
import {
  type InboxAdapter,
  InboxRefused,
  type MessageCalls,
  type ResolvedOutgoingAttachment,
  type Sending,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { noAnswerOf, withSdk } from "../SdkHttp.ts";
import { defaultWhatsAppApiBaseUrl, whatsappSettings } from "./WhatsAppSettings.ts";

/** Normalizes a WhatsApp recipient identifier (digits only, stripping `+` and separators). */
export const normalizeWhatsAppRecipient = (raw: string): string => raw.replace(/[^0-9]/gu, "");

const whatsappErrorCodeOf = (cause: unknown): number | null => {
  if (!Predicate.isObjectOrArray(cause)) return null;
  if (Predicate.hasProperty(cause, "code") && Predicate.isNumber(cause.code)) return cause.code;
  if (!Predicate.hasProperty(cause, "error")) return null;
  const inner = cause.error;
  if (
    Predicate.isObjectOrArray(inner) &&
    Predicate.hasProperty(inner, "code") &&
    Predicate.isNumber(inner.code)
  ) {
    return inner.code;
  }
  return null;
};

const mapWhatsAppSendError = (cause: unknown): Effect.Effect<Sending, InboxRefused> => {
  const noAnswer = noAnswerOf(cause);
  if (noAnswer !== undefined) {
    return noAnswer.sent === "unsent"
      ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
      : Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  const code = whatsappErrorCodeOf(cause);
  if (code === 131_047) return Effect.fail(InboxRefused.make({ reason: "windowClosed" }));
  if (code === 190) return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  if (code === 130_429 || code === 131_048 || code === 131_056 || code === 80_007) {
    return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
  }
  const tag =
    Predicate.isObjectOrArray(cause) && Predicate.hasProperty(cause, "_tag")
      ? String(cause._tag)
      : "";
  if (tag === "AuthenticationError" || tag === "UnauthorizedError") {
    return Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
  }
  if (tag === "RateLimitError" || tag === "TooManyRequestsError") {
    return Effect.fail(InboxRefused.make({ reason: "rateLimited" }));
  }
  if (tag === "WhatsAppParseError") {
    return Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" });
  }
  return Effect.fail(InboxRefused.make({ reason: "refused" }));
};

const mapWhatsAppActionError = (cause: unknown): InboxRefused => {
  const code = whatsappErrorCodeOf(cause);
  if (code === 131_047) return InboxRefused.make({ reason: "windowClosed" });
  if (code === 190) return InboxRefused.make({ reason: "reconnectNeeded" });
  if (code === 130_429 || code === 131_048 || code === 131_056 || code === 80_007) {
    return InboxRefused.make({ reason: "rateLimited" });
  }
  return InboxRefused.make({ reason: "platformUnavailable" });
};

const buildTemplateComponents = (
  template: MessageTemplate,
): Array<TemplateComponent> | undefined => {
  if (template.components === undefined || template.components.length === 0) return undefined;
  return template.components.map((comp): TemplateComponent => {
    const parameters = comp.parameters?.map((param) => {
      if (param.type === "text") {
        return { type: "text", text: param.text ?? "" };
      }
      if (param.type === "image" || param.type === "video" || param.type === "document") {
        return { type: param.type, [param.type]: { link: param.url ?? "" } };
      }
      return { type: param.type, text: param.text ?? "" };
    });
    const shared = {
      ...(comp.subType === undefined ? {} : { sub_type: comp.subType }),
      ...(comp.index === undefined ? {} : { index: String(comp.index) }),
      ...(parameters === undefined ? {} : { parameters }),
    };
    return Match.value(comp.type).pipe(
      Match.withReturnType<TemplateComponent>(),
      Match.literalsExhaustive({
        header: () => ({ type: "header", ...shared }),
        body: () => ({ type: "body", ...shared }),
        button: () => ({
          type: "button",
          sub_type: comp.subType ?? "quick_reply",
          index: String(comp.index ?? 0),
          parameters: parameters ?? [],
        }),
      }),
    );
  });
};

/** Builds a WhatsApp Cloud API `sendMessage` request body from Peal's unified DM payload. */
export const buildWhatsAppMessageBody = (
  recipient: string,
  text: string,
  rich: {
    readonly attachments?: ReadonlyArray<ResolvedOutgoingAttachment>;
    readonly buttons?: ReadonlyArray<MessageButton>;
    readonly quickReplies?: ReadonlyArray<QuickReply>;
    readonly template?: MessageTemplate;
  },
): WhatsAppMessage => {
  const base = {
    messaging_product: "whatsapp",
    recipient_type: "individual" as const,
    to: recipient,
  };

  if (rich.template !== undefined) {
    const components = buildTemplateComponents(rich.template);
    return {
      ...base,
      type: "template",
      template: {
        name: rich.template.name,
        language: { code: rich.template.language, policy: "deterministic" },
        ...(components === undefined ? {} : { components }),
      },
    };
  }

  if (rich.buttons !== undefined && rich.buttons.length > 0) {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text },
        action: {
          buttons: rich.buttons.map((btn, idx) => ({
            type: "reply" as const,
            reply: {
              id: btn.type === "postback" ? btn.payload : `btn-${idx}`,
              title: btn.title,
            },
          })),
        },
      },
    };
  }

  if (rich.quickReplies !== undefined && rich.quickReplies.length > 0) {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: text.trim().length > 0 ? text : "Choose an option" },
        action: {
          button: "Options",
          sections: [
            {
              rows: rich.quickReplies.map((qr) => ({
                id: qr.payload,
                title: qr.title,
              })),
            },
          ],
        },
      },
    };
  }

  const first = rich.attachments?.[0];
  if (first !== undefined) {
    const caption = text.trim().length > 0 ? text : undefined;
    if (first.type === "image") {
      return {
        ...base,
        type: "image",
        image: { link: first.url, ...(caption === undefined ? {} : { caption }) },
      };
    }
    if (first.type === "video") {
      return {
        ...base,
        type: "video",
        video: { link: first.url, ...(caption === undefined ? {} : { caption }) },
      };
    }
    if (first.type === "audio") {
      return { ...base, type: "audio", audio: { link: first.url } };
    }
    return {
      ...base,
      type: "document",
      document: {
        link: first.url,
        ...(caption === undefined ? {} : { caption }),
        ...(first.filename === undefined ? {} : { filename: first.filename }),
      },
    };
  }

  return {
    ...base,
    type: "text",
    text: { body: text },
  };
};

const attachmentTypeFromMime = (mime: string | undefined): MessageAttachmentType => {
  if (mime === undefined) return "file";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
};

/**
 * WhatsApp Business Cloud API direct messaging inbox adapter, built on
 * `@distilled.cloud/whatsapp` routed over `PlatformHttp`.
 *
 * Inbound messages & delivery/read statuses arrive via signed webhooks
 * (`/api/platform-events/whatsapp`); `read` returns `listedWhole: false` with
 * an empty list so periodic sweeps never delete webhook-ingested conversations.
 */
export const whatsappInbox = (options?: {
  readonly apiBaseUrl?: string;
  readonly webhookVerifyToken?: Redacted.Redacted<string> | null;
}) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const apiBaseUrl = (options?.apiBaseUrl ?? defaultWhatsAppApiBaseUrl).replace(/\/+$/u, "");

    const onWhatsApp = (secret: Secret) =>
      withSdk({ credentials: WhatsAppCredentials, retry: WhatsAppRetry }, {
        accessToken: Redacted.make(secret.accessToken),
        apiVersion: DEFAULT_API_VERSION,
        apiBaseUrl,
      } as Checked<WhatsAppConfig>);

    const phoneNumberIdOf = (secret: Secret): Effect.Effect<string, InboxRefused> => {
      const id = secret.account?.id;
      return id !== undefined && id !== ""
        ? Effect.succeed(id)
        : Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" }));
    };

    const messages: MessageCalls = {
      read: () =>
        Effect.succeed({
          _tag: "Read" as const,
          listedWhole: false,
          conversations: [],
        }),
      send: ({
        secret,
        platformConversationId,
        text,
        attachments,
        buttons,
        quickReplies,
        template,
      }) =>
        Effect.gen(function* () {
          const phoneNumberId = yield* phoneNumberIdOf(secret);
          const recipient = normalizeWhatsAppRecipient(platformConversationId);
          if (recipient === "") {
            return yield* InboxRefused.make({ reason: "conversationGone" });
          }
          const body = buildWhatsAppMessageBody(recipient, text, {
            ...(attachments === undefined ? {} : { attachments }),
            ...(buttons === undefined ? {} : { buttons }),
            ...(quickReplies === undefined ? {} : { quickReplies }),
            ...(template === undefined ? {} : { template }),
          });
          return yield* sendMessage({ Phone_Number_ID: phoneNumberId, body }).pipe(
            onWhatsApp(secret),
            Effect.provideService(PlatformHttp, http),
            Effect.map((res): Sending => {
              const id = res.messages?.[0]?.id;
              return id === undefined || id === ""
                ? { _tag: "Unconfirmed", reason: "noResponse" }
                : { _tag: "Sent", platformReplyId: id, permalink: null };
            }),
            Effect.catch(mapWhatsAppSendError),
          );
        }),
      find: () => Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "interrupted" }),
      openConversation: ({ participantId, participantUsername }) => {
        const raw = (participantId ?? participantUsername ?? "").trim();
        const normalized = normalizeWhatsAppRecipient(raw);
        if (normalized.length < 7) {
          return Effect.fail(InboxRefused.make({ reason: "refused" }));
        }
        return Effect.succeed({
          platformConversationId: normalized,
          participant: {
            platformId: normalized,
            handle: `+${normalized}`,
            displayName: null,
          },
        });
      },
      react: ({ secret, platformConversationId, platformMessageId, action, emoji }) =>
        Effect.gen(function* () {
          const phoneNumberId = yield* phoneNumberIdOf(secret);
          const recipient = normalizeWhatsAppRecipient(platformConversationId);
          if (recipient === "") {
            return yield* InboxRefused.make({ reason: "conversationGone" });
          }
          yield* sendMessage({
            Phone_Number_ID: phoneNumberId,
            body: {
              messaging_product: "whatsapp",
              recipient_type: "individual",
              to: recipient,
              type: "reaction",
              reaction: {
                message_id: platformMessageId,
                emoji: action === "add" ? (emoji ?? "👍") : "",
              },
            },
          }).pipe(
            onWhatsApp(secret),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(mapWhatsAppActionError),
            Effect.asVoid,
          );
        }),
      getAttachment: ({ secret, platformMessageId, index }) =>
        Effect.gen(function* () {
          if (index !== 0) return null;
          const phoneNumberId = yield* phoneNumberIdOf(secret);
          const media = yield* getMedia({
            Media_ID: platformMessageId,
            phone_number_id: phoneNumberId,
          }).pipe(
            onWhatsApp(secret),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(mapWhatsAppActionError),
          );

          if (media.url === undefined) return null;
          return {
            index: 0,
            type: attachmentTypeFromMime(media.mime_type),
            platformAttachmentId: media.id ?? platformMessageId,
            url: media.url,
            mimeType: media.mime_type ?? null,
            filename: null,
            size: media.file_size ?? null,
          } satisfies InboundAttachment;
        }),
      follow: ({ secret }) =>
        Effect.gen(function* () {
          const wabaId = secret.account?.server;
          if (wabaId === undefined || wabaId === null || wabaId === "") return;
          yield* subscribeToWabaWebhooks({
            WABA_ID: wabaId,
            ...(options?.webhookVerifyToken !== undefined && options.webhookVerifyToken !== null
              ? { verify_token: options.webhookVerifyToken }
              : {}),
          }).pipe(
            onWhatsApp(secret),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(mapWhatsAppActionError),
            Effect.asVoid,
          );
        }),
      unfollow: ({ secret }) =>
        Effect.gen(function* () {
          const wabaId = secret.account?.server;
          if (wabaId === undefined || wabaId === null || wabaId === "") return;
          yield* unsubscribeFromWabaWebhooks({ WABA_ID: wabaId }).pipe(
            onWhatsApp(secret),
            Effect.provideService(PlatformHttp, http),
            Effect.mapError(mapWhatsAppActionError),
            Effect.asVoid,
          );
        }),
    };

    const adapter: InboxAdapter = { messages };
    return adapter;
  });

/** WhatsApp's entry in the real inbox registry when WhatsApp/Meta app settings are configured. */
export const whatsappInboxEntry = Effect.gen(function* () {
  const settings = yield* whatsappSettings.pipe(Effect.orDie);

  if (settings === null) return {};
  return {
    whatsapp: yield* whatsappInbox({
      apiBaseUrl: settings.apiBaseUrl,
      webhookVerifyToken: settings.webhookVerifyToken,
    }),
  };
});
