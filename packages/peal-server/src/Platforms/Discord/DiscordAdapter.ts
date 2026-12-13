import * as Discord from "@distilled.cloud/discord/discord";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type {
  CallRefusal,
  ChangeCall,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { bodyAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { streamedForm } from "../Multipart.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { SdkFailure } from "../SdkFailure.ts";
import {
  codeOf,
  codes,
  onWebhook,
  refusalOf,
  secretOf,
  userAgent,
  type Webhook,
  webhookOfAddress,
  webhookOfSecret,
} from "./Webhook.ts";

/** A message's `payload_json`, as JSON. */
const JsonText = Schema.fromJsonString(Schema.Json);

// Discord: a channel, posted to through its incoming webhook. The member
// pastes the webhook's address; Peal reads the webhook on Discord's API
// before keeping anything (an incoming one, of a guild's channel). Each
// part is one Execute Webhook, `wait=true` ("a message that is not saved
// does not return an error" otherwise): JSON through the SDK for a text,
// a multipart form written here for files (the SDK sends none on a
// webhook), each file's alt text its attachment's `description`.
// `allowed_mentions` always goes, so the text notifies nobody unless the
// options say so. The first part opens a forum post when the options name
// one (`thread_name`); a later part goes into the thread the first opened
// (`thread_id`). The post id names the webhook that sent it, as only that
// webhook edits or deletes it.
//
// Discord keeps no key for a webhook and lists none of its messages: a
// call that may have gone out is `Unknown`, never sent again, and
// `resume` answers `Unknown`. The webhook's token is in every address's
// path: nothing here keeps one. A webhook is never renewed: Discord's
// refusal of it asks the member to connect the channel again.
//
// From the old server's `publishing/infrastructure/platforms/discord/` and
// `channels/infrastructure/platforms/discord/discord-webhook-verifier.ts`.

/** What the adapter needs: where Discord's API is (`DISCORD_API_URL`, version 10 on `discord.com` by default). */
export interface DiscordSettings {
  readonly api: string;
}

const incoming = 1;

// A post id: `<webhook>/<channel>/<message>`, and `/thread` for one in a thread.
const postIdPattern =
  /^(?<webhook>\d{1,20})\/(?<channel>\d{1,20})\/(?<message>\d{1,20})(?<thread>\/thread)?$/u;

interface PostId {
  readonly webhookId: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly inThread: boolean;
}

/** The message a post id names, if it is one of Peal's. */
export const postIdOf = (id: string): Option.Option<PostId> => {
  const groups = postIdPattern.exec(id)?.groups;
  const webhookId = groups?.["webhook"];
  const channelId = groups?.["channel"];
  const messageId = groups?.["message"];
  return webhookId === undefined || channelId === undefined || messageId === undefined
    ? Option.none()
    : Option.some({ webhookId, channelId, messageId, inThread: groups?.["thread"] !== undefined });
};

const postIdText = (id: PostId) =>
  `${id.webhookId}/${id.channelId}/${id.messageId}${id.inThread ? "/thread" : ""}`;

// "SUPPRESS_EMBEDS: 1 << 2", "SUPPRESS_NOTIFICATIONS: 1 << 12".
const suppressEmbeds = 4;
const suppressNotifications = 4096;

const Sent = Schema.Struct({ id: Schema.String, channel_id: Schema.String });

export const discordAdapter = (settings: DiscordSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const api = settings.api.replace(/\/+$/u, "");

    // --- Connecting -----------------------------------------------------

    const connect = ({ secret }: { readonly identifier: string; readonly secret: string }) =>
      Effect.gen(function* () {
        const webhook = webhookOfAddress(secret);
        if (Option.isNone(webhook)) return yield* SignInRefused.make({ reason: "notAWebhook" });
        const found = yield* Discord.getWebhookByToken({
          webhook_id: webhook.value.id,
          webhook_token: webhook.value.token,
        }).pipe(
          onWebhook(http, api),
          Effect.mapError((failure) => {
            if (failure._tag === "Answered" && (failure.status === 401 || failure.status === 404)) {
              const code = codeOf(failure);
              if (code === codes.unknownWebhook || code === codes.invalidWebhookToken)
                return SignInRefused.make({ reason: "webhookNotFound" });
            }
            let code = "unreadableAnswer";
            if (failure._tag === "Answered") {
              code = `http${failure.status}`;
            } else if (failure._tag === "NoAnswer") {
              code = failure.noAnswer.reason ?? "noAnswer";
            }
            return Unavailable.make({ code });
          }),
        );
        const guild = "guild_id" in found ? found.guild_id : null;
        if (
          found.type !== incoming ||
          guild === null ||
          guild === undefined ||
          found.channel_id === null
        ) {
          return yield* SignInRefused.make({ reason: "webhookKindNotSupported" });
        }

        const name = found.name.trim() === "" ? null : found.name;
        const accountId = `${guild}/${found.channel_id}`;
        const reached: Reached = {
          platformAccountId: accountId,
          handle: name ?? `#${found.channel_id}`,
          displayName: name,
          avatarUrl: null,
          secret: {
            accessToken: secretOf(webhook.value),
            refreshToken: null,
            account: { id: accountId, server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes: [],
        };
        return reached;
      });

    // --- Publishing -----------------------------------------------------

    const webhookOf = (call: { readonly grant: PublishCall["grant"] }) =>
      Effect.fromOption(webhookOfSecret(call.grant.secret.accessToken), () => TokenRefused.make());

    const guildOf = (call: PublishCall) => call.grant.secret.account?.id.split("/")[0] ?? "";

    /** A failed send: no answer, a 5xx or an answer that is not Discord's may follow a message sent. */
    const sendFailure = (failure: SdkFailure): Effect.Effect<Outcome, CallRefusal> =>
      Match.value(failure).pipe(
        Match.withReturnType<Effect.Effect<Outcome, CallRefusal>>(),
        Match.tagsExhaustive({
          NoAnswer: (failed) => unknownOutcome(failed.noAnswer),
          Unreadable: () =>
            Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" }),
          Answered: (failed) => {
            const refusal = refusalOf(failed);
            return refusal === null
              ? Effect.succeed<Outcome>({ _tag: "Unknown", reason: "noResponse" })
              : Effect.fail(refusal);
          },
        }),
      );

    /** A failed change, safe to make again: unavailable, or Discord's refusal. */
    const changeFailure = (failure: SdkFailure) =>
      Match.valueTags(failure, {
        NoAnswer: (failed) => unanswered(failed.noAnswer),
        Unreadable: () => Unavailable.make({ code: "unreadableAnswer" }),
        Answered: (failed) =>
          refusalOf(failed) ?? Unavailable.make({ code: `http${failed.status}` }),
      });

    const payloadOf = (call: PublishCall) => {
      const options = call.options?.platform === "discord" ? call.options : undefined;
      const flags =
        (options?.silent === true ? suppressNotifications : 0) +
        (options?.suppressEmbeds === true ? suppressEmbeds : 0);
      const threadName = call.replyTo === null ? options?.threadName : undefined;
      return {
        allowed_mentions: {
          parse:
            options?.mentions === true ? (["users", "roles", "everyone"] as const) : ([] as const),
        },
        ...(call.text.trim() === "" ? {} : { content: call.text }),
        ...(flags === 0 ? {} : { flags }),
        ...(threadName === undefined ? {} : { thread_name: threadName }),
      };
    };

    // The thread a later part goes into: the one the first part opened, as its post id says; never guessed.
    const threadOf = (call: PublishCall): string | null => {
      if (call.replyTo === null) return null;
      const root = postIdOf(call.replyTo.root);
      return Option.isSome(root) && root.value.inThread ? root.value.channelId : null;
    };

    const live = (
      call: PublishCall,
      webhook: Webhook,
      inThread: boolean,
      sent: { readonly id: string; readonly channel_id: string },
    ): Outcome => ({
      _tag: "Live",
      platformPostId: postIdText({
        webhookId: webhook.id,
        channelId: sent.channel_id,
        messageId: sent.id,
        inThread,
      }),
      permalink: `https://discord.com/channels/${guildOf(call)}/${sent.channel_id}/${sent.id}`,
    });

    /** Files: one multipart Execute Webhook, written here. The step that makes the post visible. */
    const sendFiles = (
      call: PublishCall,
      webhook: Webhook,
      payload: ReturnType<typeof payloadOf>,
      thread: string | null,
      inThread: boolean,
    ) =>
      Effect.gen(function* () {
        const held = yield* Effect.forEach(
          call.media,
          (attached) =>
            Effect.map(
              files.deliver({ workspaceId: call.workspaceId, assetId: attached.assetId }),
              (file) => ({ file, altText: attached.altText }),
            ),
          { concurrency: 1 },
        );
        // One of the process's upload slots for the request when a file is large, taken before the note and the request.
        const largest = held.reduce<(typeof held)[number]["file"] | undefined>(
          (found, { file }) =>
            found === undefined || file.byteSize > found.byteSize ? file : found,
          undefined,
        );
        if (largest !== undefined) yield* files.hold(largest);
        // The send that makes the post visible goes next: noted first, or nothing is sent.
        yield* notes.note(call.idempotencyKey, "send");
        const attachments = held.map(({ altText }, id) =>
          altText.trim() === "" ? { id } : { id, description: altText },
        );
        // The files streamed into the form, a chunk in memory at a time.
        const form = streamedForm(
          [
            {
              name: "payload_json",
              value: yield* Schema.encodeEffect(JsonText)({ ...payload, attachments }).pipe(
                Effect.orDie,
              ),
            },
          ],
          held.map(({ file }, index) => ({
            name: `files[${index}]`,
            fileName: file.fileName,
            contentType: file.contentType,
            upload: streamOf(files, file),
          })),
        );
        const url = new URL(`${api}/webhooks/${webhook.id}/${webhook.token}`);
        url.searchParams.set("wait", "true");
        if (thread !== null) url.searchParams.set("thread_id", thread);
        const answer = yield* http
          .send({
            url,
            method: "POST",
            headers: {
              "content-type": form.contentType,
              accept: "application/json",
              "user-agent": userAgent,
            },
            body: null,
            stream: form.upload,
            timeout: "5 minutes",
          })
          .pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) return yield* unknownOutcome(answer);
        if (answer.status === 200) {
          const sent = bodyAs(Sent)(answer);
          return Option.isSome(sent)
            ? live(call, webhook, inThread, sent.value)
            : ({ _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome);
        }
        const body = bodyAs(Schema.Unknown)(answer);
        return yield* sendFailure({
          _tag: "Answered",
          status: answer.status,
          code: null,
          body: Option.getOrUndefined(body),
          retryAfterMillis: null,
        });
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const webhook = yield* webhookOf(call);
        const payload = payloadOf(call);
        const thread = threadOf(call);
        // In a thread: one the first part opens, or the first part's.
        const inThread = payload.thread_name !== undefined || thread !== null;
        if (call.media.length > 0)
          return yield* Effect.scoped(sendFiles(call, webhook, payload, thread, inThread));
        yield* notes.note(call.idempotencyKey, "send");
        return yield* Discord.executeWebhook({
          webhook_id: webhook.id,
          webhook_token: webhook.token,
          wait: true,
          ...(thread === null ? {} : { thread_id: thread }),
          body: { ...payload, allowed_mentions: { parse: [...payload.allowed_mentions.parse] } },
        }).pipe(
          onWebhook(http, api),
          Effect.map((sent) => live(call, webhook, inThread, sent)),
          Effect.catch(sendFailure),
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

    /** The message a post id names and the webhook to change it with: refused before any call unless it is one of this webhook's. */
    const messageOf = (call: ChangeCall) =>
      Effect.gen(function* () {
        const webhook = yield* webhookOf(call);
        const id = postIdOf(call.platformPostId);
        if (Option.isNone(id)) return yield* ContentRefused.make({ code: "invalidPlatformId" });
        // A webhook edits and deletes only its own messages: the channel was connected again with another.
        if (id.value.webhookId !== webhook.id)
          return yield* ContentRefused.make({ code: "webhookChanged" });

        return {
          webhook_id: webhook.id,
          webhook_token: webhook.token,
          message_id: id.value.messageId,
          ...(id.value.inThread ? { thread_id: id.value.channelId } : {}),
        };
      });

    const isUnknownMessage = (failure: SdkFailure) =>
      failure._tag === "Answered" &&
      failure.status === 404 &&
      codeOf(failure) === codes.unknownMessage;

    /** Deletes a message of the channel's webhook; Discord's unknown message is gone already. */
    const remove = (call: ChangeCall) =>
      Effect.gen(function* () {
        const target = yield* messageOf(call);
        return yield* Discord.deleteWebhookMessage(target).pipe(
          onWebhook(http, api),
          Effect.as({ alreadyGone: false }),
          Effect.catch((failure) =>
            isUnknownMessage(failure)
              ? Effect.succeed({ alreadyGone: true })
              : Effect.fail(changeFailure(failure)),
          ),
        );
      });

    /** Replaces a message's text, its files kept ("to remove or replace files you will have to supply the attachments field"). */
    const edit = (call: ChangeCall & { readonly text: string }) =>
      Effect.gen(function* () {
        const target = yield* messageOf(call);
        yield* Discord.updateWebhookMessage({
          ...target,
          content: call.text,
          allowed_mentions: { parse: [] },
        }).pipe(
          onWebhook(http, api),
          Effect.asVoid,
          Effect.catch((failure) =>
            isUnknownMessage(failure)
              ? Effect.fail(ContentRefused.make({ code: "postGone" }))
              : Effect.fail(changeFailure(failure)),
          ),
        );
      });

    const adapter: PlatformAdapter = {
      platform: "discord",
      capabilities: { server: false, threads: true, maxMedia: 10, lookUp: false },
      signIn: { _tag: "Secret", connect },
      publish,
      resume,
      remove,
      edit,
    };
    return adapter;
  });
