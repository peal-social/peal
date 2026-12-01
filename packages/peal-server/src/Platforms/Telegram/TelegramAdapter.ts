import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Telegram from "@distilled.cloud/telegram/telegram";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Attached, ChangeCall, File, Outcome, PlatformAdapter, PublishCall, Reached } from "../Adapter.ts";
import { bodyAs, unknownOutcome } from "../Exchange.ts";
import { CallNotes } from "../CallNotes.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { streamedForm } from "../Multipart.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { SdkFailure } from "../SdkFailure.ts";
import { isBotToken, onBot, plainFailure, sendFailure } from "./Bot.ts";

// Telegram: a channel or a group, posted to by the member's own bot (Bot
// API, core.telegram.org/bots/api). The member gives the bot's token and
// the chat (`@name` or its id); Peal checks, before keeping anything, that
// the bot may post there. One request a part, by what it holds: a text
// with `sendMessage` (plain text, no `parse_mode`); one photo, video or GIF
// with `sendPhoto`, `sendVideo`, `sendAnimation`; two to ten photos and
// videos as an album (`sendMediaGroup`), the text the first one's
// caption. Every file is uploaded in the request, never handed by address.
// A later part replies to the part before it (`reply_parameters`).
//
// Telegram keeps no idempotency key and lists no chat's messages: a send
// that may have gone out is `Unknown`, never sent again, and `resume`
// answers `Unknown`. The token is in every address's path: nothing here
// ever keeps an address, and every failure is a refusal of its own.
//
// From the old server's `publishing/infrastructure/platforms/telegram/`
// and `channels/infrastructure/platforms/telegram/telegram-chat-verifier.ts`.

/** What the adapter needs: where the Bot API is (`TELEGRAM_API_URL`, Telegram's by default). */
export interface TelegramSettings {
  readonly api: string;
}

// A chat as a member names it: a public name (5 to 32 letters, digits and
// underscores, after `@`), or its id.
const chatPattern = /^(?:@[A-Za-z]\w{3,31}|-?\d{1,20})$/u;

// How a file goes out alone, and in an album.
const kinds: ReadonlyMap<string, { readonly method: "photo" | "video" | "animation"; readonly album: "photo" | "video" | null }> = new Map([
  ["image/jpeg", { method: "photo", album: "photo" }],
  ["image/png", { method: "photo", album: "photo" }],
  ["image/gif", { method: "animation", album: null }],
  ["video/mp4", { method: "video", album: "video" }],
]);

// The post id says what was sent: `t:<id>` a text, `m:<ids>` files, every message of an album.
const textPattern = /^t:(?<id>\d{1,15})$/u;
const mediaPattern = /^m:(?<ids>\d{1,15}(?:,\d{1,15}){0,9})$/u;

type Sent = { readonly kind: "text" | "media"; readonly ids: ReadonlyArray<number> };

/** The messages a post id names, if it is one of Peal's. */
export const sentOf = (platformPostId: string): Option.Option<Sent> => {
  const text = textPattern.exec(platformPostId)?.groups?.["id"];
  if (text !== undefined) return Option.some({ kind: "text", ids: [Number(text)] });
  const media = mediaPattern.exec(platformPostId)?.groups?.["ids"];
  return media === undefined ? Option.none() : Option.some({ kind: "media", ids: media.split(",").map(Number) });
};

const MessageAnswer = Schema.Struct({
  message_id: Schema.Number,
  chat: Schema.Struct({ username: Schema.optionalKey(Schema.String) }),
});
type MessageAnswer = { readonly message_id: number; readonly chat: { readonly username?: string | undefined } };
const AlbumAnswer = Schema.Struct({ ok: Schema.Literal(true), result: Schema.NonEmptyArray(MessageAnswer) });
const ErrorAnswer = Schema.Struct({
  ok: Schema.Literal(false),
  error_code: Schema.Number,
  parameters: Schema.optionalKey(
    Schema.Struct({ retry_after: Schema.optionalKey(Schema.Number), migrate_to_chat_id: Schema.optionalKey(Schema.Number) }),
  ),
});

// The sign-in's reads, by what Peal uses of them. Read leniently, then with
// these: the SDK's schemas (at 4a00df6) require fields the Bot API added
// lately (`BotFullInfo`'s `has_topic_sidebar`, `ChatFullInfo`'s
// `accepted_gift_types`), which would refuse a sign-in for a field Peal
// never reads.
const BotAnswer = Schema.Struct({ id: Schema.Number });
const ChatAnswer = Schema.Struct({
  id: Schema.Number,
  type: Schema.String,
  title: Schema.optionalKey(Schema.String),
  username: Schema.optionalKey(Schema.String),
});
const MemberAnswer = Schema.Struct({
  status: Schema.String,
  can_post_messages: Schema.optionalKey(Schema.Boolean),
  can_send_messages: Schema.optionalKey(Schema.Boolean),
});

/** A read made leniently, its answer then read with `schema`: a 2xx in another shape is the SDK's parse error, as strict reads are. */
const readOwn =
  <A>(schema: Schema.Codec<A, unknown>) =>
  <E, R>(call: Effect.Effect<unknown, E, R>) =>
    call.pipe(
      Effect.provide(ResponseValidation.lenient),
      Effect.flatMap((answer) =>
        Option.match(Schema.decodeUnknownOption(schema)(answer), {
          onNone: () => Effect.fail({ _tag: "TelegramParseError" as const }),
          onSome: Effect.succeed,
        }),
      ),
    );

/** Whether the bot may post in the chat: an administrator allowed to post in a channel; in a group, any member still allowed to send. */
const mayPost = (chatType: string, member: { readonly status: string; readonly can_post_messages?: boolean | undefined; readonly can_send_messages?: boolean | undefined }) => {
  if (member.status === "creator") return true;
  if (chatType === "channel") return member.status === "administrator" && member.can_post_messages === true;
  return member.status === "administrator" || member.status === "member" || (member.status === "restricted" && member.can_send_messages === true);
};

export const telegramAdapter = (settings: TelegramSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const api = settings.api.replace(/\/+$/u, "");

    // --- Connecting -----------------------------------------------------

    /** A step of the sign-in Telegram answered: its refusal of the token or the chat, or unavailable. */
    const signInFailure = (failure: SdkFailure, refused: (status: number) => SignInRefused) =>
      failure._tag === "Answered" && failure.status < 500 && failure.status !== 429
        ? refused(failure.status)
        : new Unavailable({ code: failure._tag === "Answered" ? `http${failure.status}` : failure._tag === "NoAnswer" ? (failure.noAnswer.reason ?? "noAnswer") : "unreadableAnswer" });

    const connect = ({ identifier, secret }: { readonly identifier: string; readonly secret: string }) =>
      Effect.gen(function* () {
        const token = secret.trim();
        const asked = identifier.trim();
        if (!isBotToken(token)) return yield* new SignInRefused({ reason: "credentialsRefused" });
        if (!chatPattern.test(asked)) return yield* new SignInRefused({ reason: "chatNotFound" });
        const bot = yield* Telegram.getMe({}).pipe(
          readOwn(BotAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) => signInFailure(failure, () => new SignInRefused({ reason: "credentialsRefused" }))),
        );
        const chat = yield* Telegram.getChat({ chat_id: asked }).pipe(
          readOwn(ChatAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) =>
            signInFailure(failure, (status) => new SignInRefused({ reason: status === 401 ? "credentialsRefused" : "chatNotFound" })),
          ),
        );
        if (chat.type === "private") return yield* new SignInRefused({ reason: "chatKindNotSupported" });
        const member = yield* Telegram.getChatMember({ chat_id: chat.id, user_id: bot.id }).pipe(
          readOwn(MemberAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) => signInFailure(failure, () => new SignInRefused({ reason: "cannotPost" }))),
        );
        if (!mayPost(chat.type, member)) return yield* new SignInRefused({ reason: "cannotPost" });
        const title = chat.title === undefined || chat.title.trim() === "" ? null : chat.title;
        const reached: Reached = {
          platformAccountId: String(chat.id),
          handle: chat.username === undefined ? (title ?? String(chat.id)) : `@${chat.username}`,
          displayName: title,
          avatarUrl: null,
          secret: { accessToken: token, refreshToken: null, account: { id: String(chat.id), server: null } },
          lifetime: { _tag: "Lasting" },
          scopes: [],
        };
        return reached;
      });

    // --- Publishing -----------------------------------------------------

    const chatOf = (call: { readonly grant: PublishCall["grant"] }) =>
      call.grant.secret.account?.id === undefined || call.grant.secret.account.id === ""
        ? Effect.fail(new TokenRefused())
        : Effect.succeed(call.grant.secret.account.id);

    /** What every send takes: silence, and the message it replies to (the first of the part before). */
    const commonOf = (call: PublishCall) => {
      const options = call.options?.platform === "telegram" ? call.options : undefined;
      const parent = call.replyTo === null ? Option.none() : sentOf(call.replyTo.parent);
      return {
        ...(options?.silent === true ? { disable_notification: true } : {}),
        ...(Option.isSome(parent) && parent.value.ids[0] !== undefined ? { reply_parameters: { message_id: parent.value.ids[0] } } : {}),
      };
    };

    const live = (id: string, first: MessageAnswer): Outcome => ({
      _tag: "Live",
      platformPostId: id,
      permalink: first.chat.username === undefined ? null : `https://t.me/${first.chat.username}/${first.message_id}`,
    });

    const caption = (text: string) => (text.trim() === "" ? {} : { caption: text });

    const videoFacts = (file: File) => ({
      supports_streaming: true,
      ...(file.metadata.width === null ? {} : { width: file.metadata.width }),
      ...(file.metadata.height === null ? {} : { height: file.metadata.height }),
      ...(file.metadata.durationMs === null ? {} : { duration: Math.round(file.metadata.durationMs / 1000) }),
    });

    const asFile = (file: File, bytes: Uint8Array) => new globalThis.File([new Uint8Array(bytes)], file.fileName, { type: file.contentType });

    // Uploads take longer than the API's calls.
    const upload = { timeout: "5 minutes" } as const;

    const sendText = (call: PublishCall, chatId: string) => {
      const options = call.options?.platform === "telegram" ? call.options : undefined;
      return Telegram.sendMessage({
        chat_id: chatId,
        text: call.text,
        ...commonOf(call),
        ...(options?.linkPreview === false ? { link_preview_options: { is_disabled: true } } : {}),
      }).pipe(
        onBot(http, api, call.grant.secret.accessToken),
        Effect.map((message) => live(`t:${message.message_id}`, message)),
        Effect.catch(sendFailure),
      );
    };

    const sendOne = (call: PublishCall, chatId: string, file: File, bytes: Uint8Array) => {
      const kind = kinds.get(file.contentType);
      const fields = { chat_id: chatId, ...caption(call.text), ...commonOf(call) };
      const sent =
        kind?.method === "photo"
          ? Telegram.sendPhoto({ ...fields, photo: asFile(file, bytes) })
          : kind?.method === "video"
            ? Telegram.sendVideo({ ...fields, ...videoFacts(file), video: asFile(file, bytes) })
            : kind?.method === "animation"
              ? Telegram.sendAnimation({ ...fields, animation: asFile(file, bytes) })
              : undefined;
      if (sent === undefined) return Effect.fail(new MediaRefused({ code: "unsupportedType" }));
      return sent.pipe(
        onBot(http, api, call.grant.secret.accessToken, upload),
        Effect.map((message) => live(`m:${message.message_id}`, message)),
        Effect.catch(sendFailure),
      );
    };

    /**
     * An album, hand-written: the SDK cannot upload the files an album's
     * items name (`attach://<field>`), so the request is a multipart form
     * of its own over `PlatformHttp`, the token in its path as the Bot API
     * asks. One request: the step that makes the post visible.
     */
    const sendAlbum = (call: PublishCall, chatId: string, held: ReadonlyArray<{ readonly file: File }>) =>
      Effect.gen(function* () {
        const items: Array<Record<string, unknown>> = [];
        for (const [index, { file }] of held.entries()) {
          const type = kinds.get(file.contentType)?.album ?? null;
          if (type === null) return yield* new MediaRefused({ code: "unsupportedType" });
          items.push({
            type,
            media: `attach://file${index}`,
            ...(type === "video" ? videoFacts(file) : {}),
            ...(index === 0 ? caption(call.text) : {}),
          });
        }
        const common = commonOf(call);
        // The files streamed into the form, a chunk in memory at a time: an album may hold ten videos.
        const form = streamedForm(
          [
            { name: "chat_id", value: chatId },
            { name: "media", value: JSON.stringify(items) },
            ...Object.entries(common).map(([name, value]) => ({ name, value: typeof value === "string" ? value : JSON.stringify(value) })),
          ],
          held.map(({ file }, index) => ({ name: `file${index}`, fileName: file.fileName, contentType: file.contentType, upload: streamOf(files, file) })),
        );
        const answer = yield* http
          .send({
            url: new URL(`${api}/bot${call.grant.secret.accessToken}/sendMediaGroup`),
            method: "POST",
            headers: { "content-type": form.contentType, accept: "application/json" },
            body: null,
            stream: form.upload,
            timeout: upload.timeout,
          })
          .pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) return yield* unknownOutcome(answer);
        if (answer.status === 200) {
          const album = bodyAs(AlbumAnswer)(answer);
          if (Option.isNone(album)) return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
          const [first] = album.value.result;
          return live(`m:${album.value.result.map((message) => message.message_id).join(",")}`, first);
        }
        const refused = bodyAs(ErrorAnswer)(answer);
        return yield* sendFailure(
          Option.isNone(refused)
            ? { _tag: "Answered", status: answer.status >= 500 ? answer.status : 502, code: null, body: undefined, retryAfterMillis: null }
            : {
                _tag: "Answered",
                status: refused.value.error_code,
                code: null,
                body: refused.value,
                retryAfterMillis: refused.value.parameters?.retry_after === undefined ? null : refused.value.parameters.retry_after * 1000,
              },
        );
      });

    const delivered = (call: PublishCall, attached: Attached) =>
      Effect.gen(function* () {
        const file = yield* files.deliver({ workspaceId: call.workspaceId, assetId: attached.assetId });
        if (!kinds.has(file.contentType)) return yield* new MediaRefused({ code: "unsupportedType" });
        return { file };
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const chatId = yield* chatOf(call);
        const held = yield* Effect.forEach(call.media, (attached) => delivered(call, attached));
        return yield* Effect.scoped(
          Effect.gen(function* () {
            // One of the process's upload slots for the request when a file is large: it reads them one after another.
            const largest = held.reduce<File | undefined>((found, { file }) => (found === undefined || file.byteSize > found.byteSize ? file : found), undefined);
            if (largest !== undefined) yield* files.hold(largest);
            const [only] = held;
            // One file goes through the SDK's form, read before the note (50 MB at most, the Bot API's bound).
            const bytes = held.length === 1 && only !== undefined ? yield* files.bytes(only.file) : null;
            // The send that makes the post visible goes next: noted first, or nothing is sent.
            yield* notes.note(call.idempotencyKey, "send");
            if (held.length === 0) return yield* sendText(call, chatId);
            if (only !== undefined && bytes !== null) return yield* sendOne(call, chatId, only.file, bytes);
            return yield* sendAlbum(call, chatId, held);
          }),
        );
      });

    /**
     * What became of a call never seen to end. The send that makes the post
     * visible is noted under the call's key before it goes (`CallNotes`):
     * without a note nothing visible left, and the call is made now; with
     * one it may have, and the platform keeps no key and lists no message,
     * so it is unknown, never sent again.
     */
    const resume = (call: PublishCall) =>
      Effect.flatMap(notes.read(call.idempotencyKey), (note) =>
        Option.isNone(note) ? publish(call) : Effect.succeed<Outcome>({ _tag: "Unknown", reason: "noResponse" }),
      );

    // --- Changing -------------------------------------------------------

    const sentIn = (call: ChangeCall) =>
      Effect.gen(function* () {
        const chatId = yield* chatOf(call);
        const sent = sentOf(call.platformPostId);
        if (Option.isNone(sent)) return yield* new ContentRefused({ code: "invalidPlatformId" });
        return { chatId, sent: sent.value };
      });

    /**
     * Deletes every message of a post, an album's included, with one
     * `deleteMessages`, which skips one gone already: Telegram cannot say
     * which were, so nothing is told gone. A message older than 48 hours
     * is refused with a 400 (`telegram400`). Safe to make again.
     */
    const remove = (call: ChangeCall) =>
      Effect.gen(function* () {
        const { chatId, sent } = yield* sentIn(call);
        yield* Telegram.deleteMessages({ chat_id: chatId, message_ids: [...sent.ids] }).pipe(
          onBot(http, api, call.grant.secret.accessToken),
          Effect.mapError(plainFailure),
        );
        return { alreadyGone: false };
      });

    /**
     * Replaces a post's text: `editMessageText` for a text, the caption of
     * its first message for one with files. A message gone and the same
     * text again both answer a 400 no field tells apart: on a call made
     * again it is the edit already applied; otherwise `editRefusedOrSame`.
     */
    const edit = (call: ChangeCall & { readonly text: string }) =>
      Effect.gen(function* () {
        const { chatId, sent } = yield* sentIn(call);
        const target = { chat_id: chatId, message_id: sent.ids[0] ?? 0 };
        const changed =
          sent.kind === "text" ? Telegram.editMessageText({ ...target, text: call.text }) : Telegram.editMessageCaption({ ...target, caption: call.text });
        yield* changed.pipe(
          onBot(http, api, call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.catch((failure) => {
            if (failure._tag === "Answered" && failure.status === 400) {
              return call.resumed ? Effect.void : Effect.fail(new ContentRefused({ code: "editRefusedOrSame" }));
            }
            return Effect.fail(plainFailure(failure));
          }),
        );
      });

    const adapter: PlatformAdapter = {
      platform: "telegram",
      capabilities: { server: false, threads: true, maxMedia: 10, lookUp: false },
      signIn: { _tag: "Secret", connect },
      publish,
      resume,
      remove,
      edit,
    };
    return adapter;
  });

