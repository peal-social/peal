import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { FailureReason } from "peal-domain-inbox/Comment/Reply";
import { InboxRefused, type ReadConversation, type Sending } from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  AccountCounts,
  CallRefusal,
  CommentsRead,
  ExternalPost,
  ExternalPostsPage,
  Grant,
  Outcome,
  PlatformAdapter,
  PlatformComment,
  PostRead,
  PublishCall,
  Reached,
  RecentPost,
  ReplyCall,
} from "../Adapter.ts";
import { bodyAs, form, json, outage, readAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles, streamOf } from "../MediaFiles.ts";
import { streamedMultipart } from "../Multipart.ts";
import { randomBase64Url, sha256Base64Url } from "../PlatformCrypto.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import type { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { MastodonApps } from "./MastodonApps.ts";

// Mastodon, on whichever instance the account lives: Peal registers an app
// there the first time (`POST /api/v1/apps`) and reuses it, then signs in
// with OAuth 2's authorization code and PKCE (S256). Tokens never expire:
// nothing to renew, and a refused one asks the member to reconnect. From
// the old server's authorizer (`channels/infrastructure/platforms/mastodon/`)
// and publishing client, analytics' and the inbox's readers, on this
// contract, with what the inbox asks of it (`MastodonInbox.ts`): replies
// under a post, a reply to one, and the account's direct messages. Not
// ported: the instance's media limits read before an upload.

// Mastodon 4.3 added the `profile` scope, which reads only the account's
// own profile; older servers need `read:accounts`. Posting needs statuses
// and media, and reading posts back (analytics, comments) `read:statuses`.
export const profileScopes = "profile read:statuses write:statuses write:media";
export const legacyScopes = "read:accounts read:statuses write:statuses write:media";

// Mastodon keeps an Idempotency-Key for an hour; resending with it is
// trusted for a little less, so the key cannot lapse during the resend.
const idempotencyWindow = Duration.minutes(50);

// How long a file the instance processes (202) is waited for before the
// call gives up as unavailable, nothing having been posted.
const processingPolls = 10;
const processingPoll = Duration.seconds(2);

const Registered = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_secret: Schema.NonEmptyString,
});
const ServerMetadata = Schema.Struct({
  scopes_supported: Schema.String.pipe(Schema.Array, Schema.optionalKey),
});
const Token = Schema.Struct({
  access_token: Schema.NonEmptyString,
  scope: Schema.optionalKey(Schema.String),
});
const Account = Schema.Struct({
  id: Schema.NonEmptyString,
  username: Schema.NonEmptyString,
  display_name: Schema.optionalKey(Schema.String),
  avatar_static: Schema.optionalKey(Schema.String),
  followers_count: Schema.optionalKey(Schema.Int),
  following_count: Schema.optionalKey(Schema.Int),
  statuses_count: Schema.optionalKey(Schema.Int),
});
const Media = Schema.Struct({ id: Schema.NonEmptyString });
const Status = Schema.Struct({
  id: Schema.NonEmptyString,
  url: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  uri: Schema.optionalKey(Schema.String),
  content: Schema.optionalKey(Schema.String),
  created_at: Schema.optionalKey(Schema.String),
  in_reply_to_id: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  favourites_count: Schema.optionalKey(Schema.Int),
  reblogs_count: Schema.optionalKey(Schema.Int),
  replies_count: Schema.optionalKey(Schema.Int),
  quotes_count: Schema.optionalKey(Schema.Int),
  account: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      acct: Schema.String,
      display_name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    }),
  ),
  media_attachments: Schema.Struct({ id: Schema.String }).pipe(Schema.Array, Schema.optionalKey),
  visibility: Schema.optionalKey(Schema.String),
  spoiler_text: Schema.optionalKey(Schema.String),
  sensitive: Schema.optionalKey(Schema.Boolean),
  poll: Schema.Unknown.pipe(Schema.NullOr, Schema.optionalKey),
  mentions: Schema.Struct({ id: Schema.String }).pipe(Schema.Array, Schema.optionalKey),
});
export type Status = typeof Status.Type;
const Context = Schema.Struct({
  ancestors: Status.pipe(Schema.Array, Schema.optionalKey),
  descendants: Schema.Array(Status),
});
const MastodonError = Schema.Struct({ error: Schema.String });

/** What an authenticated context gives at most (the reference: 4,096 descendants): a read that reaches it is not whole. */
export const contextCeiling = 4096;

/** What the adapter needs to know of the server it runs in. */
export interface MastodonSettings {
  /** Where the platforms send the browser back: `<PUBLIC_URL>/connect/mastodon/callback`. */
  readonly website: string;
}

/** The instance a member named, as an origin: `https://<host>`, or nothing usable. */
export const instanceOf = (named: string): Option.Option<string> => {
  const trimmed = named.trim().replace(/^@?[^@\s/]+@(?=[^@\s/]+$)/u, "");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = URL.parse(withScheme);
  return url === null || url.hostname === "" || url.username !== "" || !url.hostname.includes(".")
    ? Option.none()
    : Option.some(`https://${url.host.toLowerCase()}`);
};

/** The entities a status's HTML escapes, each decoded once. */
const entities: ReadonlyMap<string, string> = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
]);

/**
 * A status's HTML without its tags: each tag removed, then any `<` left
 * over (a tag cut short, or one a removal joined back together).
 */
const withoutTags = (html: string): string => html.replace(/<[^>]*>/gu, "").replaceAll("<", "");

/**
 * A status's HTML as plain text, for a comment's facts: its tags stripped,
 * then its entities decoded in one pass, so `&amp;lt;` reads `&lt;`.
 */
const textOf = (html: string) =>
  withoutTags(html.replace(/<br\s*\/?>/giu, "\n").replace(/<\/p>\s*<p>/giu, "\n\n")).replace(
    /&(?:amp|lt|gt|quot|#39);/gu,
    (entity) => entities.get(entity) ?? entity,
  );

/**
 * Mastodon as the server speaks to it: the platform adapter, and what the
 * inbox asks of it (`MastodonInbox.ts`), on the same calls.
 */
export const mastodonPlatform = (settings: MastodonSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const apps = yield* MastodonApps;
    const now = () => DateTime.toEpochMillis(DateTime.nowUnsafe());

    const instanceOfSecret = (secret: Secret) =>
      secret.account?.server === undefined || secret.account.server === null
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.server);

    const api = (
      secret: Secret,
      request: {
        readonly method: "GET" | "POST" | "PUT" | "DELETE";
        readonly path: string;
        readonly body?: {
          readonly body: Uint8Array;
          readonly headers: Readonly<Record<string, string>>;
        };
        readonly headers?: Readonly<Record<string, string>>;
        readonly timeout?: Duration.Input;
        readonly maxBytes?: number;
      },
    ) =>
      Effect.gen(function* () {
        const instance = yield* instanceOfSecret(secret);
        return yield* http.send({
          url: new URL(request.path, instance),
          method: request.method,
          headers: {
            accept: "application/json",
            ...request.body?.headers,
            ...request.headers,
            authorization: `Bearer ${secret.accessToken}`,
          },
          body: request.body?.body ?? null,
          ...(request.timeout === undefined ? {} : { timeout: request.timeout }),
          ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
        });
      });

    /** A refusal by its status, never the instance's words: 401 the token's; 429 and 5xx an outage; else what was sent. */
    const refusalOf = (
      answer: PlatformAnswer,
      as: "content" | "media" = "content",
    ): CallRefusal => {
      const down = outage(answer, now());
      if (down !== null) return down;
      if (answer.status === 401) return TokenRefused.make();
      const code = `http${answer.status}`;
      return as === "media" ? MediaRefused.make({ code }) : ContentRefused.make({ code });
    };
    const orUnanswered = (failure: TokenRefused | NoAnswer) =>
      failure._tag === "TokenRefused" ? failure : unanswered(failure);

    // --- Signing in -------------------------------------------------------

    /** A sign-in step the instance did not take: down (an outage, a rate limit) or failed. */
    const downOr = (answer: PlatformAnswer) =>
      outage(answer, now()) === null
        ? SignInRefused.make({ reason: "failed" })
        : Unavailable.make({ code: `http${answer.status}` });

    const unreachable = (noAnswer: NoAnswer) => {
      if (noAnswer.reason === "unknownHost") return SignInRefused.make({ reason: "invalidServer" });
      if (noAnswer.sent === "unsent" && noAnswer.reason !== "lookupFailed") {
        return SignInRefused.make({ reason: "serverNotAllowed" });
      }
      return unanswered(noAnswer);
    };

    const scopesOf = (instance: string) =>
      http
        .send({
          url: new URL("/.well-known/oauth-authorization-server", instance),
          method: "GET",
          headers: {},
          body: null,
        })
        .pipe(
          Effect.mapBoth({
            onFailure: unreachable,
            onSuccess: (answer) =>
              answer.status === 200 &&
              Option.exists(bodyAs(ServerMetadata)(answer), (meta) =>
                (meta.scopes_supported ?? []).includes("profile"),
              )
                ? profileScopes
                : legacyScopes,
          }),
        );

    /** The instance's app for this address: registered the first time, again when an older one cannot read statuses. */
    const appFor = (instance: string, redirectUri: string) =>
      Effect.gen(function* () {
        const found = yield* apps.find(instance, redirectUri);
        if (Option.isSome(found) && found.value.scopes.split(" ").includes("read:statuses"))
          return found.value;
        const scopes = yield* scopesOf(instance);
        const answer = yield* http
          .send({
            url: new URL("/api/v1/apps", instance),
            method: "POST",
            // One redirect address, as a string: instances before 4.3 drop a list.
            ...json({
              client_name: "Peal",
              redirect_uris: redirectUri,
              scopes,
              website: settings.website,
            }),
          })
          .pipe(Effect.mapError(unreachable));
        if (answer.status !== 200) return yield* downOr(answer);
        const registered = yield* readAs(Registered)(answer).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );
        const app = {
          instance,
          redirectUri,
          clientId: registered.client_id,
          clientSecret: registered.client_secret,
          scopes,
        };
        yield* apps.save(app);

        return app;
      });

    const start = ({
      state,
      redirectUri,
      server,
      scopes,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly server: string | null;
      readonly scopes?: ReadonlyArray<string> | null;
    }) =>
      Effect.gen(function* () {
        const instance = Option.flatMap(Option.fromNullOr(server), instanceOf);
        if (Option.isNone(instance)) return yield* SignInRefused.make({ reason: "invalidServer" });
        const app = yield* appFor(instance.value, redirectUri);
        const verifier = randomBase64Url(32);
        const url = new URL("/oauth/authorize", instance.value);
        const requestedScope =
          scopes !== undefined && scopes !== null && scopes.length > 0
            ? scopes.join(" ")
            : app.scopes;
        url.search = new URLSearchParams({
          client_id: app.clientId,
          code_challenge: yield* sha256Base64Url(verifier),
          code_challenge_method: "S256",
          redirect_uri: redirectUri,
          response_type: "code",
          scope: requestedScope,
          state,
        }).toString();

        return { url: url.href, kept: verifier, server: instance.value };
      });

    const complete = ({
      code,
      redirectUri,
      kept,
      server,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly kept: string;
      readonly server: string | null;
    }) =>
      Effect.gen(function* () {
        if (server === null) return yield* SignInRefused.make({ reason: "failed" });
        const app = yield* apps.find(server, redirectUri);
        if (Option.isNone(app)) return yield* SignInRefused.make({ reason: "failed" });
        const tokenAnswer = yield* http
          .send({
            url: new URL("/oauth/token", server),
            method: "POST",
            ...form({
              client_id: app.value.clientId,
              client_secret: app.value.clientSecret,
              code,
              code_verifier: kept,
              grant_type: "authorization_code",
              redirect_uri: redirectUri,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        if (tokenAnswer.status !== 200) {
          return yield* tokenAnswer.status === 400 || tokenAnswer.status === 401
            ? SignInRefused.make({ reason: "denied" })
            : downOr(tokenAnswer);
        }
        const token = yield* readAs(Token)(tokenAnswer).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );
        const secret: Secret = {
          accessToken: token.access_token,
          refreshToken: null,
          account: { id: "", server },
        };
        const accountAnswer = yield* api(secret, {
          method: "GET",
          path: "/api/v1/accounts/verify_credentials",
        }).pipe(Effect.mapError(() => Unavailable.make({ code: "noAnswer" })));
        if (accountAnswer.status !== 200) return yield* downOr(accountAnswer);
        const account = yield* readAs(Account)(accountAnswer).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );

        const host = new URL(server).host;
        const reached: Reached = {
          // An account's id is unique on its instance only: `<id>@<host>`.
          platformAccountId: `${account.id}@${host}`,
          handle: `@${account.username}@${host}`,
          displayName:
            account.display_name === undefined || account.display_name.trim() === ""
              ? null
              : account.display_name,
          avatarUrl: account.avatar_static ?? null,
          secret: {
            accessToken: token.access_token,
            refreshToken: null,
            account: { id: account.id, server },
          },
          lifetime: { _tag: "Lasting" },
          scopes: (token.scope ?? app.value.scopes).split(" ").filter((scope) => scope !== ""),
        };
        return [reached];
      });

    // --- Publishing -------------------------------------------------------

    /** Uploads each file in order, waiting for those the instance processes. */
    const uploads = (call: PublishCall) =>
      Effect.gen(function* () {
        const ids: Array<string> = [];
        for (const attached of call.media) {
          const file = yield* files.deliver({
            workspaceId: call.workspaceId,
            assetId: attached.assetId,
          });
          if (file.kind === "document")
            return yield* MediaRefused.make({ code: "unsupportedType" });
          // Streamed, a chunk in memory at a time, after one of the process's upload slots is taken.
          const instance = yield* instanceOfSecret(call.grant.secret);
          const form = streamedMultipart(
            attached.altText === "" ? [] : [{ name: "description", value: attached.altText }],
            {
              name: "file",
              fileName: file.fileName,
              contentType: file.contentType,
              upload: streamOf(files, file),
            },
          );
          const answer = yield* Effect.scoped(
            files.hold(file).pipe(
              Effect.andThen(
                http.send({
                  url: new URL("/api/v2/media", instance),
                  method: "POST",
                  headers: {
                    accept: "application/json",
                    "content-type": form.contentType,
                    authorization: `Bearer ${call.grant.secret.accessToken}`,
                  },
                  body: null,
                  stream: form.upload,
                  timeout: Duration.minutes(15),
                }),
              ),
            ),
          ).pipe(
            Effect.mapError((failed) => (failed._tag === "NoAnswer" ? unanswered(failed) : failed)),
          );
          if (answer.status !== 200 && answer.status !== 202)
            return yield* refusalOf(answer, "media");
          const { id } = yield* readAs(Media)(answer);
          if (answer.status === 202) yield* processed(call.grant.secret, id);
          ids.push(id);
        }

        return ids;
      });

    /** 206 while the instance processes the file, 200 once done, 422 when it could not. */
    const processed = (secret: Secret, mediaId: string) =>
      Effect.gen(function* () {
        for (let poll = 0; poll < processingPolls; poll += 1) {
          yield* Effect.sleep(processingPoll);
          const answer = yield* api(secret, {
            method: "GET",
            path: `/api/v1/media/${encodeURIComponent(mediaId)}`,
          }).pipe(Effect.mapError(orUnanswered));
          if (answer.status === 200) return;
          if (answer.status === 422) return yield* MediaRefused.make({ code: "processingFailed" });
          if (answer.status !== 206) return yield* refusalOf(answer, "media");
        }
        return yield* Unavailable.make({ code: "mediaProcessing" });
      });

    /** The status's parameters the target's options give, each only where chosen. */
    const optionsOf = (call: PublishCall) => {
      const options = call.options?.platform === "mastodon" ? call.options : undefined;
      return {
        ...(options?.visibility === undefined ? {} : { visibility: options.visibility }),
        ...(options?.contentWarning === undefined ? {} : { spoiler_text: options.contentWarning }),
        ...(options?.sensitive === undefined ? {} : { sensitive: options.sensitive }),
        ...(options?.language === undefined ? {} : { language: options.language }),
        ...(options?.quotePolicy === undefined
          ? {}
          : { quote_approval_policy: options.quotePolicy }),
      };
    };

    /** Posts a status under the call's Idempotency-Key, which the instance keeps an hour. */
    const postStatus = (
      secret: Secret,
      idempotencyKey: string,
      status: Readonly<Record<string, Schema.Json | undefined>>,
    ) =>
      Effect.gen(function* () {
        const answer = yield* api(secret, {
          method: "POST",
          path: "/api/v1/statuses",
          body: json(status),
          headers: { "idempotency-key": idempotencyKey },
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
        if ("_tag" in answer) return yield* unknownOutcome(answer);
        if (answer.status !== 200) return yield* refusalOf(answer);

        const posted = bodyAs(Status)(answer);
        const outcome: Outcome = Option.isSome(posted)
          ? {
              _tag: "Live",
              platformPostId: posted.value.id,
              permalink: posted.value.url ?? posted.value.uri ?? null,
            }
          : { _tag: "Unknown", reason: "unreadableResponse" };
        return outcome;
      });

    /** Within the key's hour, sending again with it answers the status the first call made, if it did. */
    const withinKey = (startedAt: DateTime.Utc) =>
      Effect.map(DateTime.now, (at) =>
        DateTime.isLessThan(at, DateTime.addDuration(startedAt, idempotencyWindow)),
      );

    /**
     * The files, then the status under the call's key. A resumed call
     * checks the key's hour again just before the status goes: the
     * uploads may outlast it, and past it the instance no longer knows
     * the key, so the status would be made twice.
     */
    const publishWith = (call: PublishCall, resumed: boolean) =>
      Effect.gen(function* () {
        // "If media_ids[] is provided, poll cannot be used": scheduling keeps a poll's post without files.
        const mediaIds = call.poll === null ? yield* uploads(call) : [];
        if (resumed && !(yield* withinKey(call.startedAt)))
          return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        return yield* postStatus(call.grant.secret, call.idempotencyKey, {
          status: call.text,
          ...(mediaIds.length > 0 ? { media_ids: mediaIds } : {}),
          ...(call.replyTo === null ? {} : { in_reply_to_id: call.replyTo.parent }),
          ...(call.poll === null
            ? {}
            : {
                poll: {
                  options: call.poll.choices,
                  expires_in: call.poll.durationMinutes * 60,
                  ...(call.poll.multipleChoice ? { multiple: true } : {}),
                },
              }),
          ...optionsOf(call),
        });
      });

    const publish = (call: PublishCall) => publishWith(call, false);

    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        if (yield* withinKey(call.startedAt)) return yield* publishWith(call, true);

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const deleteBySecret = (secret: Secret, platformPostId: string) =>
      Effect.gen(function* () {
        if (!/^\d+$/u.test(platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const answer = yield* api(secret, {
          method: "DELETE",
          path: `/api/v1/statuses/${platformPostId}`,
          // A delete whose answer was lost is made again (a status gone says so): unavailable, never a defect.
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.fail(unanswered(noAnswer))));
        if (answer.status === 404) return { alreadyGone: true };
        if (answer.status !== 200) return yield* refusalOf(answer);

        return { alreadyGone: false };
      });

    const remove = (call: { readonly grant: Grant; readonly platformPostId: string }) =>
      deleteBySecret(call.grant.secret, call.platformPostId);

    const edit = (call: {
      readonly grant: Grant;
      readonly platformPostId: string;
      readonly text: string;
    }) =>
      Effect.gen(function* () {
        if (!/^\d+$/u.test(call.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        // An edit lists the files to keep: those the status shows now.
        const current = yield* api(call.grant.secret, {
          method: "GET",
          path: `/api/v1/statuses/${call.platformPostId}`,
        }).pipe(Effect.mapError(orUnanswered));
        if (current.status !== 200) return yield* refusalOf(current);
        const shown = yield* readAs(Status)(current);
        // An edit replaces the status: what it leaves out is cleared, a poll destroyed. Peal sends no poll.
        if (shown.poll !== undefined && shown.poll !== null)
          return yield* ContentRefused.make({ code: "pollNotEditable" });
        const answer = yield* api(call.grant.secret, {
          method: "PUT",
          path: `/api/v1/statuses/${call.platformPostId}`,
          body: json({
            status: call.text,
            media_ids: (shown.media_attachments ?? []).map((media) => media.id),
            ...(shown.spoiler_text === undefined ? {} : { spoiler_text: shown.spoiler_text }),
            ...(shown.sensitive === undefined ? {} : { sensitive: shown.sensitive }),
          }),
          // An edit whose answer was lost puts the same text again when made again: unavailable, never a defect.
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.fail(unanswered(noAnswer))));
        if (answer.status !== 200) return yield* refusalOf(answer);
      });

    const pinStatus =
      (action: "pin" | "unpin") =>
      (call: { readonly grant: Grant; readonly platformPostId: string }) =>
        Effect.gen(function* () {
          if (!/^\d+$/u.test(call.platformPostId))
            return yield* ContentRefused.make({ code: "invalidPlatformId" });
          const answer = yield* api(call.grant.secret, {
            method: "POST",
            path: `/api/v1/statuses/${call.platformPostId}/${action}`,
          }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.fail(unanswered(noAnswer))));
          if (answer.status !== 200) return yield* refusalOf(answer);
        });

    const pin = pinStatus("pin");
    const unpin = pinStatus("unpin");

    const reply = (call: ReplyCall) =>
      call.kind === "repost"
        ? // Reblogging a status twice answers the same reblog: safe to send again.
          Effect.gen(function* () {
            const answer = yield* api(call.grant.secret, {
              method: "POST",
              path: `/api/v1/statuses/${call.platformPostId}/reblog`,
            }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)));
            if ("_tag" in answer) return yield* unknownOutcome(answer);
            if (answer.status !== 200) return yield* refusalOf(answer);

            const reblog = bodyAs(Status)(answer);
            const outcome: Outcome = Option.isSome(reblog)
              ? {
                  _tag: "Live",
                  platformPostId: reblog.value.id,
                  permalink: reblog.value.url ?? null,
                }
              : { _tag: "Unknown", reason: "unreadableResponse" };
            return outcome;
          })
        : postStatus(call.grant.secret, call.idempotencyKey, {
            status: call.text ?? "",
            in_reply_to_id: call.platformPostId,
          });

    const findReply = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (call.kind === "repost" || (yield* withinKey(call.startedAt))) return yield* reply(call);

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    // --- Reading ----------------------------------------------------------

    const read = (secret: Secret, path: string) =>
      api(secret, { method: "GET", path, maxBytes: 2 * 1024 * 1024 }).pipe(
        Effect.mapError(orUnanswered),
      );
    /**
     * A read refused: only Mastodon's own JSON error refuses a token (a
     * page from something on the way, a proxy's challenge, says nothing of
     * it); a rate limit is one; anything else is the instance unavailable.
     */
    const readRefusal = (answer: PlatformAnswer) => {
      const down = outage(answer, now());
      if (down !== null) return down;
      return (answer.status === 401 || answer.status === 403) &&
        Option.isSome(bodyAs(MastodonError)(answer))
        ? TokenRefused.make()
        : Unavailable.make({ code: `http${answer.status}` });
    };

    const postCounts = (grant: Grant, platformPostId: string) =>
      Effect.gen(function* () {
        const answer = yield* read(
          grant.secret,
          `/api/v1/statuses/${encodeURIComponent(platformPostId)}`,
        );
        if (answer.status === 404) return { _tag: "Missing" } satisfies PostRead;
        if (answer.status !== 200) return yield* readRefusal(answer);
        const status = yield* readAs(Status)(answer);

        const counted: PostRead = {
          _tag: "Counted",
          counts: {
            likes: status.favourites_count ?? 0,
            comments: status.replies_count ?? 0,
            shares: status.reblogs_count ?? 0,
            quotes: status.quotes_count ?? null,
            impressions: null,
          },
        };
        return counted;
      });

    const accountCounts = (grant: Grant) =>
      Effect.gen(function* () {
        const answer = yield* read(grant.secret, "/api/v1/accounts/verify_credentials");
        if (answer.status !== 200) return yield* readRefusal(answer);
        const account = yield* readAs(Account)(answer);

        const counts: AccountCounts = {
          followers: account.followers_count ?? null,
          following: account.following_count ?? null,
          posts: account.statuses_count ?? null,
        };
        return counts;
      });

    const recentPosts = (grant: Grant, limit: number) =>
      Effect.gen(function* () {
        let accountId = grant.secret.account?.id ?? "";
        if (accountId === "") {
          const verify = yield* read(grant.secret, "/api/v1/accounts/verify_credentials");
          if (verify.status !== 200) return yield* readRefusal(verify);
          accountId = (yield* readAs(Account)(verify)).id;
        }
        const capped = Math.min(Math.max(1, limit), 40);
        const answer = yield* read(
          grant.secret,
          `/api/v1/accounts/${encodeURIComponent(accountId)}/statuses?exclude_reblogs=true&exclude_replies=true&limit=${capped}`,
        );
        if (answer.status !== 200) return yield* readRefusal(answer);
        const statuses = yield* readAs(Schema.Array(Status))(answer);

        return statuses.flatMap((status): ReadonlyArray<RecentPost> => {
          if (status.visibility === "direct") return [];
          const publishedAt = DateTime.make(status.created_at ?? "");
          if (Option.isNone(publishedAt)) return [];
          return [
            {
              platformPostId: status.id,
              permalink: status.url ?? status.uri ?? null,
              publishedAt: publishedAt.value,
              counts: {
                likes: status.favourites_count ?? 0,
                comments: status.replies_count ?? 0,
                shares: status.reblogs_count ?? 0,
                quotes: status.quotes_count ?? null,
                impressions: null,
              },
            },
          ];
        });
      });

    /** An account as the instance names it: `acct` is `user` for its own, `user@host` for another's. */
    const handleOf = (acct: string, host: string) =>
      `@${acct.includes("@") ? acct : `${acct}@${host}`}`;
    const hostOf = (secret: Secret) => new URL(secret.account?.server ?? "https://invalid").host;
    const createdAtOf = (status: Status) =>
      DateTime.make(status.created_at ?? "").pipe(Option.getOrElse(() => DateTime.makeUnsafe(0)));
    const nameOf = (status: Status) =>
      status.account?.display_name === undefined ||
      status.account.display_name === null ||
      status.account.display_name === ""
        ? null
        : status.account.display_name;

    /**
     * The public replies under a post, read with the account's token (which
     * reaches the whole context, 4,096 statuses): every part of a thread, a
     * part being the account's own reply to the post or a part, which is
     * never a comment, and a comment under a later part answering the post
     * (`inReplyTo` null). A reply only followers or the people it mentions
     * see is a private message, never a comment. A status the instance no
     * longer shows is `Missing`.
     */
    const thread = (secret: Secret, platformPostId: string) =>
      Effect.gen(function* () {
        const answer = yield* read(
          secret,
          `/api/v1/statuses/${encodeURIComponent(platformPostId)}/context`,
        );
        if (answer.status === 404 || answer.status === 410) return { _tag: "Missing" as const };
        if (answer.status !== 200) return yield* readRefusal(answer);
        const { descendants } = yield* readAs(Context)(answer);

        const own = secret.account?.id ?? "";
        const host = hostOf(secret);
        const parts = new Set([platformPostId]);
        const found: Array<PlatformComment> = [];
        for (const status of descendants) {
          const parent = status.in_reply_to_id ?? null;
          const fromAccount = status.account?.id === own;
          if (fromAccount && parent !== null && parts.has(parent)) {
            parts.add(status.id);
            continue;
          }
          if (
            status.visibility !== undefined &&
            status.visibility !== "public" &&
            status.visibility !== "unlisted"
          )
            continue;
          found.push({
            platformCommentId: status.id,
            inReplyTo: parent === null || parts.has(parent) ? null : parent,
            text: textOf(status.content ?? ""),
            authorId: status.account?.id ?? "",
            authorHandle: handleOf(status.account?.acct ?? "", host),
            authorName: nameOf(status),
            permalink: status.url ?? null,
            createdAt: createdAtOf(status),
            fromAccount,
          });
        }
        return {
          _tag: "Read" as const,
          comments: found,
          complete: descendants.length < contextCeiling,
        };
      });

    const comments = (grant: Grant, platformPostId: string) =>
      Effect.map(thread(grant.secret, platformPostId), (found): CommentsRead =>
        found._tag === "Read"
          ? { comments: found.comments, complete: found.complete }
          : { comments: [], complete: true },
      );

    const listPosts = (
      grant: Grant,
      query: { readonly limit: number; readonly cursor: string | null },
    ): Effect.Effect<ExternalPostsPage, TokenRefused | RateLimited | Unavailable> =>
      Effect.gen(function* () {
        const accountId = grant.secret.account?.id;
        if (accountId === undefined || accountId === "") return yield* TokenRefused.make();
        const params = new URLSearchParams({
          limit: String(Math.min(Math.max(query.limit, 1), 40)),
          exclude_replies: "true",
          exclude_reblogs: "true",
          ...(query.cursor === null ? {} : { max_id: query.cursor }),
        });
        const answer = yield* read(
          grant.secret,
          `/api/v1/accounts/${encodeURIComponent(accountId)}/statuses?${params.toString()}`,
        );
        if (answer.status !== 200) return yield* readRefusal(answer);
        const statuses = yield* readAs(Schema.Array(Status))(answer);

        const items: ReadonlyArray<ExternalPost> = statuses.map((status) => {
          const mediaCount = status.media_attachments?.length ?? 0;
          let mediaType: ExternalPost["mediaType"];
          if (mediaCount > 1) {
            mediaType = "carousel";
          } else if (mediaCount === 1) {
            mediaType = "image";
          } else {
            mediaType = "text";
          }
          return {
            platformPostId: status.id,
            permalink: status.url ?? status.uri ?? null,
            text: textOf(status.content ?? ""),
            publishedAt: status.created_at === undefined ? null : createdAtOf(status),
            mediaType,
            likes: status.favourites_count ?? null,
            comments: status.replies_count ?? null,
            shares: status.reblogs_count ?? null,
          };
        });
        const last = statuses.at(-1);
        return {
          items,
          nextCursor:
            statuses.length >= Math.min(Math.max(query.limit, 1), 40) && last !== undefined
              ? last.id
              : null,
        };
      });

    // --- The inbox: answering comments, direct messages --------------------

    /**
     * Posts a status the inbox sends, under its call's Idempotency-Key. A
     * first send knows nothing went out before it, so a refusal is a
     * failure; a resumed one follows a run that may have made the status,
     * and only Mastodon's own refusal of what is sent (422, in its JSON)
     * proves none was made: anything else stays unknown.
     */
    const sendStatus = (
      secret: Secret,
      idempotencyKey: string,
      status: Readonly<Record<string, Schema.Json | undefined>>,
      mode: "send" | "resume",
      gone: FailureReason,
    ) =>
      Effect.gen(function* () {
        const sent = yield* api(secret, {
          method: "POST",
          path: "/api/v1/statuses",
          body: json(status),
          headers: { "idempotency-key": idempotencyKey },
        }).pipe(Effect.result);
        if (sent._tag === "Failure") {
          const failure = sent.failure;
          if (failure._tag === "TokenRefused") return yield* inboxRefused("reconnectNeeded");
          return failure.sent === "unsent"
            ? yield* inboxRefused("platformUnavailable")
            : unconfirmed("noResponse");
        }
        const answer = sent.success;
        if (answer.status === 200) {
          return Option.match(bodyAs(Status)(answer), {
            onNone: () => unconfirmed("noResponse"),
            onSome: (made): Sending => ({
              _tag: "Sent",
              platformReplyId: made.id,
              permalink: made.url ?? null,
            }),
          });
        }
        // The instance failed on the status itself: it may be there.
        if (answer.status >= 500 || answer.status === 408) return unconfirmed("noResponse");
        const ownError = Option.isSome(bodyAs(MastodonError)(answer));
        if (mode === "resume")
          return answer.status === 422 && ownError
            ? yield* inboxRefused("refused")
            : unconfirmed("interrupted");
        if ((answer.status === 401 || answer.status === 403) && ownError)
          return yield* inboxRefused("reconnectNeeded");
        if (answer.status === 429) return yield* inboxRefused("rateLimited");
        if (answer.status === 404 || answer.status === 410) return yield* inboxRefused(gone);

        return answer.status === 401 || answer.status === 403
          ? yield* inboxRefused("platformUnavailable")
          : yield* inboxRefused("refused");
      });

    /** Within the key's hour a resumed send goes again under the key; past it, nobody can tell. */
    const resumed = (startedAt: DateTime.Utc, send: Effect.Effect<Sending, InboxRefused>) =>
      Effect.flatMap(withinKey(startedAt), (within) =>
        within ? send : Effect.succeed(unconfirmed("interrupted")),
      );

    /** A read the inbox makes before a send: the token refused, or the instance unavailable. */
    const readForSend = (failure: TokenRefused | Unavailable | RateLimited) => {
      let reason: FailureReason;
      if (failure._tag === "TokenRefused") {
        reason = "reconnectNeeded";
      } else if (failure._tag === "RateLimited") {
        reason = "rateLimited";
      } else {
        reason = "platformUnavailable";
      }
      return InboxRefused.make({ reason });
    };

    /**
     * A reply to someone's comment: the comment read first (gone, it is
     * answered by nothing), its author's mention put first, as Mastodon
     * shows a reply to the people it mentions.
     */
    const answer = (
      call: InboxCall & { readonly platformCommentId: string },
      mode: "send" | "resume",
    ) =>
      Effect.gen(function* () {
        const found = yield* read(
          call.secret,
          `/api/v1/statuses/${encodeURIComponent(call.platformCommentId)}`,
        ).pipe(Effect.mapError(readForSend));
        if (found.status === 404 || found.status === 410) return yield* inboxRefused("commentGone");
        if (found.status !== 200) return yield* readForSend(readRefusal(found));
        const comment = yield* readAs(Status)(found).pipe(Effect.mapError(readForSend));
        const mention = `@${comment.account?.acct ?? ""}`;
        const text =
          mention === "@" || call.text.toLowerCase().startsWith(mention.toLowerCase())
            ? call.text
            : `${mention} ${call.text}`;
        return yield* sendStatus(
          call.secret,
          call.idempotencyKey,
          { status: text, in_reply_to_id: comment.id },
          mode,
          "commentGone",
        );
      });

    /** One page of the account's conversations, the latest first, and the next page's path on the instance. */
    const conversationsAt = (secret: Secret, path: string) =>
      Effect.gen(function* () {
        const listed = yield* read(secret, path);
        if (listed.status !== 200) return yield* readRefusal(listed);
        const conversations = yield* readAs(Schema.Array(Conversation))(listed);

        return { conversations, next: nextPageOf(listed, secret.account?.server ?? "") };
      });

    /**
     * A conversation's statuses, from its first: the status itself and
     * every one under it the account may see, with whether that is all.
     */
    const conversationThread = (secret: Secret, last: Status) =>
      Effect.gen(function* () {
        const contextAt = (id: string) =>
          Effect.gen(function* () {
            const answered = yield* read(
              secret,
              `/api/v1/statuses/${encodeURIComponent(id)}/context`,
            );
            if (answered.status === 404 || answered.status === 410)
              return Option.none<typeof Context.Type>();
            if (answered.status !== 200) return yield* readRefusal(answered);

            const context = yield* readAs(Context)(answered);

            return Option.some(context);
          });
        const opens = (status: Status) =>
          status.in_reply_to_id === undefined || status.in_reply_to_id === null;
        const around = yield* contextAt(last.id);
        if (Option.isNone(around)) return { complete: false, statuses: [last] };
        const [first] = around.value.ancestors ?? [];
        if (first === undefined) {
          return {
            complete: opens(last) && around.value.descendants.length < contextCeiling,
            statuses: [last, ...around.value.descendants],
          };
        }
        const whole = yield* contextAt(first.id);

        if (Option.isNone(whole))
          return { complete: false, statuses: [...(around.value.ancestors ?? []), last] };
        return {
          complete: opens(first) && whole.value.descendants.length < contextCeiling,
          statuses: [first, ...whole.value.descendants],
        };
      });

    /**
     * The account's direct messages: a direct message is a status of
     * `direct` visibility, which reaches the accounts it mentions. The
     * conversations (`GET /api/v1/conversations`, `read:statuses`) are read
     * the latest first, five pages of 40 at most, back to `messagesKept`;
     * one whose last status is not the revision Peal holds is read whole
     * from its first status's context. Only the direct statuses exchanged
     * with the conversation's accounts are its messages (a thread may hold
     * others').
     */
    const readMessages = (secret: Secret, revisions: ReadonlyMap<string, string | null>) =>
      Effect.gen(function* () {
        const own = secret.account?.id ?? "";
        const now = yield* DateTime.now;
        const since = DateTime.subtractDuration(now, messagesKept);
        const conversations: Array<ReadConversation> = [];
        let path: string | null = `/api/v1/conversations?limit=${conversationPage}`;
        let listedWhole = true;
        for (let page = 0; path !== null; page += 1) {
          if (page >= conversationPages) {
            listedWhole = false;
            break;
          }
          const listed: Listed = yield* conversationsAt(secret, path);
          let older = 0;
          for (const conversation of listed.conversations) {
            const last = conversation.last_status ?? null;
            if (last === null || DateTime.isLessThan(createdAtOf(last), since)) {
              older += 1;
              continue;
            }
            if (revisions.get(conversation.id) === last.id) continue;
            const whole = yield* conversationThread(secret, last);
            const statuses = new Map(whole.statuses.map((status) => [status.id, status]));
            if (!statuses.has(last.id)) statuses.set(last.id, last);
            const accounts = keyOfAccounts(
              conversation.accounts.map(({ id }) => id),
              own,
            );
            conversations.push({
              platformConversationId: conversation.id,
              participants: conversation.accounts
                .filter(({ id }) => id !== own)
                .map((account) => ({
                  platformId: account.id,
                  handle: account.acct,
                  displayName:
                    account.display_name === undefined ||
                    account.display_name === null ||
                    account.display_name === ""
                      ? null
                      : account.display_name,
                })),
              request: false,
              revision: last.id,
              complete: whole.complete,
              messages: statuses
                .values()
                .filter(
                  (status) =>
                    status.visibility === "direct" &&
                    keyOfAccounts(
                      [status.account?.id ?? "", ...(status.mentions ?? []).map(({ id }) => id)],
                      own,
                    ) === accounts &&
                    !DateTime.isLessThan(createdAtOf(status), since),
                )
                .map((status) => ({
                  platformMessageId: status.id,
                  fromSocialAccount: status.account?.id === own,
                  senderId: status.account?.id ?? null,
                  text: textOf(status.content ?? ""),
                  sentAt: createdAtOf(status),
                  files: status.media_attachments?.length ?? 0,
                }))
                .toArray(),
              deleted: [],
            });
          }
          // A page whose every conversation is older than what Peal keeps ends the read: the list is the latest first.
          path =
            listed.conversations.length > 0 && older === listed.conversations.length
              ? null
              : listed.next;
        }

        return { _tag: "Read" as const, listedWhole, conversations };
      });

    /**
     * A message in a conversation: a direct status answering its latest,
     * the conversation's accounts mentioned first where the text does not
     * name them, so it reaches them and no one else.
     */
    const message = (
      call: InboxCall & { readonly platformConversationId: string },
      mode: "send" | "resume",
    ) =>
      Effect.gen(function* () {
        if (call.platformConversationId.startsWith("direct:")) {
          const rawHandle = call.platformConversationId.slice("direct:".length).trim();
          if (rawHandle === "") return yield* inboxRefused("conversationGone");
          const mention = rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`;
          const text = call.text.toLowerCase().includes(mention.toLowerCase())
            ? call.text
            : `${mention} ${call.text}`;
          return yield* sendStatus(
            call.secret,
            call.idempotencyKey,
            { status: text, visibility: "direct" },
            mode,
            "conversationGone",
          );
        }
        let path: string | null = `/api/v1/conversations?limit=${conversationPage}`;
        let found: Conversation | undefined;
        for (
          let page = 0;
          path !== null && found === undefined && page < conversationPages;
          page += 1
        ) {
          const listed: Listed = yield* conversationsAt(call.secret, path).pipe(
            Effect.mapError(readForSend),
          );
          found = listed.conversations.find(
            (conversation) => conversation.id === call.platformConversationId,
          );
          path = listed.next;
        }
        if (found === undefined)
          return mode === "send"
            ? yield* inboxRefused("conversationGone")
            : unconfirmed("interrupted");
        const own = call.secret.account?.id ?? "";
        const missing = found.accounts
          .filter(({ id }) => id !== own)
          .map(({ acct }) => `@${acct}`)
          .filter((mention) => !call.text.toLowerCase().includes(mention.toLowerCase()));
        const text = missing.length === 0 ? call.text : `${missing.join(" ")} ${call.text}`;
        const latest = found.last_status?.id;
        return yield* sendStatus(
          call.secret,
          call.idempotencyKey,
          {
            status: text,
            visibility: "direct",
            ...(latest === undefined ? {} : { in_reply_to_id: latest }),
          },
          mode,
          "conversationGone",
        );
      });

    const deleteStatus = (secret: Secret, statusId: string) =>
      deleteBySecret(secret, statusId).pipe(
        Effect.asVoid,
        Effect.mapError((refusal) =>
          Match.value(refusal).pipe(
            Match.tags({
              TokenRefused: () => InboxRefused.make({ reason: "reconnectNeeded" }),
              RateLimited: () => InboxRefused.make({ reason: "rateLimited" }),
              Unavailable: () => InboxRefused.make({ reason: "platformUnavailable" }),
            }),
            Match.orElse(() => InboxRefused.make({ reason: "refused" })),
          ),
        ),
      );

    const editMessageStatus = (secret: Secret, statusId: string, text: string) =>
      Effect.gen(function* () {
        if (!/^\d+$/u.test(statusId)) return yield* InboxRefused.make({ reason: "refused" });
        const answer = yield* api(secret, {
          method: "PUT",
          path: `/api/v1/statuses/${statusId}`,
          body: json({ status: text }),
        }).pipe(Effect.mapError(() => InboxRefused.make({ reason: "platformUnavailable" })));
        if (answer.status === 401 || answer.status === 403) {
          return yield* InboxRefused.make({ reason: "reconnectNeeded" });
        }
        if (answer.status === 429) {
          return yield* InboxRefused.make({ reason: "rateLimited" });
        }
        if (answer.status < 200 || answer.status >= 300) {
          return yield* InboxRefused.make({ reason: "refused" });
        }
      });

    const inbox = {
      thread,
      reply: (call: InboxCall & { readonly platformCommentId: string }) => answer(call, "send"),
      findReply: (call: InboxCall & { readonly platformCommentId: string }) =>
        resumed(call.startedAt, answer(call, "resume")),
      deleteStatus,
      editMessageStatus,
      readMessages,
      sendMessage: (call: InboxCall & { readonly platformConversationId: string }) =>
        message(call, "send"),
      findMessage: (call: InboxCall & { readonly platformConversationId: string }) =>
        resumed(call.startedAt, message(call, "resume")),
    };

    const adapter: PlatformAdapter = {
      platform: "mastodon",
      capabilities: { server: true, threads: true, maxMedia: 4, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      publish,
      resume,
      remove,
      edit,
      pin,
      unpin,
      reply,
      findReply,
      postCounts,
      accountCounts,
      recentPosts,
      comments,
      listPosts,
    };
    return { adapter, inbox };
  });

/** The platform adapter alone: what the platforms' registry holds. */
export const mastodonAdapter = (settings: MastodonSettings) =>
  Effect.map(mastodonPlatform(settings), ({ adapter }) => adapter);

/** A call of the inbox's that sends: the token in force, the text, and the key every run of it shares. */
export interface InboxCall {
  readonly secret: Secret;
  readonly text: string;
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

/** How long direct messages are kept, and so how far back the conversations are read. */
const messagesKept = Duration.days(30);
/** The conversations a page lists at most (the reference's 40), and the pages a read goes through. */
const conversationPage = 40;
const conversationPages = 5;

const Conversation = Schema.Struct({
  id: Schema.NonEmptyString,
  accounts: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      acct: Schema.String,
      display_name: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    }),
  ),
  last_status: Status.pipe(Schema.NullOr, Schema.optionalKey),
});
type Conversation = typeof Conversation.Type;

interface Listed {
  readonly conversations: ReadonlyArray<Conversation>;
  readonly next: string | null;
}

/** The accounts a status is exchanged with, but the account's own: Mastodon keys a conversation by them. */
const keyOfAccounts = (ids: ReadonlyArray<string>, own: string) =>
  [...new Set(ids.filter((id) => id !== own && id !== ""))].toSorted().join(" ");

/** The address a `Link` header gives as `rel="next"`, as a path on the instance: a page elsewhere is never followed. */
const nextPageOf = (answer: PlatformAnswer, instance: string): string | null => {
  const header = answer.headers["link"];
  if (header === undefined || instance === "") return null;
  for (const part of header.split(",")) {
    const match = /<(?<target>[^>]*)>\s*;(?<params>.*)$/u.exec(part.trim());
    if (match?.groups !== undefined && /\brel="?next"?/u.test(match.groups["params"] ?? "")) {
      const next = URL.parse(match.groups["target"] ?? "");
      return next !== null && next.origin === new URL(instance).origin
        ? `${next.pathname}${next.search}`
        : null;
    }
  }
  return null;
};

const unconfirmed = (reason: "noResponse" | "interrupted"): Sending => ({
  _tag: "Unconfirmed",
  reason,
});
const inboxRefused = (reason: FailureReason) => Effect.fail(InboxRefused.make({ reason }));
