import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Telegram from "@distilled.cloud/telegram/telegram";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type {
  Attached,
  ChangeCall,
  File,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { bodyAs, unknownOutcome } from "../Exchange.ts";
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

/** An album's `media`, as JSON. */
const JsonText = Schema.fromJsonString(Schema.Json);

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
const kinds: ReadonlyMap<
  string,
  { readonly method: "photo" | "video" | "animation"; readonly album: "photo" | "video" | null }
> = new Map([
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
  return media === undefined
    ? Option.none()
    : Option.some({ kind: "media", ids: media.split(",").map(Number) });
};

const MessageAnswer = Schema.Struct({
  message_id: Schema.Finite,
  chat: Schema.Struct({ username: Schema.optionalKey(Schema.String) }),
});
type MessageAnswer = {
  readonly message_id: number;
  readonly chat: { readonly username?: string | undefined };
};
const AlbumAnswer = Schema.Struct({
  ok: Schema.Literal(true),
  result: Schema.NonEmptyArray(MessageAnswer),
});
const OneAnswer = Schema.Struct({ ok: Schema.Literal(true), result: MessageAnswer });
const ErrorAnswer = Schema.Struct({
  ok: Schema.Literal(false),
  error_code: Schema.Finite,
  parameters: Schema.optionalKey(
    Schema.Struct({
      retry_after: Schema.optionalKey(Schema.Finite),
      migrate_to_chat_id: Schema.optionalKey(Schema.Finite),
    }),
  ),
});

// The sign-in's reads, by what Peal uses of them. Read leniently, then with
// these: the SDK's schemas (at 4a00df6) require fields the Bot API added
// lately (`BotFullInfo`'s `has_topic_sidebar`, `ChatFullInfo`'s
// `accepted_gift_types`), which would refuse a sign-in for a field Peal
// never reads.
const BotAnswer = Schema.Struct({ id: Schema.Finite });
const ChatAnswer = Schema.Struct({
  id: Schema.Finite,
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
        Effect.fromOption(Schema.decodeUnknownOption(schema)(answer), () => ({
          _tag: "TelegramParseError" as const,
        })),
      ),
    );

/** Whether the bot may post in the chat: an administrator allowed to post in a channel; in a group, any member still allowed to send. */
const mayPost = (
  chatType: string,
  member: {
    readonly status: string;
    readonly can_post_messages?: boolean | undefined;
    readonly can_send_messages?: boolean | undefined;
  },
) => {
  if (member.status === "creator") return true;
  if (chatType === "channel")
    return member.status === "administrator" && member.can_post_messages === true;
  return (
    member.status === "administrator" ||
    member.status === "member" ||
    (member.status === "restricted" && member.can_send_messages === true)
  );
};

export const telegramAdapter = (settings: TelegramSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const api = settings.api.replace(/\/+$/u, "");

    // --- Connecting -----------------------------------------------------

    /** A step of the sign-in Telegram answered: its refusal of the token or the chat, or unavailable. */
    const signInFailure = (failure: SdkFailure, refused: (status: number) => SignInRefused) => {
      if (failure._tag === "Answered" && failure.status < 500 && failure.status !== 429) {
        return refused(failure.status);
      }
      if (failure._tag === "Answered") {
        return Unavailable.make({ code: `http${failure.status}` });
      }
      if (failure._tag === "NoAnswer") {
        return Unavailable.make({ code: failure.noAnswer.reason ?? "noAnswer" });
      }
      return Unavailable.make({ code: "unreadableAnswer" });
    };

    const connect = ({
      identifier,
      secret,
    }: {
      readonly identifier: string;
      readonly secret: string;
    }) =>
      Effect.gen(function* () {
        const token = secret.trim();
        const asked = identifier.trim();
        if (!isBotToken(token)) return yield* SignInRefused.make({ reason: "credentialsRefused" });
        if (!chatPattern.test(asked)) return yield* SignInRefused.make({ reason: "chatNotFound" });
        const bot = yield* Telegram.getMe({}).pipe(
          readOwn(BotAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) =>
            signInFailure(failure, () => SignInRefused.make({ reason: "credentialsRefused" })),
          ),
        );
        const chat = yield* Telegram.getChat({ chat_id: asked }).pipe(
          readOwn(ChatAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) =>
            signInFailure(failure, (status) =>
              SignInRefused.make({
                reason: status === 401 ? "credentialsRefused" : "chatNotFound",
              }),
            ),
          ),
        );
        if (chat.type === "private")
          return yield* SignInRefused.make({ reason: "chatKindNotSupported" });
        const member = yield* Telegram.getChatMember({ chat_id: chat.id, user_id: bot.id }).pipe(
          readOwn(MemberAnswer),
          onBot(http, api, token),
          Effect.mapError((failure) =>
            signInFailure(failure, () => SignInRefused.make({ reason: "cannotPost" })),
          ),
        );
        if (!mayPost(chat.type, member)) return yield* SignInRefused.make({ reason: "cannotPost" });

        const title = chat.title === undefined || chat.title.trim() === "" ? null : chat.title;
        const reached: Reached = {
          platformAccountId: String(chat.id),
          handle: chat.username === undefined ? (title ?? String(chat.id)) : `@${chat.username}`,
          displayName: title,
          avatarUrl: null,
          secret: {
            accessToken: token,
            refreshToken: null,
            account: { id: String(chat.id), server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes: [],
        };
        return reached;
      });

    // --- Publishing -----------------------------------------------------

    const chatOf = (call: { readonly grant: PublishCall["grant"] }) =>
      call.grant.secret.account?.id === undefined || call.grant.secret.account.id === ""
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(call.grant.secret.account.id);

    /** What every send takes: silence, and the message it replies to (the first of the part before). */
    const commonOf = (call: PublishCall) => {
      const options = call.options?.platform === "telegram" ? call.options : undefined;
      const parent = call.replyTo === null ? Option.none() : sentOf(call.replyTo.parent);
      return {
        ...(options?.silent === true ? { disable_notification: true } : {}),
        ...(Option.isSome(parent) && parent.value.ids[0] !== undefined
          ? { reply_parameters: { message_id: parent.value.ids[0] } }
          : {}),
      };
    };

    const live = (id: string, first: MessageAnswer): Outcome => ({
      _tag: "Live",
      platformPostId: id,
      permalink:
        first.chat.username === undefined
          ? null
          : `https://t.me/${first.chat.username}/${first.message_id}`,
    });

    const caption = (text: string) => (text.trim() === "" ? {} : { caption: text });

    const videoFacts = (file: File) => ({
      supports_streaming: true,
      ...(file.metadata.width === null ? {} : { width: file.metadata.width }),
      ...(file.metadata.height === null ? {} : { height: file.metadata.height }),
      ...(file.metadata.durationMs === null
        ? {}
        : { duration: Math.round(file.metadata.durationMs / 1000) }),
    });

    const asFile = (file: File, bytes: Uint8Array) =>
      new globalThis.File([new Uint8Array(bytes)], file.fileName, { type: file.contentType });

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

    /** A photo, through the SDK's form: an image is read whole (the Bot API takes 10 MB of one at most). */
    const sendPhoto = (call: PublishCall, chatId: string, file: File, bytes: Uint8Array) =>
      Telegram.sendPhoto({
        chat_id: chatId,
        ...caption(call.text),
        ...commonOf(call),
        photo: asFile(file, bytes),
      }).pipe(
        onBot(http, api, call.grant.secret.accessToken, upload),
        Effect.map((message) => live(`m:${message.message_id}`, message)),
        Effect.catch(sendFailure),
      );

    /**
     * A send with files, hand-written as a multipart form of its own over
     * `PlatformHttp`, the token in its path as the Bot API asks: the files
     * streamed into the form, a chunk in memory at a time, never a video
     * read whole (the SDK's form takes a file's bytes, and cannot upload
     * the files an album's items name, `attach://<field>`). One request:
     * the step that makes the post visible. Answers the 200 to read, or
     * the outcome of any other answer.
     */
    const sendStreamed = (
      call: PublishCall,
      method: "sendVideo" | "sendAnimation" | "sendMediaGroup",
      fields: Readonly<Record<string, Schema.Json | undefined>>,
      parts: ReadonlyArray<{ readonly name: string; readonly file: File }>,
    ) =>
      Effect.gen(function* () {
        const form = streamedForm(
          Object.entries(fields).map(([name, value]) => ({
            name,
            value: Predicate.isString(value) ? value : JSON.stringify(value),
          })),
          parts.map(({ name, file }) => ({
            name,
            fileName: file.fileName,
            contentType: file.contentType,
            upload: streamOf(files, file),
          })),
        );
        const answer = yield* http
          .send({
            url: new URL(`${api}/bot${call.grant.secret.accessToken}/${method}`),
            method: "POST",
            headers: { "content-type": form.contentType, accept: "application/json" },
            body: null,
            stream: form.upload,
            timeout: upload.timeout,
          })
          .pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer)
          return { _tag: "Ended" as const, outcome: yield* unknownOutcome(answer) };
        if (answer.status === 200) return { _tag: "Answered" as const, answer };
        const refused = bodyAs(ErrorAnswer)(answer);
        const outcome = yield* sendFailure(
          Option.isNone(refused)
            ? {
                _tag: "Answered",
                status: answer.status >= 500 ? answer.status : 502,
                code: null,
                body: undefined,
                retryAfterMillis: null,
              }
            : {
                _tag: "Answered",
                status: refused.value.error_code,
                code: null,
                body: refused.value,
                retryAfterMillis:
                  refused.value.parameters?.retry_after === undefined
                    ? null
                    : refused.value.parameters.retry_after * 1000,
              },
        );

        return { _tag: "Ended" as const, outcome };
      });

    /** One video or GIF, streamed into its request. */
    const sendOne = (call: PublishCall, chatId: string, file: File) =>
      Effect.gen(function* () {
        const method = kinds.get(file.contentType)?.method;
        if (method !== "video" && method !== "animation")
          return yield* MediaRefused.make({ code: "unsupportedType" });
        const sent = yield* sendStreamed(
          call,
          method === "video" ? "sendVideo" : "sendAnimation",
          {
            chat_id: chatId,
            ...caption(call.text),
            ...commonOf(call),
            ...(method === "video" ? videoFacts(file) : {}),
          },
          [{ name: method, file }],
        );

        if (sent._tag === "Ended") return sent.outcome;
        const message = bodyAs(OneAnswer)(sent.answer);
        if (Option.isNone(message))
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        return live(`m:${message.value.result.message_id}`, message.value.result);
      });

    /** An album: two to ten photos and videos in one request, streamed (an album may hold ten videos). */
    const sendAlbum = (
      call: PublishCall,
      chatId: string,
      held: ReadonlyArray<{ readonly file: File }>,
    ) =>
      Effect.gen(function* () {
        const items: Array<Schema.JsonObject> = [];
        for (const [index, { file }] of held.entries()) {
          const type = kinds.get(file.contentType)?.album ?? null;
          if (type === null) return yield* MediaRefused.make({ code: "unsupportedType" });
          items.push({
            type,
            media: `attach://file${index}`,
            ...(type === "video" ? videoFacts(file) : {}),
            ...(index === 0 ? caption(call.text) : {}),
          });
        }
        const sent = yield* sendStreamed(
          call,
          "sendMediaGroup",
          {
            chat_id: chatId,
            media: yield* Schema.encodeEffect(JsonText)(items).pipe(Effect.orDie),
            ...commonOf(call),
          },
          held.map(({ file }, index) => ({ name: `file${index}`, file })),
        );

        if (sent._tag === "Ended") return sent.outcome;
        const album = bodyAs(AlbumAnswer)(sent.answer);
        if (Option.isNone(album))
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        const [first] = album.value.result;
        return live(
          `m:${album.value.result.map((message) => message.message_id).join(",")}`,
          first,
        );
      });

    const delivered = (call: PublishCall, attached: Attached) =>
      Effect.gen(function* () {
        const file = yield* files.deliver({
          workspaceId: call.workspaceId,
          assetId: attached.assetId,
        });
        if (!kinds.has(file.contentType))
          return yield* MediaRefused.make({ code: "unsupportedType" });

        return { file };
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const chatId = yield* chatOf(call);
        const held = yield* Effect.forEach(call.media, (attached) => delivered(call, attached), {
          concurrency: 1,
        });
        return yield* Effect.scoped(
          Effect.gen(function* () {
            // One of the process's upload slots for the request when a file is large: it reads them one after another.
            const largest = held.reduce<File | undefined>(
              (found, { file }) =>
                found === undefined || file.byteSize > found.byteSize ? file : found,
              undefined,
            );
            if (largest !== undefined) yield* files.hold(largest);
            const [only] = held;
            // One photo goes through the SDK's form, read before the note (10 MB at most, the Bot API's bound for one).
            const photo =
              held.length === 1 &&
              only !== undefined &&
              kinds.get(only.file.contentType)?.method === "photo"
                ? only.file
                : null;
            const bytes = photo === null ? null : yield* files.bytes(photo);
            // The send that makes the post visible goes next: noted first, or nothing is sent.
            yield* notes.note(call.idempotencyKey, "send");
            if (held.length === 0) return yield* sendText(call, chatId);
            if (photo !== null && bytes !== null)
              return yield* sendPhoto(call, chatId, photo, bytes);
            if (held.length === 1 && only !== undefined)
              return yield* sendOne(call, chatId, only.file);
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
        Option.isNone(note)
          ? publish(call)
          : Effect.succeed<Outcome>({ _tag: "Unknown", reason: "noResponse" }),
      );

    // --- Changing -------------------------------------------------------

    const sentIn = (call: ChangeCall) =>
      Effect.gen(function* () {
        const chatId = yield* chatOf(call);
        const sent = sentOf(call.platformPostId);
        if (Option.isNone(sent)) return yield* ContentRefused.make({ code: "invalidPlatformId" });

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
          sent.kind === "text"
            ? Telegram.editMessageText({ ...target, text: call.text })
            : Telegram.editMessageCaption({ ...target, caption: call.text });
        yield* changed.pipe(
          onBot(http, api, call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.catch((failure) => {
            if (failure._tag === "Answered" && failure.status === 400) {
              return call.resumed
                ? Effect.void
                : Effect.fail(ContentRefused.make({ code: "editRefusedOrSame" }));
            }
            return Effect.fail(plainFailure(failure));
          }),
        );
      });

    const pin = (call: ChangeCall) =>
      Effect.gen(function* () {
        const { chatId, sent } = yield* sentIn(call);
        yield* Telegram.pinChatMessage({
          chat_id: chatId,
          message_id: sent.ids[0] ?? 0,
          disable_notification: true,
        }).pipe(
          onBot(http, api, call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.mapError(plainFailure),
        );
      });

    const unpin = (call: ChangeCall) =>
      Effect.gen(function* () {
        const { chatId, sent } = yield* sentIn(call);
        yield* Telegram.unpinChatMessage({
          chat_id: chatId,
          message_id: sent.ids[0] ?? 0,
        }).pipe(
          onBot(http, api, call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.mapError(plainFailure),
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
      pin,
      unpin,
    };
    return adapter;
  });
