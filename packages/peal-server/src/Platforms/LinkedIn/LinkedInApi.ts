import { check, Credentials } from "@distilled.cloud/linkedin/Credentials";
import {
  createReaction,
  createSocialActionComment,
  deleteReaction,
  deleteSocialActionComment,
  listSocialActionComments,
  type ListSocialActionCommentsResponse,
} from "@distilled.cloud/linkedin/linkedin";
import { Retry } from "@distilled.cloud/linkedin/Retry";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { CallRefusal } from "../Adapter.ts";
import { bodyAs, retryAfterMillis, unanswered } from "../Exchange.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp, type Upload } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { sdkFailureOf } from "../SdkFailure.ts";
import { type Limits, withLimits, withSdk } from "../SdkHttp.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";

// How the LinkedIn adapters call LinkedIn: its SDK
// (`@distilled.cloud/linkedin`, the versioned REST API with Rest.li 2.0),
// through `withSdk` (the guarded client, no span, no retry of the SDK's,
// each answer checked against LinkedIn's API description), with the
// account's token per call, `LINKEDIN_API_VERSION` as the SDK's
// `apiVersion` (without which LinkedIn answers 400, and 426 once it is
// retired), and the API's and the token endpoint's origins from the
// settings. One read the SDK cannot yet make (`ugcPostStatistics`) stays
// written by hand here, marked as an SDK gap; the bytes of an upload go to
// the presigned address LinkedIn gave (its storage, not its API), also by hand.

/** A URN as Rest.li 2.0 takes one in a path or a query: every reserved character escaped, parentheses included. */
export const encodedUrn = (urn: string): string =>
  encodeURIComponent(urn).replaceAll("(", "%28").replaceAll(")", "%29");

/** Whether the account is a company page: its id is the page's URN. */
export const isOrganization = (accountId: string): boolean =>
  accountId.startsWith("urn:li:organization:");

/** The URN a post and its uploads are by: the page's own, or the person a member's OpenID subject names. */
export const authorUrnOf = (accountId: string): string =>
  isOrganization(accountId) ? accountId : `urn:li:person:${accountId}`;

/** A post's URN: `urn:li:share:<id>` or `urn:li:ugcPost:<id>`. */
export const postUrn = /^urn:li:(?:share|ugcPost):[\w-]+$/u;

/**
 * LinkedIn's error body: `code` names the error, `status` repeats the
 * HTTP status (which tells LinkedIn's own answer from a page on the way),
 * `message` may quote the post, so it is only searched, never kept. The
 * token endpoint's is OAuth's `error`.
 */
const LinkedInError = Schema.Struct({
  status: Schema.optional(Schema.Number),
  code: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  errorDetails: Schema.optional(
    Schema.Struct({
      inputErrors: Schema.Struct({ code: Schema.optional(Schema.String) }).pipe(
        Schema.Array,
        Schema.optional,
      ),
    }),
  ),
});
type LinkedInError = typeof LinkedInError.Type;
const errorIn = (body: unknown): LinkedInError =>
  Option.getOrElse(Schema.decodeUnknownOption(LinkedInError)(body), (): LinkedInError => ({}));

/** How a LinkedIn call failed, as the adapters decide on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /**
   * LinkedIn answered a failure: its status, its error body (searched,
   * never kept), whether that body is LinkedIn's own (it repeats the
   * status; a page from a server on the way does not), and how long it
   * asked to wait.
   */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly error: LinkedInError;
      readonly own: boolean;
      readonly retryAfterMillis: number | null;
    }
  /** A 2xx whose body is not LinkedIn's documented shape. */
  | { readonly _tag: "Unreadable" };

type Answered = Extract<Failed, { readonly _tag: "Answered" }>;

const answered = (status: number, body: unknown, retryAfter: number | null): Answered => {
  const error = errorIn(body);
  return {
    _tag: "Answered",
    status,
    error,
    own: error.status === status,
    retryAfterMillis: retryAfter,
  };
};

/** Reads what an SDK call failed with. */
export const failedOf = (error: unknown): Failed => {
  const failure = sdkFailureOf(error);
  return failure._tag === "Answered"
    ? answered(failure.status, failure.body, failure.retryAfterMillis)
    : failure;
};

/** Reads a failed answer to a call written by hand as a failed SDK call is. */
export const failedOfAnswer = (answer: PlatformAnswer, now: number): Answered => {
  const body = Option.getOrUndefined(bodyAs(Schema.Unknown)(answer));
  return answered(answer.status, body, retryAfterMillis(answer, now));
};

/** What every read may bring back: comment lists and statistics run past the default megabyte. */
const readLimits: Partial<Limits> = { maxBytes: 2 * 1024 * 1024 };

/**
 * Runs one SDK call under the account's access token (none for the token
 * endpoint), failing with how it failed. The version and origins were
 * checked when the settings were read: one the SDK refuses is a defect.
 */
export const onLinkedIn =
  (
    http: PlatformHttp["Service"],
    settings: LinkedInSettings,
    accessToken: string | null,
    limits: Partial<Limits> = {},
  ) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    check({
      ...(accessToken === null ? {} : { accessToken: Redacted.make(accessToken) }),
      apiVersion: settings.version,
      apiBaseUrl: settings.api.origin,
      oauthBaseUrl: settings.token.origin,
    }).pipe(
      Effect.orDie,
      Effect.flatMap((checked) =>
        call.pipe(
          withSdk({ credentials: Credentials, retry: Retry }, checked),
          withLimits({ ...readLimits, ...limits }),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError(failedOf),
        ),
      ),
    );

/** Whether LinkedIn itself refused the token: its own 401, not a page of a server on the way. */
export const tokenRefused = (failed: Failed): boolean =>
  failed._tag === "Answered" && failed.status === 401 && failed.own;

/** Whether LinkedIn's error names this (its code, a field's code, its words): read to decide, never kept. */
const mentions = (error: LinkedInError, word: string) =>
  [
    error.code,
    error.message,
    ...(error.errorDetails?.inputErrors ?? []).map(({ code }) => code),
  ].some((text) => (text ?? "").toUpperCase().includes(word));

/** LinkedIn's limits are daily and reset at midnight UTC; it sends no header saying when. */
const untilMidnight = (said: number | null, now: number) => {
  if (said !== null) return said;
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  return midnight.getTime() - now;
};

/**
 * What LinkedIn's refusal means. No answer, or a 2xx in another shape, is
 * unavailable. A 401 in LinkedIn's own body is the token's (LinkedIn renews
 * a page's only with a refresh token). A 403 is about the member's role or
 * the app's permissions, never the token: refused with LinkedIn's code. A
 * 426 is the operator's version to move (`LINKEDIN_API_VERSION`); a 409 or
 * a post whose media is not uploaded yet asks to try again. `call` says
 * whether an upload or the post itself was refused.
 */
export const refusalOf = (failed: Failed, call: "media" | "post", now: number): CallRefusal => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
  const { status, error } = failed;
  // LinkedIn's own 401 carries its error body; a bare one is a page from something on the way, not the token's.
  if (status === 401)
    return failed.own ? TokenRefused.make() : Unavailable.make({ code: "http401" });
  if (status === 429)
    return RateLimited.make({
      code: null,
      retryAfterMillis: untilMidnight(failed.retryAfterMillis, now),
    });
  if (status >= 500) return Unavailable.make({ code: `http${status}` });
  if (status === 426) return Unavailable.make({ code: "apiVersionRetired" });
  if (call === "post" && mentions(error, "PROCESSING_FAILED"))
    return MediaRefused.make({ code: "processingFailed" });
  if (status === 409 || (call === "post" && mentions(error, "WAITING_UPLOAD")))
    return Unavailable.make({ code: `http${status}` });
  if (call === "post" && mentions(error, "DUPLICATE"))
    return ContentRefused.make({ code: "duplicate" });
  const code = error.code ?? error.errorDetails?.inputErrors?.[0]?.code ?? `http${status}`;
  return call === "media" ? MediaRefused.make({ code }) : ContentRefused.make({ code });
};

/** A token endpoint's answer as the sign-in reads it, the SDK's redacted values opened. */
export const tokenOf = (answer: {
  readonly access_token?: string | Redacted.Redacted<string> | undefined;
  readonly refresh_token?: string | Redacted.Redacted<string> | undefined;
  readonly expires_in?: number | undefined;
  readonly refresh_token_expires_in?: number | undefined;
  readonly scope?: string | undefined;
}) => {
  const open = (value: string | Redacted.Redacted<string> | undefined) =>
    Redacted.isRedacted(value) ? Redacted.value(value) : value;
  const accessToken = open(answer.access_token) ?? "";
  const refreshToken = open(answer.refresh_token);
  return accessToken === ""
    ? Option.none()
    : Option.some({
        access_token: accessToken,
        ...(refreshToken === undefined ? {} : { refresh_token: refreshToken }),
        ...(answer.expires_in === undefined ? {} : { expires_in: answer.expires_in }),
        ...(answer.refresh_token_expires_in === undefined
          ? {}
          : { refresh_token_expires_in: answer.refresh_token_expires_in }),
        ...(answer.scope === undefined ? {} : { scope: answer.scope }),
      });
};

/** The headers every SDK call sends, for the calls written by hand. */
const restHeaders = (settings: LinkedInSettings, accessToken: string) => ({
  accept: "application/json",
  authorization: `Bearer ${accessToken}`,
  "linkedin-version": settings.version,
  "x-restli-protocol-version": "2.0.0",
});

/**
 * The reads written by hand, where the SDK cannot make them: a GET of the
 * versioned API with the headers every SDK call sends, the query written
 * whole as Rest.li 2.0 reads its lists (`List(…)`), never encoded again.
 */
const restGet = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  path: string,
  query: string,
) =>
  http.send({
    url: new URL(`${path}?${query}`, settings.api),
    method: "GET",
    headers: restHeaders(settings, accessToken),
    body: null,
    maxBytes: readLimits.maxBytes ?? 2 * 1024 * 1024,
  });

/**
 * A new comment under a post or a comment (`on`), as `actor`, via
 * `@distilled.cloud/linkedin`'s `createSocialActionComment`.
 */
export const createComment = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  on: string,
  comment: {
    readonly actor: string;
    readonly object: string;
    readonly parentComment?: string;
    readonly message: { readonly text: string };
  },
): Effect.Effect<
  { readonly commentUrn?: string | undefined; readonly xRestliId?: string | undefined },
  Failed
> =>
  createSocialActionComment({ socialActionId: on, ...comment }).pipe(
    onLinkedIn(http, settings, accessToken),
  );

/**
 * One page of the comments under a post or a comment via
 * `@distilled.cloud/linkedin`'s `listSocialActionComments`.
 */
export const listComments = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  on: string,
  page: { readonly start: number; readonly count: number },
): Effect.Effect<ListSocialActionCommentsResponse, Failed> =>
  listSocialActionComments({
    socialActionId: on,
    start: page.start,
    count: page.count,
  }).pipe(onLinkedIn(http, settings, accessToken));

/**
 * Deletes a comment on an organization's post via `@distilled.cloud/linkedin`'s
 * `deleteSocialActionComment` (`DELETE /rest/socialActions/{urn}/comments/{id}?actor={orgUrn}`).
 */
export const deleteComment = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  on: string,
  commentId: string,
  actor: string,
): Effect.Effect<void, Failed> =>
  deleteSocialActionComment({ socialActionId: on, commentId, actor }).pipe(
    onLinkedIn(http, settings, accessToken),
    Effect.asVoid,
  );

/**
 * Likes a post or comment as an organization via `@distilled.cloud/linkedin`'s
 * `createReaction` (`POST /rest/reactions?actor={orgUrn}`).
 */
export const createLike = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  actor: string,
  rootUrn: string,
): Effect.Effect<void, Failed> =>
  createReaction({ actor, root: rootUrn, reactionType: "LIKE" }).pipe(
    onLinkedIn(http, settings, accessToken),
    Effect.asVoid,
  );

/**
 * Removes a like reaction on a post or comment via `@distilled.cloud/linkedin`'s
 * `deleteReaction` (`DELETE /rest/reactions/(actor:{orgUrn},entity:{urn})`).
 */
export const deleteLike = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  actor: string,
  entityUrn: string,
): Effect.Effect<void, Failed> =>
  deleteReaction({ actor, entity: entityUrn }).pipe(
    onLinkedIn(http, settings, accessToken),
    Effect.asVoid,
  );

/**
 * A page's lifetime statistics of one post made in the Posts API.
 *
 * SDK gap: `findOrganizationalEntityShareStatisticsByOrganizationalEntity`
 * takes `shares` but not `ugcPosts`, so it cannot read a `urn:li:ugcPost`
 * post's. This read stays written by hand until distilled adds `ugcPosts`
 * (https://github.com/alchemy-run/distilled/issues/2146), then moves to
 * the SDK beside a share's, which goes through it already.
 */
export const ugcPostStatistics = (
  http: PlatformHttp["Service"],
  settings: LinkedInSettings,
  accessToken: string,
  page: string,
  urn: string,
) =>
  restGet(
    http,
    settings,
    accessToken,
    "/rest/organizationalEntityShareStatistics",
    `q=organizationalEntity&organizationalEntity=${encodedUrn(page)}&ugcPosts=List(${encodeURIComponent(urn)})`,
  );

/** Bytes to an upload address LinkedIn gave: with the token to its own hosts only. */
export const put = (
  http: PlatformHttp["Service"],
  accessToken: string | null,
  url: URL,
  body: Uint8Array,
) =>
  http.send({
    url,
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
      ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }),
    },
    body,
    timeout: Duration.minutes(5),
  });

/** A large file to an upload address LinkedIn gave, streamed (`MediaFiles.streamOf`): never whole in memory. */
export const putStream = <E>(
  http: PlatformHttp["Service"],
  accessToken: string | null,
  url: URL,
  upload: Upload<E>,
) =>
  http.send({
    url,
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
      ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }),
    },
    body: null,
    stream: upload,
    timeout: Duration.minutes(15),
  });

/** An upload address from LinkedIn's answer, accepted only on LinkedIn's own hosts (or its API's origin, a fake's). */
export const uploadUrlOf = (
  value: string | undefined,
  api: URL,
): Effect.Effect<URL, MediaRefused> => {
  const url = URL.parse(value ?? "");
  const ours =
    url !== null &&
    (url.origin === api.origin ||
      (url.protocol === "https:" &&
        (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))));
  return ours
    ? Effect.succeed(url)
    : Effect.fail(MediaRefused.make({ code: "uploadUrlNotAllowed" }));
};
