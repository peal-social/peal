import {
  appendMediaUpload,
  createMediaMetadata,
  createPosts,
  type CreatePostsRequest,
  deletePosts,
  finalizeMediaUpload,
  getMediaUploadStatus,
  getUsersMe,
  initializeMediaUpload,
  repostPost,
} from "@distilled.cloud/x/x";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type { XOptions } from "peal-domain-publishing/Rules/TargetOptions";
import {
  operatorRefusalCodes,
  platformRefusalCodes,
} from "peal-domain-publishing/Send/RefusalCodes";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  CallRefusal,
  Grant,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  Renewed,
  ReplyCall,
} from "../Adapter.ts";
import { CallNotes } from "../CallNotes.ts";
import { bodyAs, form, readAs, unanswered, unknownOutcome } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import {
  basicOf,
  clientErrors,
  type OAuthClient,
  randomText,
  scopesOf,
  TokenAnswer,
  TokenError,
} from "../OAuthCode.ts";
import { sha256Base64Url } from "../PlatformCrypto.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { type Failed, kindOf, onX, says, xRetryAfter, type XProblem } from "./XApi.ts";
import { isSamePost } from "./XMatch.ts";
import { getX, linksOf, PostList, repliedTo, rfc3339, shownText } from "./XRest.ts";
import type { XSettings } from "./XSettings.ts";

// X, with OAuth 2's authorization code and PKCE (S256), as a confidential
// client (Basic credentials at the token endpoint). Access tokens last two
// hours; the refresh token `offline.access` gives works once, each refresh
// answering the next. Posts, uploads and reposts are the SDK's
// (`@distilled.cloud/x`, through `XApi.ts`); the token calls, which the SDK
// has none of, and the reads that name fields (`XRest.ts`) are written
// here. From the old server's `x-authorizer.ts`, `x-client.ts`,
// `x-refusal.ts`, `x-live-post.ts` and `x-post-match.ts`.
//
// X bills the server's app per call: a 402 or a `usage-capped` problem is
// the operator's to fix (`operatorRefusalCodes`), never the account's. X
// has no idempotency key: a post whose answer was lost is looked for among
// the account's posts since the call started, and never sent again.

/**
 * What Peal asks an account for: reading and writing posts (a post needs
 * `tweet.read`, `tweet.write` and `users.read`), uploading media
 * (`media.write`), and `offline.access` for the refresh token.
 */
export const xScopes = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "media.write",
  "offline.access",
] as const;

/** A refresh token kept in use: Peal renews the set a month after each renewal. */
const keepAlive = Duration.days(30);

// X advises appending at most 5 MB at a time; the SDK sends a segment as
// base64 in JSON, a third larger: 2 MiB of the file a segment.
const segmentBytes = 2 * 1024 * 1024;

// An appended segment that failed for now is sent again a couple of times
// under its own index, which X takes once.
const segmentRetry = { schedule: Schedule.exponential("500 millis"), times: 2 };

// How far before the call the look-up searches, for clocks that disagree a little.
const clockSkew = Duration.minutes(2);

// The account's posts a look-up reads: one page, the newest.
const recentPosts = 20;

// X's post ids are 64-bit integers, written as strings.
const postId = /^\d{1,20}$/u;

const imageTypes: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);

/** The fields of a post's body its options fill. */
const optionFields: ReadonlySet<string> = new Set([
  "community_id",
  "made_with_ai",
  "paid_partnership",
  "reply_settings",
  "share_with_followers",
]);

const permalinkOf = (id: string) => `https://x.com/i/status/${encodeURIComponent(id)}`;

/**
 * Whether X's answer points at one of the post's options: the parameter or
 * field it names, a parameter its errors list, the community it is about,
 * or its words naming the field. X documents no other refusal of them.
 */
const blamesOptions = (problem: XProblem): boolean =>
  [problem.parameter, problem.field].some(
    (named) => named !== undefined && optionFields.has(named),
  ) ||
  (problem.errors ?? []).some(({ parameters }) =>
    Object.keys(parameters ?? {}).some((named) => optionFields.has(named)),
  ) ||
  problem.resource_type === "community" ||
  [...optionFields].some((named) => says(problem, named));

/** What X calls each kind of file it takes in a post. */
const categoryOf = (file: { readonly kind: string; readonly contentType: string }) => {
  if (file.kind === "video") return "tweet_video";
  if (file.contentType === "image/gif") return "tweet_gif";
  return file.kind === "image" && imageTypes.has(file.contentType) ? "tweet_image" : null;
};

interface PostOptions {
  readonly fields: Partial<CreatePostsRequest>;
  readonly optioned: boolean;
}

/** The post's body fields its options give, each only where it says more than X's default. */
const withOptions = (call: PublishCall, hasMedia: boolean): PostOptions => {
  const options: XOptions | undefined = call.options?.platform === "x" ? call.options : undefined;
  if (options === undefined) return { fields: {}, optioned: false };
  const first = call.replyTo === null;
  const fields: Partial<CreatePostsRequest> = {
    // Who may reply and the community are the thread's first post's; a reply is in its parent's conversation.
    ...(first && options.replySettings !== undefined
      ? { reply_settings: options.replySettings }
      : {}),
    ...(first && options.communityId !== undefined ? { community_id: options.communityId } : {}),
    ...(first && options.communityId !== undefined && options.shareWithFollowers === true
      ? { share_with_followers: true }
      : {}),
    ...(options.paidPartnership === true ? { paid_partnership: true } : {}),
    ...(hasMedia && options.madeWithAi === true ? { made_with_ai: true } : {}),
  };
  return { fields, optioned: Object.keys(fields).length > 0 };
};

export const xAdapter = (settings: XSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const baseUrl = settings.api.origin;
    const now = () => DateTime.toEpochMillis(DateTime.nowUnsafe());

    /** One SDK call under the grant's access token, over the guarded client. */
    const sdk = <A, E extends { readonly _tag: string }, R>(
      secret: Secret,
      effect: Effect.Effect<A, E, R>,
      limits: Parameters<typeof onX>[2] = {},
    ) =>
      effect.pipe(
        onX(baseUrl, secret.accessToken, limits),
        Effect.provideService(PlatformHttp, http),
      );

    /** The account a grant reaches: X's user id. */
    const userOf = (secret: Secret) =>
      secret.account === undefined || secret.account.id === ""
        ? Effect.fail(TokenRefused.make())
        : Effect.succeed(secret.account.id);

    /**
     * What X's refusal means, from its status, its problem's kind and its
     * rate limit headers; X's words are read for the few refusals it names
     * no other way, never kept. `call` says which call was refused: an
     * upload (`media`), the post, or a later part of a thread (`reply`).
     */
    const refusalOf = (
      failed: Failed,
      call: "media" | "post" | "reply",
      optioned = false,
    ): CallRefusal => {
      if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
      if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
      const { status, problem, headers } = failed;
      const kind = kindOf(problem);
      // The app reached its spending cap, or used up its credits: X takes
      // nothing from it until the operator pays. Never the account's fault.
      if (kind === "usage-capped")
        return Unavailable.make({ code: operatorRefusalCodes.usageCapped });
      if (status === 402) return Unavailable.make({ code: operatorRefusalCodes.creditsDepleted });
      // X's own 401 comes as its problem; a bare one is a page from something on the way, not the token's.
      if (status === 401) {
        return problem.type !== undefined || problem.title !== undefined
          ? TokenRefused.make()
          : Unavailable.make({ code: "http401" });
      }
      if (status === 429)
        return RateLimited.make({ code: null, retryAfterMillis: xRetryAfter(headers, now()) });
      if (status >= 500) return Unavailable.make({ code: `http${status}` });
      // On self-serve access X takes a reply only from an account the post's author mentioned or quoted.
      if (call === "reply" && status === 403 && says(problem, "reply")) {
        return ContentRefused.make({ code: platformRefusalCodes.repliesNotAllowed });
      }
      if (says(problem, "duplicate")) return ContentRefused.make({ code: "duplicate" });
      if (says(problem, "video longer than")) return MediaRefused.make({ code: "videoTooLong" });
      if (
        optioned &&
        call !== "media" &&
        (status === 400 || status === 403) &&
        blamesOptions(problem)
      ) {
        return ContentRefused.make({ code: "optionRefused" });
      }
      const code = kind ?? `http${status}`;
      return call === "media" ? MediaRefused.make({ code }) : ContentRefused.make({ code });
    };

    // --- Signing in -------------------------------------------------------

    const tokenCall = (fields: Readonly<Record<string, string>>, override?: OAuthClient | null) => {
      const client = override ?? settings.client;
      const body = form({ ...fields, client_id: client.clientId });
      return http.send({
        url: new URL("/2/oauth2/token", settings.api),
        method: "POST",
        headers: { ...body.headers, authorization: basicOf(client) },
        body: body.body,
      });
    };

    const errorOf = (answer: PlatformAnswer) =>
      Option.getOrNull(Option.map(bodyAs(TokenError)(answer), ({ error }) => error));

    const lifetimeOf = (expiresIn: number | undefined, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt: DateTime.addDuration(
        at,
        Duration.seconds(expiresIn !== undefined && expiresIn > 0 ? expiresIn : 7200),
      ),
      renewAt: DateTime.addDuration(at, keepAlive),
    });

    const start = ({
      state,
      redirectUri,
      client,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly client?: OAuthClient | null;
    }) =>
      Effect.gen(function* () {
        const verifier = randomText();
        const url = new URL(settings.authorization);
        url.search = new URLSearchParams({
          client_id: client?.clientId ?? settings.client.clientId,
          code_challenge: yield* sha256Base64Url(verifier),
          code_challenge_method: "S256",
          redirect_uri: redirectUri,
          response_type: "code",
          scope: xScopes.join(" "),
          state,
        }).toString();

        return { url: url.href, kept: verifier, server: null };
      });

    const complete = ({
      code,
      redirectUri,
      kept,
      client,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly kept: string;
      readonly client?: OAuthClient | null;
    }) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const answer = yield* tokenCall(
          {
            code,
            code_verifier: kept,
            grant_type: "authorization_code",
            redirect_uri: redirectUri,
          },
          client,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status === 429 || answer.status >= 500)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        if (answer.status === 402)
          return yield* Unavailable.make({ code: operatorRefusalCodes.creditsDepleted });
        if (answer.status !== 200) {
          const error = errorOf(answer);
          if (error !== null && clientErrors.has(error))
            return yield* Unavailable.make({ code: "clientRefused" });
          return yield* SignInRefused.make({
            reason: answer.status === 400 || answer.status === 401 ? "denied" : "failed",
          });
        }
        const token = yield* readAs(TokenAnswer)(answer).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );
        const scopes = scopesOf(token, xScopes);
        if (!["tweet.read", "tweet.write", "users.read"].every((scope) => scopes.includes(scope))) {
          return yield* SignInRefused.make({ reason: "denied" });
        }
        const bare: Secret = {
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? null,
        };
        const me = yield* sdk(bare, getUsersMe({ user_fields: ["profile_image_url"] })).pipe(
          Effect.mapError((failed) => {
            if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
            const refusal = refusalOf(failed, "post");
            return refusal._tag === "Unavailable" || refusal._tag === "RateLimited"
              ? Unavailable.make({
                  code: refusal._tag === "Unavailable" ? refusal.code : "http429",
                })
              : SignInRefused.make({ reason: "failed" });
          }),
        );
        if (me.data === undefined) return yield* SignInRefused.make({ reason: "failed" });

        const reached: Reached = {
          platformAccountId: me.data.id,
          handle: `@${me.data.username}`,
          displayName: me.data.name.trim() === "" ? null : me.data.name,
          avatarUrl: me.data.profile_image_url ?? null,
          secret: { ...bare, account: { id: me.data.id, server: null } },
          lifetime: lifetimeOf(token.expires_in, at),
          scopes,
        };
        return [reached];
      });

    /**
     * A refresh answers the next access token and the next refresh token:
     * the one sent no longer works, so the answer is saved before anything
     * uses it (`renewAndSave`). A refusal naming the operator's client, an
     * unpaid app, an outage or no answer keeps the set; any other refusal
     * is the refresh token's, revoked or spent.
     */
    const renew = (grant: Grant) =>
      Effect.gen(function* () {
        const refreshToken = grant.secret.refreshToken;
        if (refreshToken === null || refreshToken === "") return yield* TokenRefused.make();
        const at = yield* DateTime.now;
        const answer = yield* tokenCall(
          {
            grant_type: "refresh_token",
            refresh_token: refreshToken,
          },
          grant.client,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status === 429 || answer.status >= 500)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        if (answer.status === 402)
          return yield* Unavailable.make({ code: operatorRefusalCodes.creditsDepleted });
        if (answer.status !== 200) {
          const error = errorOf(answer);
          if (error !== null && clientErrors.has(error))
            return yield* Unavailable.make({ code: "clientRefused" });
          // Only X's OAuth refusal, or a 400 or 401, is the refresh token's; another status is something on the way.
          return yield* error !== null || answer.status === 400 || answer.status === 401
            ? TokenRefused.make()
            : Unavailable.make({ code: `http${answer.status}` });
        }
        // The refresh token sent is spent: an answer that cannot be read lost the session.
        const token = yield* readAs(TokenAnswer)(answer).pipe(
          Effect.mapError(() => TokenRefused.make()),
        );

        const renewed: Renewed = {
          secret: {
            ...grant.secret,
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? refreshToken,
          },
          lifetime: lifetimeOf(token.expires_in, at),
          scopes: scopesOf(token, grant.secret.scopes ?? xScopes),
        };
        return renewed;
      });

    /** Takes the grant back at X: the refresh token, which revokes its access tokens with it. Best effort, ten seconds. */
    const revoke = (grant: Grant) =>
      Effect.gen(function* () {
        const client = grant.client ?? settings.client;
        const token = grant.secret.refreshToken ?? grant.secret.accessToken;
        const body = form({
          token,
          token_type_hint: grant.secret.refreshToken === null ? "access_token" : "refresh_token",
          client_id: client.clientId,
        });
        const answer = yield* http
          .send({
            url: new URL("/2/oauth2/revoke", settings.api),
            method: "POST",
            headers: { ...body.headers, authorization: basicOf(client) },
            body: body.body,
            timeout: Duration.seconds(10),
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status !== 200) return yield* Unavailable.make({ code: `http${answer.status}` });
      });

    // --- Publishing -------------------------------------------------------

    /** Waits while X processes a file: done, failed, or still going after the polls allowed (unavailable: nothing posted). */
    const processed = (
      secret: Secret,
      mediaId: string,
      first:
        | { readonly state?: string | undefined; readonly check_after_secs?: number | undefined }
        | undefined,
    ) =>
      Effect.gen(function* () {
        let info = first;
        for (let poll = 0; poll < settings.processingPolls; poll += 1) {
          if (info === undefined || info.state === undefined || info.state === "succeeded") return;
          if (info.state === "failed")
            return yield* MediaRefused.make({ code: "processingFailed" });
          const after = info.check_after_secs;
          yield* Effect.sleep(
            after !== undefined && after > 0 ? Duration.seconds(after) : settings.processingPoll,
          );
          const status = yield* sdk(secret, getMediaUploadStatus({ media_id: mediaId })).pipe(
            Effect.mapError((failed) => refusalOf(failed, "media")),
          );
          info = status.data?.processing_info;
        }
        return yield* Unavailable.make({ code: "mediaProcessing" });
      });

    /**
     * One file up to X in segments (`initialize`, `append` by index,
     * `finalize`), read a segment at a time from the media store, then its
     * alt text, then its processing waited for. An upload nothing uses is
     * harmless: these steps may be made again.
     */
    const upload = (call: PublishCall, attached: PublishCall["media"][number]) =>
      Effect.scoped(
        Effect.gen(function* () {
          const secret = call.grant.secret;
          const file = yield* files.deliver({
            workspaceId: call.workspaceId,
            assetId: attached.assetId,
          });
          // One of the process's upload slots for the whole file, held until the upload ends.
          yield* files.hold(file);
          const category = categoryOf(file);
          if (category === null) return yield* MediaRefused.make({ code: "unsupportedType" });
          const asMedia = Effect.mapError((failed: Failed) => refusalOf(failed, "media"));
          const initialized = yield* sdk(
            secret,
            initializeMediaUpload({
              media_category: category,
              media_type: file.contentType,
              total_bytes: file.byteSize,
            }),
          ).pipe(asMedia);
          const mediaId = initialized.data?.id;
          if (mediaId === undefined) return yield* Unavailable.make({ code: "unreadableAnswer" });
          for (
            let index = 0, offset = 0;
            offset < file.byteSize;
            index += 1, offset += segmentBytes
          ) {
            const bytes = yield* files.slice(file, {
              start: offset,
              end: Math.min(offset + segmentBytes, file.byteSize),
            });
            yield* sdk(
              secret,
              appendMediaUpload({
                id: mediaId,
                segment_index: index,
                media: Buffer.from(bytes).toString("base64"),
              }),
              {
                timeout: Duration.minutes(2),
              },
            ).pipe(
              asMedia,
              Effect.retry({
                ...segmentRetry,
                while: (refusal) =>
                  refusal._tag === "Unavailable" &&
                  refusal.code !== operatorRefusalCodes.creditsDepleted,
              }),
            );
          }
          const finalized = yield* sdk(secret, finalizeMediaUpload({ id: mediaId }), {
            timeout: Duration.minutes(1),
          }).pipe(asMedia);
          if (attached.altText.trim() !== "") {
            const described = sdk(
              secret,
              createMediaMetadata({
                id: mediaId,
                metadata: { alt_text: { text: attached.altText } },
              }),
            ).pipe(asMedia);
            // A video's alt text X may not take, which is no reason to hold the post back.
            yield* file.kind === "video" ? described.pipe(Effect.ignore) : described;
          }
          yield* processed(secret, mediaId, finalized.data?.processing_info);

          return { mediaId, kind: file.kind, gif: file.contentType === "image/gif" };
        }),
      );

    const uploads = (call: PublishCall) =>
      Effect.gen(function* () {
        if (call.media.length > 4) return yield* MediaRefused.make({ code: "tooManyFiles" });
        const ids: Array<string> = [];
        let alone = false;
        for (const attached of call.media) {
          const uploaded = yield* upload(call, attached);
          alone ||= uploaded.kind === "video" || uploaded.gif;
          ids.push(uploaded.mediaId);
        }
        // A post shows up to four images, or one GIF, or one video.
        if (alone && ids.length > 1) return yield* MediaRefused.make({ code: "mixedMedia" });

        return ids;
      });

    /**
     * The step that makes the post visible: `POST /2/tweets`. No answer, a
     * 5xx or an answer Peal cannot read may mean it is live: unknown, never
     * sent again.
     */
    const create = (
      secret: Secret,
      request: CreatePostsRequest,
      call: "post" | "reply",
      optioned: boolean,
    ) =>
      sdk(secret, createPosts(request)).pipe(
        Effect.map((created): Outcome =>
          created.data === undefined
            ? { _tag: "Unknown", reason: "unreadableResponse" }
            : {
                _tag: "Live",
                platformPostId: created.data.id,
                permalink: permalinkOf(created.data.id),
              },
        ),
        Effect.catch((failed: Failed) => {
          if (failed._tag === "NoAnswer") return unknownOutcome(failed.noAnswer);
          if (failed._tag === "Unreadable")
            return Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" });
          if (failed.status >= 500)
            return Effect.succeed<Outcome>({ _tag: "Unknown", reason: "noResponse" });
          return Effect.fail(refusalOf(failed, call, optioned));
        }),
      );

    const publish = (call: PublishCall) =>
      Effect.gen(function* () {
        // A poll goes with the first part only, never with files: scheduling refuses both.
        const mediaIds = call.poll === null ? yield* uploads(call) : [];
        const { fields, optioned } = withOptions(call, mediaIds.length > 0);
        const request: CreatePostsRequest = {
          // A post may be its files alone: then it has no text at all.
          ...(call.text.trim() === "" ? {} : { text: call.text }),
          ...(mediaIds.length > 0 ? { media: { media_ids: mediaIds } } : {}),
          ...(call.poll === null
            ? {}
            : {
                poll: {
                  duration_minutes: call.poll.durationMinutes,
                  options: [...call.poll.choices],
                },
              }),
          ...(call.replyTo === null
            ? {}
            : { reply: { in_reply_to_tweet_id: call.replyTo.parent } }),
          ...fields,
        };
        // Noted before the visible step goes: a resume that finds no note knows nothing went.
        yield* notes.note(call.idempotencyKey, "post");
        return yield* create(
          call.grant.secret,
          request,
          call.replyTo === null ? "post" : "reply",
          optioned,
        );
      });

    /**
     * The account's posts since `since`, the newest first, one page: none
     * when X could not be read, which settles nothing. A refused token is
     * the gate's to renew.
     */
    const recentOf = (secret: Secret, since: DateTime.Utc, replies: boolean) =>
      Effect.gen(function* () {
        const user = yield* userOf(secret);
        const answer = yield* getX(
          http,
          settings.api,
          secret.accessToken,
          `/2/users/${encodeURIComponent(user)}/tweets`,
          {
            exclude: replies ? "retweets" : "replies,retweets",
            max_results: String(recentPosts),
            start_time: since.pipe(
              DateTime.subtractDuration(clockSkew),
              DateTime.toEpochMillis,
              rfc3339,
            ),
            "tweet.fields": "attachments,display_text_range,entities,referenced_tweets,created_at",
          },
        ).pipe(Effect.option);
        if (Option.isNone(answer)) return Option.none();
        if (answer.value.status === 401) return yield* TokenRefused.make();

        if (answer.value.status !== 200) return Option.none();
        return Option.map(bodyAs(PostList)(answer.value), ({ data }) => data ?? []);
      });

    /**
     * Looks for the call's post among the account's posts since it started:
     * the same text as X shows it, linking to the same addresses, with as
     * many files, answering what the part answers. Found, it is live; not
     * found proves nothing (X may not list it yet): unknown, never sent
     * again.
     */
    const resume = (call: PublishCall) =>
      Effect.gen(function* () {
        // No note: the call stopped before the post was sent, which is safe to send now.
        const kept = yield* notes.read(call.idempotencyKey);
        if (Option.isNone(kept)) return yield* publish(call);
        const listed = yield* recentOf(call.grant.secret, call.startedAt, call.replyTo !== null);

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        if (Option.isNone(listed)) return unknown;
        const found = listed.value.filter(
          (post) =>
            isSamePost(call.text, { text: shownText(post), linksTo: linksOf(post) }) &&
            (post.attachments?.media_keys ?? []).length ===
              (call.poll === null ? call.media.length : 0) &&
            repliedTo(post) === (call.replyTo?.parent ?? null),
        );
        // Two posts the same in every way settle nothing.
        const [only, ...others] = found;
        if (only === undefined || others.length > 0) return unknown;
        const live: Outcome = {
          _tag: "Live",
          platformPostId: only.id,
          permalink: permalinkOf(only.id),
        };
        return live;
      });

    /**
     * Deletes a post (`DELETE /2/tweets/{id}`). A post X says it does not
     * have (its `resource-not-found` problem, on a 404 or beside a 200) is
     * already gone; a 404 without it may come from anything on the way.
     */
    const remove = (change: { readonly grant: Grant; readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!postId.test(change.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        const answer = yield* sdk(
          change.grant.secret,
          deletePosts({ id: change.platformPostId }),
        ).pipe(
          Effect.map((deleted) => ({ _tag: "Done" as const, deleted })),
          Effect.catch((failed: Failed) => Effect.succeed({ _tag: "Failed" as const, failed })),
        );
        if (answer._tag === "Done") {
          if (answer.deleted.data?.deleted === true) return { alreadyGone: false };
          if (
            (answer.deleted.errors ?? []).some(
              (error) => error.type?.endsWith("/resource-not-found") === true,
            )
          )
            return { alreadyGone: true };
          return yield* ContentRefused.make({ code: "notDeleted" });
        }
        const { failed } = answer;
        // A deletion that may have gone through is made again by its run: deleting twice is safe.
        if (failed._tag === "NoAnswer")
          return yield* failed.noAnswer.sent === "unsent"
            ? unanswered(failed.noAnswer)
            : Effect.die(failed.noAnswer);
        if (failed._tag === "Answered" && failed.status === 404) {
          return kindOf(failed.problem) === "resource-not-found"
            ? { alreadyGone: true }
            : yield* Unavailable.make({ code: "http404" });
        }
        return yield* refusalOf(failed, "post");
      });

    /** The account's own reply under its post, or its repost of it (reposting twice answers the same repost). */
    const reply = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (!postId.test(call.platformPostId))
          return yield* ContentRefused.make({ code: "invalidPlatformId" });
        if (call.kind === "comment") {
          yield* notes.note(call.idempotencyKey, "reply");
          return yield* create(
            call.grant.secret,
            { text: call.text ?? "", reply: { in_reply_to_tweet_id: call.platformPostId } },
            "reply",
            false,
          );
        }
        const user = yield* userOf(call.grant.secret);
        return yield* sdk(
          call.grant.secret,
          repostPost({ id: user, tweet_id: call.platformPostId }),
        ).pipe(
          Effect.map((): Outcome => ({
            _tag: "Live",
            platformPostId: call.platformPostId,
            permalink: permalinkOf(call.platformPostId),
          })),
          Effect.catch((failed: Failed) => {
            if (failed._tag === "NoAnswer") return unknownOutcome(failed.noAnswer);
            if (failed._tag === "Unreadable") {
              return Effect.succeed<Outcome>({ _tag: "Unknown", reason: "unreadableResponse" });
            }
            return Effect.fail(refusalOf(failed, "post"));
          }),
        );
      });

    const findReply = (call: ReplyCall) =>
      Effect.gen(function* () {
        if (call.kind === "repost") return yield* reply(call);
        const kept = yield* notes.read(call.idempotencyKey);
        if (Option.isNone(kept)) return yield* reply(call);
        const listed = yield* recentOf(call.grant.secret, call.startedAt, true);

        const unknown: Outcome = { _tag: "Unknown", reason: "noResponse" };
        if (Option.isNone(listed)) return unknown;
        const found = listed.value.filter(
          (post) =>
            repliedTo(post) === call.platformPostId &&
            isSamePost(call.text ?? "", { text: shownText(post), linksTo: linksOf(post) }),
        );
        const [only, ...others] = found;
        if (only === undefined || others.length > 0) return unknown;
        const live: Outcome = {
          _tag: "Live",
          platformPostId: only.id,
          permalink: permalinkOf(only.id),
        };
        return live;
      });

    const adapter: PlatformAdapter = {
      platform: "x",
      capabilities: { server: false, threads: true, maxMedia: 4, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      renew,
      revoke,
      publish,
      resume,
      remove,
      reply,
      findReply,
    };
    return adapter;
  });
