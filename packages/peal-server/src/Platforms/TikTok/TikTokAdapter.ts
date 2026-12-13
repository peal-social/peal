import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { TikTokOptions, TikTokPrivacyLevel } from "peal-domain-publishing/Rules/TargetOptions";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import type {
  AnyAdapter,
  CallRefusal,
  File,
  Grant,
  OAuthClientOverride,
  Outcome,
  PlatformAdapter,
  PublishCall,
  Reached,
  Renewed,
} from "../Adapter.ts";
import { CallNotes, notesDown } from "../CallNotes.ts";
import { bodyAs, form, outage, unanswered } from "../Exchange.ts";
import { MediaFiles } from "../MediaFiles.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import type { RateLimited } from "../Refusal/RateLimited.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import {
  capped,
  defaultTiming,
  isOk,
  postJson,
  processingFailure,
  refusalOf,
  refusesToken,
  tiktokAnswer,
  type TikTokSettings,
  type TikTokTiming,
} from "./TikTokApi.ts";
import { readCreator, type TikTokCreator, type TikTokPosting } from "./TikTokCreator.ts";

// TikTok, through Login Kit for Web and the Content Posting API's direct
// post. From the old server's authorizer (`channels/…/tiktok/`) and
// publishing client (`publishing/…/tiktok/`), on this contract. TikTok
// keeps no idempotency key and finds no post by what Peal sent, so every
// step that can make the post live is noted first (`CallNotes`), and the
// `publish_id` as soon as TikTok gives it: `resume` reads the status of
// the noted `publish_id`, and answers unknown for a pull whose answer was
// lost. TikTok has no call to delete or edit a post, nor comments Peal may
// read or write: the adapter has none.

/**
 * TikTok's adapter, with the read its composer needs beside the contract:
 * the creator's posting settings now, as TikTok's content sharing
 * guidelines ask a client to show before a post (publishing's `Lookup`, `Publishing/LookupsLive.ts`).
 */
export interface TikTokPlatformAdapter extends PlatformAdapter {
  readonly creator: (
    grant: Grant,
  ) => Effect.Effect<TikTokPosting, TokenRefused | RateLimited | Unavailable>;
  /** Whether this server can post photos, which TikTok takes only from an address verified for its app. */
  readonly takesPhotos: boolean;
}

/** Whether a registered adapter is TikTok's, with its creator read. */
export const isTikTok = (adapter: AnyAdapter | undefined): adapter is TikTokPlatformAdapter =>
  adapter !== undefined && adapter.platform === "tiktok" && "creator" in adapter;

/**
 * What Peal asks a creator for: who they are (`user.info.basic`,
 * `user.info.profile` for the username), to post (`video.publish`, photos
 * included), and to read their videos (`video.list`, the Display API) for
 * analytics. The creator may turn the last off on TikTok's page.
 */
export const tiktokScopes: ReadonlyArray<string> = [
  "user.info.basic",
  "user.info.profile",
  "video.publish",
  "video.list",
];

// Chunks of 10 MB, as TikTok's own example: each between its 5 MB floor
// and 64 MB ceiling, the last one up to twice as large (its ceiling is
// 128 MB), and a 1 GiB video in 107 of them, short of its 1,000.
const chunkSize = 10_000_000;

/** How a video of `size` bytes goes up: TikTok's `source_info` figures. */
export const chunkPlanOf = (size: number) => {
  const count = Math.max(1, Math.floor(size / chunkSize));
  return {
    chunkSize: size <= chunkSize ? size : chunkSize,
    count,
    lastSize: size - chunkSize * (count - 1),
  };
};

// A chunk TikTok did not answer is sent again, twice at most, as TikTok
// asks ("You should retry submitting this chunk").
const chunkTries = 3;

// TikTok downloads a pulled file within an hour of the init: the address
// it is given lasts two.
const pullMinutes = 120;

// An access token lasts a day by TikTok's answers; a creator who does not
// post is renewed after 30 days anyway, well within the refresh token's
// 180, so it never goes stale unseen.
const keepAlive = Duration.days(30);

const videoTypes: ReadonlySet<string> = new Set(["video/mp4", "video/quicktime"]);
const photoTypes: ReadonlySet<string> = new Set(["image/jpeg", "image/webp"]);

/** What a post of TikTok's shows: one video, or photos. */
type PostKind = "photo" | "video";

/**
 * How far a call got, as noted under its idempotency key (stored: add
 * members, never rename one):
 *
 * - `pulling`: a PULL_FROM_URL init is about to go, which makes the post
 *   live once TikTok has the media. No answer: whether it went is unknown.
 * - `pulled`: TikTok took it, under `publishId`.
 * - `uploading`: a FILE_UPLOAD began under `publishId`; nothing goes live
 *   until its last chunk is up.
 * - `finishing`: the last chunk is about to go, after which TikTok
 *   publishes on its own.
 */
const Step = Schema.Union([
  Schema.TaggedStruct("pulling", { kind: Schema.Literals(["photo", "video"]) }),
  Schema.TaggedStruct("pulled", {
    kind: Schema.Literals(["photo", "video"]),
    publishId: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("uploading", { publishId: Schema.NonEmptyString }),
  Schema.TaggedStruct("finishing", { publishId: Schema.NonEmptyString }),
  // TikTok failed the publish it was given: nothing went live, and a resume publishes anew.
  Schema.TaggedStruct("failed", {}),
]);
type Step = typeof Step.Type;
const StepJson = Schema.fromJsonString(Step);
/** A step as its note: a step always encodes, so a failure is a defect. */
const encodeStep = (step: Step) => Schema.encodeEffect(StepJson)(step).pipe(Effect.orDie);
const decodeStep = Schema.decodeUnknownOption(StepJson);

const Token = Schema.Struct({
  access_token: Schema.NonEmptyString,
  expires_in: Schema.optionalKey(Schema.Finite),
  open_id: Schema.NonEmptyString,
  refresh_token: Schema.optionalKey(Schema.NonEmptyString),
  scope: Schema.optionalKey(Schema.String),
});
type Token = typeof Token.Type;
const OAuthError = Schema.Struct({ error: Schema.String });
const User = tiktokAnswer(
  Schema.Struct({
    user: Schema.Struct({
      avatar_url: Schema.optionalKey(Schema.String),
      display_name: Schema.optionalKey(Schema.String),
      username: Schema.optionalKey(Schema.String),
    }),
  }),
);
const Init = tiktokAnswer(
  Schema.Struct({
    publish_id: Schema.NonEmptyString,
    upload_url: Schema.optionalKey(Schema.String),
  }),
);
const Status = tiktokAnswer(
  Schema.Struct({ status: Schema.String, fail_reason: Schema.optionalKey(Schema.String) }),
);

// Errors that name Peal's client rather than the creator's tokens: the
// operator's settings are wrong, and no account is to blame.
const clientErrors: ReadonlySet<string> = new Set(["invalid_client", "unauthorized_client"]);

// A published post's ids, as the status lists them: int64s, which a JSON
// number does not hold exactly, so they are read from the text.
const postIdList = /"publicaly_available_post_id"\s*:\s*\[(?<ids>[^\]]*)\]/u;
const decoder = new TextDecoder();
const postIdsIn = (answer: PlatformAnswer): ReadonlyArray<string> =>
  Array.from(
    (postIdList.exec(decoder.decode(answer.body))?.groups?.["ids"] ?? "").matchAll(/\d+/gu),
    ([id]) => id,
  );

const nonBlank = (text: string | undefined) => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/** What the creator granted, comma-separated; the scopes asked for when none is listed. */
const scopesOf = (token: Token) => {
  const granted = (token.scope ?? "").split(/[\s,]+/u).filter((scope) => scope !== "");
  return granted.length > 0 ? granted : [...tiktokScopes];
};

const oauthErrorOf = (answer: PlatformAnswer) =>
  Option.flatMap(bodyAs(OAuthError)(answer), ({ error }) =>
    error === "" ? Option.none() : Option.some(error),
  );

/** The post's options, as scheduling made sure it has them. */
const optionsOf = (call: PublishCall): TikTokOptions | null =>
  call.options !== null && call.options.platform === "tiktok" ? call.options : null;

type JsonValue =
  | null
  | undefined
  | boolean
  | number
  | string
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };

type JsonBody = Readonly<Record<string, JsonValue>>;

/** The post's text: a video's caption, or a photo post's description with its title. */
const textFields = (call: PublishCall, kind: PostKind, chosen: TikTokOptions) => {
  if (kind === "video") return call.text.trim() === "" ? {} : { title: call.text };
  const titled = chosen.photoTitle === undefined ? {} : { title: chosen.photoTitle };
  return call.text.trim() === "" ? titled : { description: call.text, ...titled };
};

/**
 * What the post says on TikTok besides its media: the audience the
 * creator chose, interactions off unless they turned them on (and off
 * whatever they chose where their settings turn them off), the
 * disclosures, which only commercial content makes, and the choices
 * beyond TikTok's defaults (a cover frame, music added to photos).
 */
const postInfo = (
  call: PublishCall,
  kind: PostKind,
  chosen: TikTokOptions,
  creator: TikTokCreator,
  privacyLevel: TikTokPrivacyLevel,
) => {
  const commercial = chosen.commercialContent === true;
  const comments = { disable_comment: chosen.disableComment !== false || creator.commentDisabled };
  const interactions =
    kind === "video"
      ? {
          ...comments,
          disable_duet: chosen.disableDuet !== false || creator.duetDisabled,
          disable_stitch: chosen.disableStitch !== false || creator.stitchDisabled,
          is_aigc: chosen.aiGenerated === true,
        }
      : comments;
  const videoCoverField =
    kind === "video" && chosen.videoCoverTimestampMs !== undefined
      ? { video_cover_timestamp_ms: chosen.videoCoverTimestampMs }
      : {};
  const autoAddMusicField =
    kind !== "video" && chosen.autoAddMusic === true ? { auto_add_music: true } : {};
  return {
    ...textFields(call, kind, chosen),
    ...interactions,
    ...videoCoverField,
    ...autoAddMusicField,
    brand_content_toggle: commercial && chosen.brandContent === true,
    brand_organic_toggle: commercial && chosen.brandOrganic === true,
    privacy_level: privacyLevel,
  };
};

/** What TikTok takes of a post's files: one video, or photos. */
const kindOf = (delivered: ReadonlyArray<File>): Effect.Effect<PostKind, MediaRefused> => {
  const videos = delivered.filter((file) => file.kind === "video");
  if (delivered.length === 0) return Effect.fail(MediaRefused.make({ code: "mediaRequired" }));
  if (videos.length > 0 && delivered.length > 1)
    return Effect.fail(MediaRefused.make({ code: "mixedMedia" }));
  if (videos.length === 1) {
    return videoTypes.has(videos[0]?.contentType ?? "")
      ? Effect.succeed("video")
      : Effect.fail(MediaRefused.make({ code: "file_format_check_failed" }));
  }
  return delivered.every((file) => photoTypes.has(file.contentType))
    ? Effect.succeed("photo")
    : Effect.fail(MediaRefused.make({ code: "file_format_check_failed" }));
};

/** Where a post TikTok is processing stands. */
type Looked =
  | { readonly _tag: "processing" }
  | { readonly _tag: "complete"; readonly postIds: ReadonlyArray<string> }
  | { readonly _tag: "failed"; readonly reason: string | undefined };

/** What sending a chunk came to. */
type Chunk = "taken" | "unanswered" | { readonly refused: MediaRefused | Unavailable };

export const tiktokAdapter = (settings: TikTokSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const files = yield* MediaFiles;
    const notes = yield* CallNotes;
    const timing: TikTokTiming = { ...defaultTiming, ...settings.timing };
    const tokenUrl = new URL("/v2/oauth/token/", settings.api);
    const clientFields = (client?: OAuthClientOverride | null) => ({
      client_key: client?.clientId ?? settings.clientKey,
      client_secret: Redacted.value(client?.clientSecret ?? settings.clientSecret),
    });

    const lifetimeOf = (token: Token, at: DateTime.Utc) => ({
      _tag: "Renewable" as const,
      expiresAt: DateTime.addDuration(
        at,
        token.expires_in !== undefined && token.expires_in > 0
          ? Duration.seconds(token.expires_in)
          : Duration.hours(2),
      ),
      renewAt: DateTime.addDuration(at, keepAlive),
    });
    const secretOf = (token: Token, refreshToken: string | null): Secret => ({
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? refreshToken,
      account: { id: token.open_id, server: null },
    });

    // --- Signing in -------------------------------------------------------

    const start = ({
      state,
      redirectUri,
      client,
    }: {
      readonly state: string;
      readonly redirectUri: string;
      readonly client?: OAuthClientOverride | null;
    }) =>
      Effect.sync(() => {
        const url = new URL(settings.authorization);
        url.search = new URLSearchParams({
          client_key: client?.clientId ?? settings.clientKey,
          // Always shows the consent page, so the creator sees which account they connect, and may switch.
          disable_auto_auth: "1",
          redirect_uri: redirectUri,
          response_type: "code",
          scope: tiktokScopes.join(","),
          state,
        }).toString();
        // TikTok's web flow takes no PKCE: the state guards the callback, and nothing is kept.
        return { url: url.href, kept: "", server: null };
      });

    /** A sign-in step TikTok did not take: down, or refused. */
    const signInFailure = (answer: PlatformAnswer) =>
      outage(answer, DateTime.toEpochMillis(DateTime.nowUnsafe())) === null
        ? SignInRefused.make({ reason: "failed" })
        : Unavailable.make({ code: `http${answer.status}` });

    const complete = ({
      code,
      redirectUri,
      client,
    }: {
      readonly code: string;
      readonly redirectUri: string;
      readonly client?: OAuthClientOverride | null;
    }) =>
      Effect.gen(function* () {
        const at = yield* DateTime.now;
        const answer = yield* http
          .send({
            url: tokenUrl,
            method: "POST",
            ...form({
              ...clientFields(client),
              code,
              grant_type: "authorization_code",
              redirect_uri: redirectUri,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        // TikTok may answer an OAuth error with any status, 200 included.
        const error = oauthErrorOf(answer);
        if (answer.status >= 500 || answer.status === 429) return yield* signInFailure(answer);
        if (Option.isSome(error)) {
          return yield* SignInRefused.make({
            reason: clientErrors.has(error.value) ? "failed" : "denied",
          });
        }
        if (answer.status !== 200) return yield* signInFailure(answer);
        const token = bodyAs(Token)(answer);
        if (Option.isNone(token)) return yield* SignInRefused.make({ reason: "failed" });
        const secret = secretOf(token.value, null);
        const userUrl = new URL("/v2/user/info/", settings.api);
        userUrl.search = new URLSearchParams({
          fields: "open_id,avatar_url,display_name,username",
        }).toString();
        const userAnswer = yield* http
          .send({
            url: userUrl,
            method: "GET",
            headers: { accept: "application/json", authorization: `Bearer ${secret.accessToken}` },
            body: null,
          })
          .pipe(Effect.mapError(unanswered));
        if (!isOk(userAnswer)) return yield* signInFailure(userAnswer);
        const user = Option.flatMap(bodyAs(User)(userAnswer), ({ data }) =>
          Option.fromUndefinedOr(data?.user),
        );
        if (Option.isNone(user)) return yield* SignInRefused.make({ reason: "failed" });

        const displayName = nonBlank(user.value.display_name);
        const username = nonBlank(user.value.username);
        const reached: Reached = {
          platformAccountId: token.value.open_id,
          // Without the username (`user.info.profile`), the name the creator shows stands for it.
          handle: username !== null ? `@${username}` : (displayName ?? "TikTok creator"),
          displayName,
          avatarUrl: nonBlank(user.value.avatar_url),
          secret,
          lifetime: lifetimeOf(token.value, at),
          scopes: scopesOf(token.value),
        };
        return [reached];
      });

    /**
     * A refresh: each answers a new refresh token and the old one stops
     * working at once, so `renewAndSave` saves it before anything else.
     * TikTok naming Peal's client is the operator's to fix; naming the
     * refresh token (revoked, spent, past its 180 days) asks to reconnect.
     */
    const renew = (grant: Grant): Effect.Effect<Renewed, TokenRefused | Unavailable> =>
      Effect.gen(function* () {
        const refreshToken = grant.secret.refreshToken;
        if (refreshToken === null) return yield* TokenRefused.make();
        const at = yield* DateTime.now;
        const answer = yield* http
          .send({
            url: tokenUrl,
            method: "POST",
            ...form({
              ...clientFields(grant.client),
              grant_type: "refresh_token",
              refresh_token: refreshToken,
            }),
          })
          .pipe(Effect.mapError(unanswered));
        if (answer.status >= 500 || answer.status === 429)
          return yield* Unavailable.make({ code: `http${answer.status}` });
        const error = oauthErrorOf(answer);
        if (Option.exists(error, (name) => clientErrors.has(name))) {
          yield* Effect.logError(
            "TikTok refused Peal's client: check TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET",
          );
          return yield* Unavailable.make({ code: "clientRefused" });
        }
        if (
          Option.exists(
            error,
            (name) => name === "server_error" || name === "temporarily_unavailable",
          )
        ) {
          return yield* Unavailable.make({ code: Option.getOrElse(error, () => "server_error") });
        }
        // Only TikTok's OAuth refusal, or a 400 or 401, is the refresh token's; another status is something on the way.
        if (Option.isSome(error) || answer.status === 400 || answer.status === 401)
          return yield* TokenRefused.make();
        if (answer.status !== 200) return yield* Unavailable.make({ code: `http${answer.status}` });
        // The old refresh token no longer works: an answer that cannot be read loses the session.
        const token = bodyAs(Token)(answer);
        if (Option.isNone(token)) return yield* TokenRefused.make();

        return {
          secret: { ...grant.secret, ...secretOf(token.value, refreshToken) },
          lifetime: lifetimeOf(token.value, at),
          scopes: scopesOf(token.value),
        };
      });

    /** Revokes the creator's grant, which ends every token of it and removes Peal from their connected apps. */
    const revoke = (grant: Grant): Effect.Effect<void, Unavailable> =>
      http
        .send({
          url: new URL("/v2/oauth/revoke/", settings.api),
          method: "POST",
          ...form({ ...clientFields(grant.client), token: grant.secret.accessToken }),
          timeout: Duration.seconds(10),
        })
        .pipe(
          Effect.mapError(unanswered),
          Effect.flatMap((answer) =>
            answer.status >= 500 ||
            answer.status === 429 ||
            Option.exists(oauthErrorOf(answer), (name) => clientErrors.has(name))
              ? Effect.fail(Unavailable.make({ code: `http${answer.status}` }))
              : Effect.void,
          ),
        );

    // --- Publishing -------------------------------------------------------

    /** Notes a step before the request it stands for: when the store cannot keep it, nothing is sent. */
    const noteBefore = (call: PublishCall, step: Step) =>
      encodeStep(step).pipe(
        Effect.flatMap((text) => notes.note(call.idempotencyKey, text)),
        Effect.mapError(() => notesDown),
      );

    /** Notes what TikTok answered: the post goes on if the store cannot keep it, after a few tries. */
    const noteAfter = (call: PublishCall, step: Step) =>
      encodeStep(step).pipe(
        Effect.flatMap((text) => notes.note(call.idempotencyKey, text)),
        Effect.retry({ schedule: Schedule.exponential("200 millis"), times: 3 }),
        Effect.catch(() => Effect.logWarning("Could not note a TikTok publish_id")),
      );

    /** A call answered as TikTok refused it, or `Unavailable` for one that was not. */
    const init = (call: PublishCall, path: string, body: JsonBody) =>
      postJson(http, settings, call.grant.secret, path, body).pipe(
        Effect.flatMap((answer) =>
          isOk(answer)
            ? Effect.succeed(
                Option.flatMap(bodyAs(Init)(answer), ({ data }) => Option.fromUndefinedOr(data)),
              )
            : Effect.fail(refusalOf(answer, DateTime.toEpochMillis(DateTime.nowUnsafe()))),
        ),
      );

    /** Looks at a post's status once; a refused token propagates for renewal, any other failure is "look again later". */
    const lookAt = (secret: Secret, publishId: string): Effect.Effect<Looked, TokenRefused> =>
      postJson(http, settings, secret, "/v2/post/publish/status/fetch/", {
        publish_id: publishId,
      }).pipe(
        Effect.flatMap((answer): Effect.Effect<Looked, TokenRefused> => {
          if (refusesToken(answer)) return Effect.fail(TokenRefused.make());
          if (!isOk(answer)) return Effect.succeed({ _tag: "processing" });
          const data = Option.getOrUndefined(
            Option.flatMap(bodyAs(Status)(answer), ({ data }) => Option.fromUndefinedOr(data)),
          );
          if (data?.status === "PUBLISH_COMPLETE")
            return Effect.succeed({ _tag: "complete", postIds: postIdsIn(answer) });
          if (data?.status === "FAILED")
            return Effect.succeed({ _tag: "failed", reason: data.fail_reason });
          return Effect.succeed({ _tag: "processing" });
        }),
        Effect.catchTag("NoAnswer", (): Effect.Effect<Looked> =>
          Effect.succeed({ _tag: "processing" }),
        ),
      );

    const permalinkOf = (kind: PostKind, id: string, username: string | null) =>
      username === null
        ? null
        : `https://www.tiktok.com/@${encodeURIComponent(username)}/${kind}/${encodeURIComponent(id)}`;

    /**
     * Waits until TikTok published the post or failed it. Whatever else a
     * look finds, the post may be live: past the processing limit it is
     * unknown, never refused. A public post's id comes once moderation
     * passed it; a post only its creator sees, or one whose id does not
     * come in time, is live under its `publish_id`, without an address.
     */
    const awaitPublished = (
      key: string,
      secret: Secret,
      publishId: string,
      kind: PostKind,
      username: string | null,
      onlyMe: boolean,
    ) =>
      Effect.gen(function* () {
        let wait = timing.firstPoll;
        let waited = Duration.zero;
        let completedAt: Duration.Duration | null = null;
        while (Duration.isLessThanOrEqualTo(waited, timing.processingLimit)) {
          yield* Effect.sleep(Duration.min(wait, timing.longestPoll));
          waited = Duration.sum(waited, Duration.min(wait, timing.longestPoll));
          wait = Duration.min(Duration.times(wait, 2), timing.longestPoll);
          const looked = yield* lookAt(secret, publishId);
          if (looked._tag === "failed") {
            // Nothing went live: the note no longer names the publish_id, so a resume after a
            // failure that passes (TikTok's own, a pull it could not make) publishes anew.
            yield* encodeStep({ _tag: "failed" }).pipe(
              Effect.flatMap((text) => notes.note(key, text)),
              Effect.retry({ schedule: Schedule.exponential("200 millis"), times: 3 }),
              Effect.catch(() => Effect.logWarning("Could not note a TikTok publish that failed")),
            );
            return yield* processingFailure(looked.reason);
          }
          if (looked._tag === "complete") {
            const [id] = looked.postIds;
            if (id !== undefined)
              return {
                _tag: "Live",
                platformPostId: id,
                permalink: permalinkOf(kind, id, username),
              } satisfies Outcome;
            completedAt ??= waited;
            if (
              onlyMe ||
              Duration.isGreaterThan(Duration.subtract(waited, completedAt), timing.idWait)
            ) {
              return { _tag: "Live", platformPostId: publishId, permalink: null } satisfies Outcome;
            }
          }
        }
        if (completedAt !== null)
          return { _tag: "Live", platformPostId: publishId, permalink: null } satisfies Outcome;
        yield* Effect.logWarning("TikTok did not finish publishing a post in time");

        return { _tag: "Unknown", reason: "stillProcessing" } satisfies Outcome;
      });

    /** One chunk, sent again while TikTok does not answer, `tries` times at most. No token goes with it. */
    const putChunk = (
      uploadUrl: URL,
      file: File,
      bytes: Uint8Array,
      first: number,
      tries: number,
    ): Effect.Effect<Chunk> =>
      http
        .send({
          url: uploadUrl,
          method: "PUT",
          headers: {
            "content-type": file.contentType,
            "content-range": `bytes ${first}-${first + bytes.byteLength - 1}/${file.byteSize}`,
          },
          body: bytes,
          timeout: Duration.minutes(2),
        })
        .pipe(
          Effect.map((answer): Chunk => {
            if (answer.status >= 200 && answer.status < 300) return "taken";
            if (answer.status >= 500) return "unanswered";
            // One TikTok could not read, or an upload it no longer has (its address lasts an hour).
            return {
              refused:
                answer.status === 400
                  ? MediaRefused.make({ code: "invalid_file_upload" })
                  : Unavailable.make({ code: `http${answer.status}` }),
            };
          }),
          Effect.orElseSucceed((): Chunk => "unanswered"),
          Effect.filterOrElse(
            (chunk) => chunk !== "unanswered" || tries <= 1,
            () =>
              Effect.sleep(timing.chunkPause).pipe(
                Effect.andThen(putChunk(uploadUrl, file, bytes, first, tries - 1)),
              ),
          ),
        );

    /** A video up in chunks read one at a time from the store, then TikTok's processing. */
    const uploadVideo = (
      call: PublishCall,
      info: JsonBody,
      file: File,
      creator: TikTokCreator,
      onlyMe: boolean,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          // One of the process's upload slots for the whole file, held until the upload ends.
          yield* files.hold(file);
          const plan = chunkPlanOf(file.byteSize);
          const started = yield* init(call, "/v2/post/publish/video/init/", {
            post_info: info,
            source_info: {
              source: "FILE_UPLOAD",
              video_size: file.byteSize,
              chunk_size: plan.chunkSize,
              total_chunk_count: plan.count,
            },
          }).pipe(
            Effect.catchTag("NoAnswer", (noAnswer: NoAnswer) => Effect.fail(unanswered(noAnswer))),
          );
          const publishId = Option.getOrUndefined(started)?.publish_id;
          const uploadUrl = URL.parse(Option.getOrUndefined(started)?.upload_url ?? "");
          if (publishId === undefined || uploadUrl === null || uploadUrl.protocol !== "https:")
            return yield* Unavailable.make({ code: "unreadableAnswer" });
          yield* noteAfter(call, { _tag: "uploading", publishId });
          const last = plan.count - 1;
          for (let index = 0; index < last; index += 1) {
            const start = index * plan.chunkSize;
            const bytes = yield* files.slice(file, { start, end: start + plan.chunkSize });
            // A store that answers fewer bytes stops the upload before its last chunk: nothing goes live.
            if (bytes.byteLength !== plan.chunkSize)
              return yield* Unavailable.make({ code: "mediaStore" });
            const chunk = yield* putChunk(uploadUrl, file, bytes, start, chunkTries);
            if (chunk === "unanswered") return yield* Unavailable.make({ code: "chunkUnanswered" });
            if (chunk !== "taken") return yield* chunk.refused;
          }
          const lastStart = last * plan.chunkSize;
          const lastBytes = yield* files.slice(file, { start: lastStart, end: file.byteSize });
          if (lastBytes.byteLength !== plan.lastSize)
            return yield* Unavailable.make({ code: "mediaStore" });
          // The step that makes the post live: from here on, only TikTok's status tells.
          yield* noteBefore(call, { _tag: "finishing", publishId });
          const first = yield* putChunk(uploadUrl, file, lastBytes, lastStart, 1);
          // Refused on its first try: nothing goes live. Unanswered: sent again; its status tells.
          if (first !== "taken" && first !== "unanswered") {
            yield* noteAfter(call, { _tag: "failed" });
            return yield* first.refused;
          }
          if (first === "unanswered")
            yield* putChunk(uploadUrl, file, lastBytes, lastStart, chunkTries - 1);
          return yield* awaitPublished(
            call.idempotencyKey,
            call.grant.secret,
            publishId,
            "video",
            nonBlank(creator.username),
            onlyMe,
          );
        }),
      );

    /** A post TikTok pulls, which goes live with its init: the step rule 1 is about. */
    const pulled = (
      call: PublishCall,
      kind: PostKind,
      path: string,
      body: JsonBody,
      creator: TikTokCreator,
      onlyMe: boolean,
    ) =>
      Effect.gen(function* () {
        yield* noteBefore(call, { _tag: "pulling", kind });
        const sent = yield* init(call, path, body).pipe(
          Effect.map(Option.map(({ publish_id }) => publish_id)),
          Effect.catchTag("NoAnswer", (noAnswer: NoAnswer) =>
            noAnswer.sent === "unsent" ? Effect.fail(unanswered(noAnswer)) : Effect.succeed(null),
          ),
          // A 5xx may have made the post: unknown, never a refusal.
          Effect.catchTag("Unavailable", (failure) =>
            failure.code?.startsWith("http5") === true
              ? Effect.succeed(null)
              : Effect.fail(failure),
          ),
          // Any remaining failure proves TikTok refused or never received the pull (unsent, 429,
          // 401, 4xx): clear the pre-send "pulling" note so a resume can retry instead of sticking in Unknown.
          Effect.tapError(() => noteAfter(call, { _tag: "failed" })),
        );
        if (sent === null) return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
        if (Option.isNone(sent))
          return { _tag: "Unknown", reason: "unreadableResponse" } satisfies Outcome;
        yield* noteAfter(call, { _tag: "pulled", kind, publishId: sent.value });
        return yield* awaitPublished(
          call.idempotencyKey,
          call.grant.secret,
          sent.value,
          kind,
          nonBlank(creator.username),
          onlyMe,
        );
      });

    /** The address TikTok may pull a file from: its download, when it starts with the verified prefix and needs no header. */
    const pullUrlOf = (file: File) =>
      Option.isSome(settings.pullFrom) &&
      file.download.url.startsWith(settings.pullFrom.value.href) &&
      Object.keys(file.download.headers).length === 0
        ? file.download.url
        : null;

    /**
     * Starts a fresh publish with the Content Posting API's direct post, as
     * the creator chose in the post's options:
     *
     * 1. Reads the creator's settings, and refuses what they forbid now: an
     *    audience the account no longer offers, a video longer than they
     *    may post, a creator who cannot post today.
     * 2. A video TikTok pulls from the store when its address is under the
     *    verified prefix (as TikTok's guidelines prefer), else goes up in
     *    10 MB chunks (FILE_UPLOAD). Photos, up to 35, TikTok only pulls.
     * 3. Polls the post's status until TikTok publishes it or fails it.
     */
    const startPublish = (call: PublishCall): Effect.Effect<Outcome, CallRefusal> =>
      Effect.gen(function* () {
        const chosen = optionsOf(call);
        if (chosen === null) return yield* ContentRefused.make({ code: "optionsMissing" });
        if (call.replyTo !== null) return yield* ContentRefused.make({ code: "partsNotSupported" });
        const delivered: ReadonlyArray<File> = yield* Effect.forEach(
          call.media,
          (attached) =>
            files.deliver({
              workspaceId: call.workspaceId,
              assetId: attached.assetId,
              minutes: pullMinutes,
            }),
          { concurrency: 1 },
        );
        const kind = yield* kindOf(delivered);
        const posting = yield* readCreator(http, settings, call.grant.secret);
        if (posting._tag === "blocked") {
          return yield* posting.reason === "banned"
            ? ContentRefused.make({ code: "spam_risk_user_banned_from_posting" })
            : capped();
        }
        const { creator } = posting;
        const privacyLevel = chosen.privacyLevel;
        if (privacyLevel === undefined || !creator.privacyLevels.includes(privacyLevel)) {
          return yield* ContentRefused.make({ code: "privacy_level_option_mismatch" });
        }
        const maximum = creator.maxVideoDurationMs;
        if (
          maximum !== null &&
          delivered.some(
            (file) => file.metadata.durationMs !== null && file.metadata.durationMs > maximum,
          )
        ) {
          return yield* MediaRefused.make({ code: "duration_check_failed" });
        }
        const info = postInfo(call, kind, chosen, creator, privacyLevel);
        const onlyMe = privacyLevel === "SELF_ONLY";
        if (kind === "photo") {
          const urls = delivered.map(pullUrlOf);
          if (urls.some((url) => url === null)) {
            yield* Effect.logError(
              "TikTok takes photos only from a verified address: set TIKTOK_MEDIA_URL_PREFIX to the store's address, verified for the app",
            );
            return yield* ContentRefused.make({ code: "url_ownership_unverified" });
          }
          return yield* pulled(
            call,
            "photo",
            "/v2/post/publish/content/init/",
            {
              post_info: info,
              source_info: {
                source: "PULL_FROM_URL",
                photo_cover_index: chosen.photoCoverIndex ?? 0,
                photo_images: urls,
              },
              post_mode: "DIRECT_POST",
              media_type: "PHOTO",
            },
            creator,
            onlyMe,
          );
        }
        const [video] = delivered;
        if (video === undefined) return yield* MediaRefused.make({ code: "mediaRequired" });

        const pullUrl = pullUrlOf(video);
        return pullUrl === null
          ? yield* uploadVideo(call, info, video, creator, onlyMe)
          : yield* pulled(
              call,
              "video",
              "/v2/post/publish/video/init/",
              { post_info: info, source_info: { source: "PULL_FROM_URL", video_url: pullUrl } },
              creator,
              onlyMe,
            );
      });

    /** The creator's username for a published post's address, if TikTok tells it now. */
    const usernameOf = (secret: Secret) =>
      readCreator(http, settings, secret).pipe(
        Effect.map((posting) =>
          posting._tag === "ready" ? nonBlank(posting.creator.username) : null,
        ),
        Effect.orElseSucceed(() => null),
      );

    /**
     * Carries on from what an earlier run noted (including a token-renewal
     * retry of `publish` after `awaitPublished` hit `TokenRefused`): nothing
     * that can make the post live noted, it publishes; a `publish_id` noted
     * after a pull or before the last chunk, its status is read without
     * sending a second init or upload; a pull whose answer was lost is
     * unknown, never sent again.
     */
    const commit = (call: PublishCall, resuming: boolean): Effect.Effect<Outcome, CallRefusal> =>
      Effect.gen(function* () {
        const read = yield* notes.read(call.idempotencyKey).pipe(Effect.result);
        if (read._tag === "Failure")
          return resuming
            ? ({ _tag: "Unknown", reason: "noResponse" } satisfies Outcome)
            : yield* notesDown;
        if (Option.isSome(read.success)) {
          const step = decodeStep(read.success.value);
          if (Option.isNone(step))
            return { _tag: "Unknown", reason: "noResponse" } satisfies Outcome;
          const onlyMe = optionsOf(call)?.privacyLevel === "SELF_ONLY";
          return yield* Match.value(step.value).pipe(
            Match.tag("uploading", "failed", () =>
              // Its last chunk never went, or TikTok failed it: nothing went live.
              startPublish(call),
            ),
            Match.tag("pulling", () =>
              Effect.succeed<Outcome>({ _tag: "Unknown", reason: "noResponse" }),
            ),
            Match.tag("pulled", (pulled) =>
              usernameOf(call.grant.secret).pipe(
                Effect.flatMap((username) =>
                  awaitPublished(
                    call.idempotencyKey,
                    call.grant.secret,
                    pulled.publishId,
                    pulled.kind,
                    username,
                    onlyMe,
                  ),
                ),
              ),
            ),
            Match.tag("finishing", (finishing) =>
              usernameOf(call.grant.secret).pipe(
                Effect.flatMap((username) =>
                  awaitPublished(
                    call.idempotencyKey,
                    call.grant.secret,
                    finishing.publishId,
                    "video",
                    username,
                    onlyMe,
                  ),
                ),
              ),
            ),
            Match.exhaustive,
          );
        }
        return yield* startPublish(call);
      });

    const publish = (call: PublishCall): Effect.Effect<Outcome, CallRefusal> => commit(call, false);
    const resume = (call: PublishCall): Effect.Effect<Outcome, CallRefusal> => commit(call, true);

    const adapter: TikTokPlatformAdapter = {
      creator: (grant) => readCreator(http, settings, grant.secret),
      takesPhotos: Option.isSome(settings.pullFrom),
      platform: "tiktok",
      capabilities: { server: false, threads: false, maxMedia: 35, lookUp: true },
      signIn: { _tag: "Redirect", start, complete },
      renew,
      revoke,
      publish,
      resume,
    };
    return adapter;
  });
