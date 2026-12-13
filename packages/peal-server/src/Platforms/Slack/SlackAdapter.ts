import * as ResponseValidation from "@distilled.cloud/core/response-validation";
import * as Chat from "@distilled.cloud/slack/chat";
import { Credentials } from "@distilled.cloud/slack/Credentials";
import * as Files from "@distilled.cloud/slack/files";
import * as OAuth from "@distilled.cloud/slack/oauth";
import * as Pins from "@distilled.cloud/slack/pins";
import { Retry } from "@distilled.cloud/slack/Retry";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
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
import { unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { type SdkFailure, sdkFailureOf } from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";
import {
  altTextOf,
  blocksOf,
  channelOf,
  escapedForSlack,
  fallbackTextOf,
  maxAltText,
  messageOf,
  postIdOf,
  type SlackMessage,
  type UploadedFile,
} from "./SlackText.ts";

// Slack: a channel of a Slack workspace, posted to by the operator's app
// (docs.slack.dev). The member installs the app with OAuth v2 on Slack's
// page, which has them pick the channel its incoming webhook posts to:
// that channel is the one connected (`<team>/<channel>`), so Peal never
// lists a workspace's channels; the token is the bot's, which does not
// expire while the app's token rotation is off, and serves every channel
// of that Slack workspace (nothing revokes it on disconnecting).
//
// A part is one `chat.postMessage`, its text escaped so nothing a member
// types notifies anyone. With images, each is uploaded first and shared
// nowhere (`files.getUploadURLExternal`, the bytes to the address it
// answers, one `files.completeUploadExternal` without a channel), which
// is safe to do again; the message's blocks then show them
// (`slack_file`). A later part replies in the first part's thread
// (`thread_ts`). Slack keeps no idempotency key and Peal reads no
// channel's history: a message that may have gone out is `Unknown`, never
// sent again, and `resume` answers `Unknown`.
//
// From the old server's `publishing/infrastructure/platforms/slack/` and
// `channels/infrastructure/platforms/slack/slack-authorizer.ts`.

/** What the adapter needs: the operator's app, and where Slack is. */
export interface SlackSettings {
  /** `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`. */
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** The Web API's root (`SLACK_API_URL`, `https://slack.com/api`); its origin serves the install page. */
  readonly api: string;
  /** The origin of the upload addresses Slack hands out: the bytes go there only. */
  readonly uploads: string;
  /** How long to leave Slack after the uploads, before the message that shows them: it scans files first. Two seconds unless said. */
  readonly settle?: Duration.Duration;
  /** The waits before posting again a message whose images Slack refused (`invalid_blocks`, most likely not scanned yet). */
  readonly notReadyWaits?: ReadonlyArray<Duration.Duration>;
  /** When true (`PEAL_INBOX_MESSAGES` includes `slack`), OAuth install also requests Slack inbox bot scopes. */
  readonly inbox?: boolean;
}

export const defaultSlackApi = "https://slack.com/api";
export const defaultSlackUploads = "https://files.slack.com";

/**
 * The bot's scopes: an incoming webhook (Slack's page then asks which
 * channel, and tells Peal its id and name), posting (`chat:write`), in a
 * public channel the app has not joined too (`chat:write.public`), and
 * uploading the images a message shows (`files:write`). None reads.
 */
export const slackScopes: ReadonlyArray<string> = [
  "incoming-webhook",
  "chat:write",
  "chat:write.public",
  "files:write",
];

/** Additional bot scopes requested when Slack inbox (`PEAL_INBOX_MESSAGES` naming `slack`) is enabled. */
export const slackInboxScopes: ReadonlyArray<string> = [
  "app_mentions:read",
  "channels:history",
  "im:history",
  "im:read",
  "im:write",
  "mpim:history",
  "mpim:read",
  "mpim:write",
  "reactions:write",
  "users:read",
  "users:read.email",
];

// What `oauth.v2.access` answers when it gives a bot token. The webhook's
// own address is in it too, and never read. Peal's own schema: the SDK's
// at 4a00df6 says `token_type` is `granular_bot`, where Slack answers `bot`.
const Install = Schema.Struct({
  access_token: Schema.NonEmptyString,
  token_type: Schema.Literal("bot"),
  scope: Schema.String,
  team: Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^T[A-Z0-9]{2,30}$/u)),
    name: Schema.optionalKey(Schema.String),
  }),
  incoming_webhook: Schema.Struct({
    channel: Schema.String,
    channel_id: Schema.String.check(Schema.isPattern(/^[CDG][A-Z0-9]{2,30}$/u)),
  }),
});

// The codes Slack answers for the app's own credentials, which only the operator fixes.
const appRefusals: ReadonlySet<string> = new Set(["bad_client_secret", "invalid_client_id"]);

// `chat.postMessage`'s codes that say the app may not post in the channel, which the member fixes in Slack.
const cannotPostCodes: ReadonlySet<string> = new Set([
  "channel_not_found",
  "ekm_access_denied",
  "is_archived",
  "no_permission",
  "not_in_channel",
  "posting_to_channel_denied",
  "restricted_action",
  "restricted_action_non_threadable_channel",
  "restricted_action_read_only_channel",
  "restricted_action_thread_locked",
  "restricted_action_thread_only_channel",
]);

// The upload methods' refusals of a file, which another file may pass.
const mediaCodes: ReadonlySet<string> = new Set([
  "blocked_file_type",
  "file_type_not_allowed",
  "file_upload_size_restricted",
  "file_uploads_disabled",
  "file_uploads_except_images_disabled",
  "storage_limit_reached",
]);

const rateLimitCodes: ReadonlySet<string> = new Set([
  "rate_limited",
  "ratelimited",
  "message_limit_exceeded",
]);

type Answered = Extract<SdkFailure, { readonly _tag: "Answered" }>;

/**
 * A refusal Slack answered, read from its status and its code (the
 * `ok: false` slug), never its words; null for Slack's own trouble (a
 * 5xx), which the caller decides on. A token Slack no longer takes (its
 * auth codes, which the SDK answers 401), one without a scope the call
 * needs or the workspace's access, is the token's: only connecting again
 * mends it.
 */
const refusalOf = (failure: Answered, call: "post" | "upload"): CallRefusal | null => {
  const code = failure.code;
  if (failure.status === 429 || (code !== null && rateLimitCodes.has(code))) {
    return RateLimited.make({ code: null, retryAfterMillis: failure.retryAfterMillis });
  }
  if (failure.status === 401 || code === "missing_scope" || code === "team_access_not_granted")
    return TokenRefused.make();
  if (failure.status >= 500 || code === null) return null;
  if (call === "post" && cannotPostCodes.has(code))
    return ContentRefused.make({ code: "cannotPost" });
  return mediaCodes.has(code)
    ? MediaRefused.make({ code: `slack:${code}` })
    : ContentRefused.make({ code: `slack:${code}` });
};

/** A failed call that changes nothing anyone sees (an upload, a read, a change safe to make again). */
const plainFailure = (failure: SdkFailure, call: "post" | "upload" = "upload"): CallRefusal =>
  Match.valueTags(failure, {
    NoAnswer: ({ noAnswer }) => unanswered(noAnswer),
    Unreadable: () => Unavailable.make({ code: "unreadableAnswer" }),
    Answered: (answered) =>
      refusalOf(answered, call) ?? Unavailable.make({ code: `http${answered.status}` }),
  });

/** The failed post: no answer, Slack's own trouble ("part of the operation may have succeeded") or an unreadable answer leave it unknown. */
const postFailure = (failure: SdkFailure): Effect.Effect<Outcome, CallRefusal> =>
  Match.value(failure).pipe(
    Match.withReturnType<Effect.Effect<Outcome, CallRefusal>>(),
    Match.tagsExhaustive({
      NoAnswer: ({ noAnswer }) => unknownOutcome(noAnswer),
      Unreadable: () => Effect.succeed({ _tag: "Unknown", reason: "unreadableResponse" }),
      Answered: (answered) => {
        const refusal = refusalOf(answered, "post");
        return refusal === null
          ? Effect.succeed({ _tag: "Unknown", reason: "noResponse" })
          : Effect.fail(refusal);
      },
    }),
  );

const reveal = (value: string | Redacted.Redacted<string>) =>
  Predicate.isString(value) ? value : Redacted.value(value);

export const slackAdapter = (settings: SlackSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const api = settings.api.replace(/\/+$/u, "");
    const uploadsOrigin = new URL(settings.uploads).origin;
    const settle = settings.settle ?? Duration.seconds(2);
    const notReadyWaits = settings.notReadyWaits ?? [
      Duration.seconds(5),
      Duration.seconds(30),
      Duration.minutes(1),
      Duration.minutes(2),
    ];

    /** One SDK call with `token` (empty for the token exchange, which then sends no `Authorization`). */
    const onSlack =
      (token: string, limits: Partial<Limits> = {}) =>
      <A, E, R>(call: Effect.Effect<A, E, R>) =>
        call.pipe(
          withSdk(
            { credentials: Credentials, retry: Retry },
            { token: Redacted.make(token), apiBaseUrl: api },
          ),
          withLimits(limits),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError(sdkFailureOf),
        );

    // --- Signing in -----------------------------------------------------

    const start = ({
      state,
      redirectUri,
      scopes,
      client,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly server: string | null;
      readonly scopes?: ReadonlyArray<string> | null;
      readonly client?: {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string>;
      } | null;
    }) =>
      Effect.sync(() => {
        const url = new URL("/oauth/v2/authorize", new URL(api).origin);
        const defaultScopes = settings.inbox ? [...slackScopes, ...slackInboxScopes] : slackScopes;
        const requestedScopes =
          scopes !== undefined && scopes !== null && scopes.length > 0 ? scopes : defaultScopes;
        url.search = new URLSearchParams({
          client_id: client?.clientId ?? settings.clientId,
          redirect_uri: redirectUri,
          scope: requestedScopes.join(","),
          state,
        }).toString();
        // Without PKCE, completing the install needs nothing kept.
        return { url: url.href, kept: "", server: null };
      });

    const complete = ({
      code,
      redirectUri,
      client,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly kept: string;
      readonly server: string | null;
      readonly client?: {
        readonly clientId: string;
        readonly clientSecret: Redacted.Redacted<string>;
      } | null;
    }) =>
      Effect.gen(function* () {
        const answer = yield* OAuth.v2Access({
          client_id: client?.clientId ?? settings.clientId,
          client_secret: client?.clientSecret ?? settings.clientSecret,
          code,
          redirect_uri: redirectUri,
        }).pipe(
          // Read with Peal's own schema below: the SDK's names another `token_type`.
          Effect.provide(ResponseValidation.lenient),
          onSlack(""),
          Effect.catch((failure) =>
            Effect.gen(function* () {
              if (
                failure._tag === "Answered" &&
                failure.status < 500 &&
                failure.status !== 429 &&
                failure.code !== null &&
                !rateLimitCodes.has(failure.code)
              ) {
                if (appRefusals.has(failure.code)) {
                  yield* Effect.logError(
                    "Slack refused Peal's app: check SLACK_CLIENT_ID and SLACK_CLIENT_SECRET",
                  );
                }
                return yield* SignInRefused.make({ reason: "failed" });
              }
              const refusal = plainFailure(failure);
              return yield* refusal._tag === "Unavailable"
                ? refusal
                : Unavailable.make({ code: refusal._tag === "RateLimited" ? "rateLimited" : null });
            }),
          ),
        );
        // The SDK may hand the token as `Redacted`: read as text, it is sealed with the account's set and nowhere else.
        const install = Schema.decodeUnknownOption(Install)({
          ...answer,
          access_token: answer.access_token === undefined ? undefined : reveal(answer.access_token),
        });
        if (Option.isNone(install)) return yield* SignInRefused.make({ reason: "failed" });
        const { access_token: token, incoming_webhook: webhook, team } = install.value;
        // Slack's picker offers direct messages too (`D…`): Peal posts to channels only.
        if (webhook.channel_id.startsWith("D"))
          return yield* SignInRefused.make({ reason: "chatKindNotSupported" });
        const scopes = install.value.scope
          .split(",")
          .map((scope) => scope.trim())
          .filter((scope) => scope !== "");
        if (!slackScopes.every((scope) => scopes.includes(scope)))
          return yield* SignInRefused.make({ reason: "denied" });

        const accountId = `${team.id}/${webhook.channel_id}`;
        const name = team.name?.trim() ?? "";
        const reached: Reached = {
          platformAccountId: accountId,
          handle: `#${webhook.channel.trim().replace(/^#+/u, "")}`,
          displayName: name === "" ? null : name,
          avatarUrl: null,
          secret: {
            accessToken: token,
            refreshToken: null,
            account: { id: accountId, server: null },
          },
          lifetime: { _tag: "Lasting" },
          scopes,
        };
        return [reached];
      });

    // --- Publishing -----------------------------------------------------

    const channelIn = (call: { readonly grant: PublishCall["grant"] }) =>
      Effect.fromOption(channelOf(call.grant.secret.account?.id ?? ""), () => TokenRefused.make());

    /** Deletes files no message shows, as far as Slack lets it: one it keeps is left. */
    const deleteFiles = (token: string, ids: ReadonlyArray<string>) =>
      Effect.forEach(
        ids,
        (file) => Files.deleteFile({ file }).pipe(onSlack(token), Effect.ignore),
        { concurrency: 1, discard: true },
      );

    /** Uploads one file, shared nowhere: its ticket, then its bytes to Slack's upload host only. */
    const uploadOne = (call: PublishCall, attached: PublishCall["media"][number]) =>
      Effect.gen(function* () {
        const token = call.grant.secret.accessToken;
        const file = yield* files.deliver({
          workspaceId: call.workspaceId,
          assetId: attached.assetId,
        });
        const written = attached.altText.trim();
        const ticket = yield* Files.getUploadURLExternal({
          filename: file.fileName,
          length: file.byteSize,
          ...(written === "" ? {} : { alt_txt: written.slice(0, maxAltText) }),
        }).pipe(
          onSlack(token),
          Effect.mapError((failure) => plainFailure(failure)),
        );
        // The bytes go only to Slack's upload host: the address is Slack's answer, a ticket for one file.
        const address = URL.parse(ticket.upload_url);
        if (address === null || address.origin !== uploadsOrigin)
          return yield* Unavailable.make({ code: "uploadHost" });
        // Streamed, a chunk in memory at a time, after one of the process's upload slots is taken.
        const answer = yield* Effect.scoped(
          files.hold(file).pipe(
            Effect.andThen(
              http.send({
                url: address,
                method: "POST",
                headers: { "content-type": "application/octet-stream" },
                body: null,
                stream: streamOf(files, file),
                timeout: "30 minutes",
              }),
            ),
          ),
        ).pipe(
          Effect.mapError((failed) => (failed._tag === "NoAnswer" ? unanswered(failed) : failed)),
        );
        // "Slack will return HTTP 200 if the upload is successful."
        if (answer.status !== 200) return yield* Unavailable.make({ code: `http${answer.status}` });

        const uploaded: UploadedFile = { id: ticket.file_id, altText: altTextOf(attached.altText) };
        return uploaded;
      });

    /** Every image uploaded, then completed without a channel: private until the message shows them. Safe to do again. */
    const prepare = (call: PublishCall) =>
      Effect.gen(function* () {
        if (call.media.length === 0) return [];
        const uploaded = yield* Effect.forEach(
          call.media,
          (attached) => uploadOne(call, attached),
          { concurrency: 1 },
        );
        yield* Files.completeUploadExternal({ files: uploaded.map(({ id }) => ({ id })) }).pipe(
          onSlack(call.grant.secret.accessToken),
          Effect.mapError((failure) => plainFailure(failure)),
        );
        if (!Duration.isZero(settle)) yield* Effect.sleep(settle);

        return uploaded;
      });

    const permalinkOf = (token: string, channel: string, ts: string) =>
      Chat.getPermalink({ channel, message_ts: ts }).pipe(
        onSlack(token),
        Effect.map(({ permalink }) => (permalink.startsWith("https://") ? permalink : null)),
        Effect.orElseSucceed(() => null),
      );

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        const token = call.grant.secret.accessToken;
        const channel = yield* channelIn(call);
        const uploaded = yield* prepare(call);
        const text = escapedForSlack(call.text);
        const options = call.options?.platform === "slack" ? call.options : undefined;
        const unfurl = options?.unfurlLinks === true;
        const fallback = fallbackTextOf(text, uploaded);
        const root =
          call.replyTo === null ? Option.none<SlackMessage>() : messageOf(call.replyTo.root);
        // The step that makes the post visible: noted first, and once it may have reached Slack, never sent again.
        yield* notes.note(call.idempotencyKey, "send");
        const postOnce = Chat.postMessage({
          channel,
          unfurl_links: unfurl,
          unfurl_media: unfurl,
          ...(Option.isSome(fallback) ? { text: fallback.value } : {}),
          ...(uploaded.length > 0 ? { blocks: blocksOf(text, uploaded) } : {}),
          ...(Option.isSome(root) ? { thread_ts: root.value.ts } : {}),
        }).pipe(onSlack(token), Effect.result);
        // Image blocks Slack refuses (`invalid_blocks`): most likely a file not scanned yet. Nothing was posted: post again after each wait.
        const notReady = (result: Effect.Success<typeof postOnce>) =>
          uploaded.length > 0 &&
          result._tag === "Failure" &&
          result.failure._tag === "Answered" &&
          result.failure.code === "invalid_blocks";
        let result = yield* postOnce;
        for (const wait of notReadyWaits) {
          if (!notReady(result)) break;
          yield* Effect.sleep(wait);
          result = yield* postOnce;
        }
        if (notReady(result)) {
          yield* deleteFiles(
            token,
            uploaded.map(({ id }) => id),
          );
          return yield* MediaRefused.make({ code: "slack:invalid_blocks" });
        }
        if (result._tag === "Failure") {
          // A refusal is definite: nothing shows the files, which go. After an unknown outcome the message may show them.
          return yield* postFailure(result.failure).pipe(
            Effect.tapError(() =>
              deleteFiles(
                token,
                uploaded.map(({ id }) => id),
              ),
            ),
          );
        }
        const posted = result.success;
        const platformPostId = postIdOf({
          channel: posted.channel,
          ts: posted.ts,
          files: uploaded.map(({ id }) => id),
        });
        const outcome: Outcome = {
          _tag: "Live",
          platformPostId,
          permalink: yield* permalinkOf(token, posted.channel, posted.ts),
        };

        return outcome;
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

    /** The message an id names, in the account's own channel: refused before any call unless it is one of Peal's there. */
    const ownMessage = (call: ChangeCall) =>
      Effect.gen(function* () {
        const channel = yield* channelIn(call);
        const message = messageOf(call.platformPostId);
        if (Option.isNone(message) || message.value.channel !== channel)
          return yield* ContentRefused.make({ code: "invalidPlatformId" });

        return message.value;
      });

    const isGone = (failure: SdkFailure) =>
      failure._tag === "Answered" && failure.code === "message_not_found";

    /** Deletes the message, then the images it showed, which nothing else shows; a message gone already is gone. */
    const remove = (call: ChangeCall) =>
      Effect.gen(function* () {
        const token = call.grant.secret.accessToken;
        const message = yield* ownMessage(call);
        const gone = yield* Chat.deleteChat({ channel: message.channel, ts: message.ts }).pipe(
          onSlack(token),
          Effect.as(false),
          Effect.catch((failure) =>
            isGone(failure) ? Effect.succeed(true) : Effect.fail(plainFailure(failure, "post")),
          ),
        );
        yield* deleteFiles(token, message.files);

        return { alreadyGone: gone };
      });

    /**
     * Replaces a message's text, escaped as it was sent. A message with
     * images is sent its blocks again, as Slack removes the blocks of a
     * message sent a text alone. A message gone is `postGone`.
     */
    const edit = (call: ChangeCall & { readonly text: string }) =>
      Effect.gen(function* () {
        const message = yield* ownMessage(call);
        const text = escapedForSlack(call.text);
        const shown = message.files.map((id) => ({ id, altText: altTextOf("") }));
        yield* Chat.updateChat(
          shown.length === 0
            ? { channel: message.channel, ts: message.ts, text }
            : {
                channel: message.channel,
                ts: message.ts,
                blocks: blocksOf(text, shown),
                text: Option.getOrElse(fallbackTextOf(text, shown), () => text),
              },
        ).pipe(
          onSlack(call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.mapError((failure) =>
            isGone(failure)
              ? ContentRefused.make({ code: "postGone" })
              : plainFailure(failure, "post"),
          ),
        );
      });

    const pin = (call: ChangeCall) =>
      Effect.gen(function* () {
        const message = yield* ownMessage(call);
        yield* Pins.addPin({ channel: message.channel, timestamp: message.ts }).pipe(
          onSlack(call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.catch((failure) =>
            failure._tag === "Answered" && failure.code === "already_pinned"
              ? Effect.void
              : Effect.fail(plainFailure(failure, "post")),
          ),
        );
      });

    const unpin = (call: ChangeCall) =>
      Effect.gen(function* () {
        const message = yield* ownMessage(call);
        yield* Pins.removePin({ channel: message.channel, timestamp: message.ts }).pipe(
          onSlack(call.grant.secret.accessToken),
          Effect.asVoid,
          Effect.catch((failure) =>
            failure._tag === "Answered" &&
            (failure.code === "no_pin" || failure.code === "not_pinned")
              ? Effect.void
              : Effect.fail(plainFailure(failure, "post")),
          ),
        );
      });

    const adapter: PlatformAdapter = {
      platform: "slack",
      capabilities: { server: false, threads: true, maxMedia: 10, lookUp: false },
      signIn: { _tag: "Redirect", start, complete },
      publish,
      resume,
      remove,
      edit,
      pin,
      unpin,
    };
    return adapter;
  });
