import { createHash, randomBytes } from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  AccountCounts,
  CallRefusal,
  CommentsRead,
  Grant,
  Outcome,
  PlatformAdapter,
  PostRead,
  PublishCall,
  Reached,
  ReplyCall,
} from "../Adapter.ts";
import { bodyAs, form, json, outage, readAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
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
// contract. Not ported yet: direct messages, the instance's media limits
// read before an upload.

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

const Registered = Schema.Struct({ client_id: Schema.NonEmptyString, client_secret: Schema.NonEmptyString });
const ServerMetadata = Schema.Struct({ scopes_supported: Schema.optionalKey(Schema.Array(Schema.String)) });
const Token = Schema.Struct({ access_token: Schema.NonEmptyString, scope: Schema.optionalKey(Schema.String) });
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
  url: Schema.optionalKey(Schema.NullOr(Schema.String)),
  uri: Schema.optionalKey(Schema.String),
  content: Schema.optionalKey(Schema.String),
  created_at: Schema.optionalKey(Schema.String),
  in_reply_to_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  favourites_count: Schema.optionalKey(Schema.Int),
  reblogs_count: Schema.optionalKey(Schema.Int),
  replies_count: Schema.optionalKey(Schema.Int),
  quotes_count: Schema.optionalKey(Schema.Int),
  account: Schema.optionalKey(
    Schema.Struct({ id: Schema.String, acct: Schema.String, display_name: Schema.optionalKey(Schema.String) }),
  ),
  media_attachments: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.String }))),
});
const Context = Schema.Struct({ descendants: Schema.Array(Status) });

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

/** A multipart form with one file and its description, as `POST /api/v2/media` takes it. */
const multipart = (file: { readonly bytes: Uint8Array; readonly contentType: string; readonly fileName: string }, description: string) => {
  const boundary = `peal-${randomBytes(12).toString("hex")}`;
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `${description === "" ? "" : `--${boundary}\r\nContent-Disposition: form-data; name="description"\r\n\r\n${description}\r\n`}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.byteLength + file.bytes.byteLength + tail.byteLength);
  body.set(head, 0);
  body.set(file.bytes, head.byteLength);
  body.set(tail, head.byteLength + file.bytes.byteLength);
  return { body, headers: { "content-type": `multipart/form-data; boundary=${boundary}`, accept: "application/json" } };
};

/** A status's HTML as plain text, for a comment's facts. */
const textOf = (html: string) =>
  html
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/p>\s*<p>/giu, "\n\n")
    .replace(/<[^>]+>/gu, "")
    .replace(/&amp;/gu, "&")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'");

export const mastodonAdapter = (settings: MastodonSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const apps = yield* MastodonApps;
    const now = () => Date.now();

    const instanceOfSecret = (secret: Secret) =>
      secret.account?.server === undefined || secret.account.server === null
        ? Effect.fail(new TokenRefused())
        : Effect.succeed(secret.account.server);

    const api = (
      secret: Secret,
      request: {
        readonly method: "GET" | "POST" | "PUT" | "DELETE";
        readonly path: string;
        readonly body?: { readonly body: Uint8Array; readonly headers: Readonly<Record<string, string>> };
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
          headers: { accept: "application/json", ...request.body?.headers, ...request.headers, authorization: `Bearer ${secret.accessToken}` },
          body: request.body?.body ?? null,
          ...(request.timeout === undefined ? {} : { timeout: request.timeout }),
          ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
        });
      });

    /** A refusal by its status, never the instance's words: 401 the token's; 429 and 5xx an outage; else what was sent. */
    const refusalOf = (answer: PlatformAnswer, as: "content" | "media" = "content"): CallRefusal => {
      const down = outage(answer, now());
      if (down !== null) return down;
      if (answer.status === 401) return new TokenRefused();
      const code = `http${answer.status}`;
      return as === "media" ? new MediaRefused({ code }) : new ContentRefused({ code });
    };
    const orUnanswered = (failure: TokenRefused | NoAnswer) => (failure._tag === "TokenRefused" ? failure : unanswered(failure));

    // --- Signing in -------------------------------------------------------

    /** A sign-in step the instance did not take: down (an outage, a rate limit) or failed. */
    const downOr = (answer: PlatformAnswer) =>
      outage(answer, now()) === null ? new SignInRefused({ reason: "failed" }) : new Unavailable({ code: `http${answer.status}` });

    const unreachable = (noAnswer: NoAnswer) =>
      noAnswer.reason === "unknownHost"
        ? new SignInRefused({ reason: "invalidServer" })
        : noAnswer.sent === "unsent" && noAnswer.reason !== "lookupFailed"
          ? new SignInRefused({ reason: "serverNotAllowed" })
          : unanswered(noAnswer);

    const scopesOf = (instance: string) =>
      http.send({ url: new URL("/.well-known/oauth-authorization-server", instance), method: "GET", headers: {}, body: null }).pipe(
        Effect.map((answer) =>
          answer.status === 200 && Option.exists(bodyAs(ServerMetadata)(answer), (meta) => (meta.scopes_supported ?? []).includes("profile"))
            ? profileScopes
            : legacyScopes,
        ),
        Effect.mapError(unreachable),
      );

    /** The instance's app for this address: registered the first time, again when an older one cannot read statuses. */
    const appFor = (instance: string, redirectUri: string) =>
      Effect.gen(function* () {
        const found = yield* apps.find(instance, redirectUri);
        if (Option.isSome(found) && found.value.scopes.split(" ").includes("read:statuses")) return found.value;
        const scopes = yield* scopesOf(instance);
        const answer = yield* http
          .send({
            url: new URL("/api/v1/apps", instance),
            method: "POST",
            // One redirect address, as a string: instances before 4.3 drop a list.
            ...json({ client_name: "Peal", redirect_uris: redirectUri, scopes, website: settings.website }),
          })
          .pipe(Effect.mapError(unreachable));
        if (answer.status !== 200) return yield* downOr(answer);
        const registered = yield* readAs(Registered)(answer).pipe(Effect.mapError(() => new SignInRefused({ reason: "failed" })));
        const app = { instance, redirectUri, clientId: registered.client_id, clientSecret: registered.client_secret, scopes };
        yield* apps.save(app);
        return app;
      });

    const start = ({ state, redirectUri, server }: { readonly state: string; readonly redirectUri: string; readonly server: string | null }) =>
      Effect.gen(function* () {
        const instance = Option.flatMap(Option.fromNullOr(server), instanceOf);
        if (Option.isNone(instance)) return yield* new SignInRefused({ reason: "invalidServer" });
        const app = yield* appFor(instance.value, redirectUri);
        const verifier = randomBytes(32).toString("base64url");
        const url = new URL("/oauth/authorize", instance.value);
        url.search = new URLSearchParams({
          client_id: app.clientId,
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
          redirect_uri: redirectUri,
          response_type: "code",
          scope: app.scopes,
          state,
        }).toString();
        return { url: url.href, kept: verifier, server: instance.value };
      });

    const complete = ({ code, redirectUri, kept, server }: { readonly code: string; readonly redirectUri: string; readonly kept: string; readonly server: string | null }) =>
      Effect.gen(function* () {
        if (server === null) return yield* new SignInRefused({ reason: "failed" });
        const app = yield* apps.find(server, redirectUri);
        if (Option.isNone(app)) return yield* new SignInRefused({ reason: "failed" });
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
          return yield* tokenAnswer.status === 400 || tokenAnswer.status === 401 ? new SignInRefused({ reason: "denied" }) : downOr(tokenAnswer);
        }
        const token = yield* readAs(Token)(tokenAnswer).pipe(Effect.mapError(() => new SignInRefused({ reason: "failed" })));
        const secret: Secret = { accessToken: token.access_token, refreshToken: null, account: { id: "", server } };
        const accountAnswer = yield* api(secret, { method: "GET", path: "/api/v1/accounts/verify_credentials" }).pipe(
          Effect.mapError(() => new Unavailable({ code: "noAnswer" })),
        );
        if (accountAnswer.status !== 200) return yield* downOr(accountAnswer);
        const account = yield* readAs(Account)(accountAnswer).pipe(Effect.mapError(() => new SignInRefused({ reason: "failed" })));
        const host = new URL(server).host;
        const reached: Reached = {
          // An account's id is unique on its instance only: `<id>@<host>`.
          platformAccountId: `${account.id}@${host}`,
          handle: `@${account.username}@${host}`,
          displayName: account.display_name === undefined || account.display_name.trim() === "" ? null : account.display_name,
          avatarUrl: account.avatar_static ?? null,
          secret: { accessToken: token.access_token, refreshToken: null, account: { id: account.id, server } },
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
          const file = yield* files.deliver({ workspaceId: call.workspaceId, assetId: attached.assetId });
          if (file.kind === "document") return yield* new MediaRefused({ code: "unsupportedType" });
          const bytes = yield* files.bytes(file);
          const answer = yield* api(call.grant.secret, {
            method: "POST",
            path: "/api/v2/media",
            body: multipart({ bytes, contentType: file.contentType, fileName: file.fileName }, attached.altText),
            timeout: Duration.minutes(5),
          }).pipe(Effect.mapError(orUnanswered));
          if (answer.status !== 200 && answer.status !== 202) return yield* refusalOf(answer, "media");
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
          const answer = yield* api(secret, { method: "GET", path: `/api/v1/media/${encodeURIComponent(mediaId)}` }).pipe(
            Effect.mapError(orUnanswered),
          );
          if (answer.status === 200) return;
          if (answer.status === 422) return yield* new MediaRefused({ code: "processingFailed" });
          if (answer.status !== 206) return yield* refusalOf(answer, "media");
        }
        return yield* new Unavailable({ code: "mediaProcessing" });
      });

    /** The status's parameters the target's options give, each only where chosen. */
    const optionsOf = (call: PublishCall) => {
      const options = call.options?.platform === "mastodon" ? call.options : undefined;
      return {
        ...(options?.visibility === undefined ? {} : { visibility: options.visibility }),
        ...(options?.contentWarning === undefined ? {} : { spoiler_text: options.contentWarning }),
        ...(options?.sensitive === undefined ? {} : { sensitive: options.sensitive }),
        ...(options?.language === undefined ? {} : { language: options.language }),
        ...(options?.quotePolicy === undefined ? {} : { quote_approval_policy: options.quotePolicy }),
      };
    };

    /** Posts a status under the call's Idempotency-Key, which the instance keeps an hour. */
    const postStatus = (secret: Secret, idempotencyKey: string, status: Record<string, unknown>) =>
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
          ? { _tag: "Live", platformPostId: posted.value.id, permalink: posted.value.url ?? posted.value.uri ?? null }
          : { _tag: "Unknown", reason: "unreadableResponse" };
        return outcome;
      });

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        // "If media_ids[] is provided, poll cannot be used": scheduling keeps a poll's post without files.
        const mediaIds = call.poll === null ? yield* uploads(call) : [];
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

    /** Within the key's hour, sending again with it answers the status the first call made, if it did. */
    const withinKey = (startedAt: DateTime.Utc) =>
      Effect.map(DateTime.now, (at) => DateTime.isLessThan(at, DateTime.addDuration(startedAt, idempotencyWindow)));

    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        if (yield* withinKey(call.startedAt)) return yield* publish(call);
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    const remove = (call: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!/^\d+$/u.test(call.platformPostId)) return yield* new ContentRefused({ code: "invalidPlatformId" });
        const answer = yield* api(call.grant.secret, {
          method: "DELETE",
          path: `/api/v1/statuses/${call.platformPostId}`,
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => (noAnswer.sent === "unsent" ? Effect.fail(unanswered(noAnswer)) : Effect.die(noAnswer))));
        if (answer.status === 404) return { alreadyGone: true };
        if (answer.status !== 200) return yield* refusalOf(answer);
        return { alreadyGone: false };
      });

    const edit = (call: { readonly grant: Grant; readonly platformPostId: string; readonly text: string }) =>
      Effect.gen(function* () {
        if (!/^\d+$/u.test(call.platformPostId)) return yield* new ContentRefused({ code: "invalidPlatformId" });
        // An edit lists the files to keep: those the status shows now.
        const current = yield* api(call.grant.secret, { method: "GET", path: `/api/v1/statuses/${call.platformPostId}` }).pipe(
          Effect.mapError(orUnanswered),
        );
        if (current.status !== 200) return yield* refusalOf(current);
        const shown = yield* readAs(Status)(current);
        const answer = yield* api(call.grant.secret, {
          method: "PUT",
          path: `/api/v1/statuses/${call.platformPostId}`,
          body: json({ status: call.text, media_ids: (shown.media_attachments ?? []).map((media) => media.id) }),
        }).pipe(Effect.catchTag("NoAnswer", (noAnswer) => (noAnswer.sent === "unsent" ? Effect.fail(unanswered(noAnswer)) : Effect.die(noAnswer))));
        if (answer.status !== 200) return yield* refusalOf(answer);
      });

    const reply = (call: ReplyCall) =>
      call.kind === "repost"
        ? // Reblogging a status twice answers the same reblog: safe to send again.
          Effect.gen(function* () {
            const answer = yield* api(call.grant.secret, { method: "POST", path: `/api/v1/statuses/${call.platformPostId}/reblog` }).pipe(
              Effect.catchTag("NoAnswer", (noAnswer) => Effect.succeed(noAnswer)),
            );
            if ("_tag" in answer) return yield* unknownOutcome(answer);
            if (answer.status !== 200) return yield* refusalOf(answer);
            const reblog = bodyAs(Status)(answer);
            const outcome: Outcome = Option.isSome(reblog)
              ? { _tag: "Live", platformPostId: reblog.value.id, permalink: reblog.value.url ?? null }
              : { _tag: "Unknown", reason: "unreadableResponse" };
            return outcome;
          })
        : postStatus(call.grant.secret, call.idempotencyKey, { status: call.text ?? "", in_reply_to_id: call.platformPostId });

    const findReply = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (call.kind === "repost" || (yield* withinKey(call.startedAt))) return yield* reply(call);
        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        return unknown;
      });

    // --- Reading ----------------------------------------------------------

    const read = (secret: Secret, path: string) =>
      api(secret, { method: "GET", path, maxBytes: 2 * 1024 * 1024 }).pipe(Effect.mapError(orUnanswered));
    const readRefusal = (answer: PlatformAnswer) => {
      const refusal = refusalOf(answer);
      return refusal._tag === "TokenRefused" || refusal._tag === "RateLimited" ? refusal : new Unavailable({ code: `http${answer.status}` });
    };

    const postCounts = (grant: Grant, platformPostId: string) =>
      Effect.gen(function* () {
        const answer = yield* read(grant.secret, `/api/v1/statuses/${encodeURIComponent(platformPostId)}`);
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

    const comments = (grant: Grant, platformPostId: string) =>
      Effect.gen(function* () {
        const answer = yield* read(grant.secret, `/api/v1/statuses/${encodeURIComponent(platformPostId)}/context`);
        if (answer.status === 404) return { comments: [], complete: true } satisfies CommentsRead;
        if (answer.status !== 200) return yield* readRefusal(answer);
        const { descendants } = yield* readAs(Context)(answer);
        const own = grant.secret.account?.id ?? "";
        const host = new URL(grant.secret.account?.server ?? "https://invalid").host;
        const found: CommentsRead = {
          comments: descendants.map((status) => ({
            platformCommentId: status.id,
            inReplyTo: status.in_reply_to_id === platformPostId ? null : (status.in_reply_to_id ?? null),
            text: textOf(status.content ?? ""),
            authorId: status.account?.id ?? "",
            authorHandle: `@${status.account?.acct.includes("@") === true ? status.account.acct : `${status.account?.acct ?? ""}@${host}`}`,
            authorName: status.account?.display_name === undefined || status.account.display_name === "" ? null : status.account.display_name,
            permalink: status.url ?? null,
            createdAt: DateTime.make(status.created_at ?? "").pipe(Option.getOrElse(() => DateTime.makeUnsafe(0))),
            fromAccount: status.account?.id === own,
          })),
          complete: true,
        };
        return found;
      });

    const adapter: PlatformAdapter = {
      platform: "mastodon",
      capabilities: { server: true, threads: true, maxMedia: 4, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      publish,
      resume,
      remove,
      edit,
      reply,
      findReply,
      postCounts,
      accountCounts,
      comments,
    };
    return adapter;
  });
