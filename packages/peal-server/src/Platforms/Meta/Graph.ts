import {
  Credentials as BusinessCredentials,
  check as checkBusiness,
} from "@distilled.cloud/meta-business/Credentials";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import { Retry as BusinessRetry } from "@distilled.cloud/meta-business/Retry";
import {
  Credentials as ThreadsCredentials,
  check as checkThreads,
} from "@distilled.cloud/meta-threads/Credentials";
import type { MetaThreadsOpContext } from "@distilled.cloud/meta-threads/Protocol";
import { Retry as ThreadsRetry } from "@distilled.cloud/meta-threads/Retry";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { Outcome } from "../Adapter.ts";
import { bodyAs, form, retryAfterMillis, unanswered } from "../Exchange.ts";
import { hmacSha256Hex } from "../PlatformCrypto.ts";
import { type NoAnswer, type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { type Limits, noAnswerOf, redirectOf, withLimits, withSdk } from "../SdkHttp.ts";

// How Facebook Pages, Instagram and Threads reach Meta: the Graph API
// through `@distilled.cloud/meta-business`, the Threads API through
// `@distilled.cloud/meta-threads`, each through `withSdk` (the guarded
// client, no span, no retry of the SDK's), and the few calls neither SDK
// has (the OAuth code exchanges, Instagram Login's token endpoints, the
// reels' upload host) over `PlatformHttp`. Every Graph call made with a
// token of Meta's main app carries its `appsecret_proof`, the HMAC-SHA256
// of the token under the app's secret, which the SDK does not add: a
// token stolen without the secret is useless. What failed is read as a
// status and Meta's error code and subcode, never its message, which may
// quote what was sent.

/** The Graph API version Peal calls Facebook and Instagram with, on both of Instagram's hosts. */
export const graphVersion = "v27.0";

/** The Threads API's version, which moves on its own. */
export const threadsVersion = "v1.0";

/** An app of Meta's developer dashboard: its id and its secret. */
export interface MetaApp {
  readonly appId: string;
  readonly appSecret: Redacted.Redacted<string>;
}

/** Where Meta's services are: production's by default, a test's fakes otherwise. */
export interface MetaHosts {
  /** Facebook Login's dialog. */
  readonly facebookDialog: string;
  /** The Graph API: Facebook Pages, Instagram through a Page, the ads. */
  readonly facebookGraph: string;
  /** The host a Page's reels and video stories are uploaded to. */
  readonly facebookUpload: string;
  /** Where Instagram Login's code is exchanged. */
  readonly instagramApi: string;
  /** Instagram Login's sign-in page. */
  readonly instagramAuthorize: string;
  /** The Instagram API with Instagram Login. */
  readonly instagramGraph: string;
  /** The Threads sign-in page. */
  readonly threadsAuthorize: string;
  /** The Threads API. */
  readonly threadsGraph: string;
}

export const metaHosts: MetaHosts = {
  facebookDialog: "https://www.facebook.com",
  facebookGraph: "https://graph.facebook.com",
  facebookUpload: "https://rupload.facebook.com",
  instagramApi: "https://api.instagram.com",
  instagramAuthorize: "https://www.instagram.com",
  instagramGraph: "https://graph.instagram.com",
  threadsAuthorize: "https://threads.net",
  threadsGraph: "https://graph.threads.net",
};

/** How often a container, a video or a publishing phase is read while Meta processes it, and how many times. */
export interface Polling {
  readonly every: Duration.Duration;
  readonly times: number;
}

/** Two minutes of reads, every five seconds: what one publish call waits inside the account's gate. */
export const defaultPolling: Polling = { every: Duration.seconds(5), times: 24 };

/** Waits `polling.every`, never when it is zero (a test's). */
export const pause = (polling: Polling) =>
  Duration.isZero(polling.every) ? Effect.void : Effect.sleep(polling.every);

/** The `appsecret_proof` of a token: the HMAC-SHA256 of the token under the app's secret, in hexadecimal. */
export const appSecretProof = (
  token: string,
  secret: Redacted.Redacted<string>,
): Effect.Effect<string> => hmacSha256Hex(Redacted.value(secret), token);

/** Adds the `appsecret_proof` of `token` to `url`'s query where the token is the app's; nothing without an app. */
export const addProof = (url: URL, token: string, app: MetaApp | null): Effect.Effect<void> =>
  app === null
    ? Effect.void
    : Effect.map(appSecretProof(token, app.appSecret), (proof) => {
        url.searchParams.set("appsecret_proof", proof);
      });

// --- How a call failed -------------------------------------------------------

/** How a call to Meta failed, as the adapters decide on it. */
export type Failed =
  /** No answer came back: never sent, or maybe landed. */
  | { readonly _tag: "NoAnswer"; readonly noAnswer: NoAnswer }
  /** Meta answered a failure: its status, its error's code and subcode, and whether it said to try again. */
  | {
      readonly _tag: "Answered";
      readonly status: number;
      readonly code: number | null;
      readonly subcode: number | null;
      readonly transient: boolean;
      readonly retryAfterMillis: number | null;
    }
  /** A 2xx whose body is not the documented shape. */
  | { readonly _tag: "Unreadable" };

// The Graph API's error (`{ error: { code, error_subcode, is_transient } }`), and the
// Threads and Instagram token endpoints' (`{ error_type, code }`). Messages are never read.
const ErrorBody = Schema.Union([
  Schema.Struct({
    error: Schema.Struct({
      code: Schema.optional(Schema.Finite),
      error_subcode: Schema.optional(Schema.Finite),
      is_transient: Schema.optional(Schema.Boolean),
    }),
  }),
  Schema.Struct({
    code: Schema.optional(Schema.Finite),
    error_type: Schema.optional(Schema.String),
  }),
]);
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

const noMetaError = { code: null, subcode: null, transient: false } as const;

const errorOf = (parsed: Option.Option<typeof ErrorBody.Type>) =>
  Option.match(parsed, {
    onNone: () => noMetaError,
    onSome: (decoded) =>
      "error" in decoded
        ? {
            code: decoded.error.code ?? null,
            subcode: decoded.error.error_subcode ?? null,
            transient: decoded.error.is_transient ?? false,
          }
        : { code: decoded.code ?? null, subcode: null, transient: false },
  });

// The status of each of core's classes for a failed response.
const statusOfClass: ReadonlyMap<string, number> = new Map([
  ["BadRequest", 400],
  ["Unauthorized", 401],
  ["Forbidden", 403],
  ["NotFound", 404],
  ["Conflict", 409],
  ["UnprocessableEntity", 422],
  ["Locked", 423],
  ["TooManyRequests", 429],
  ["InternalServerError", 500],
  ["BadGateway", 502],
  ["ServiceUnavailable", 503],
  ["GatewayTimeout", 504],
]);

const Fields = Schema.Struct({
  status: Schema.optional(Schema.Finite),
  body: Schema.optional(Schema.Unknown),
});

const retryAfterOf = (error: {
  readonly _tag: unknown;
  readonly retryAfter?: unknown;
}): number | null =>
  Predicate.hasProperty(error, "retryAfter") && Duration.isDuration(error.retryAfter)
    ? Duration.toMillis(error.retryAfter)
    : null;

/** Reads what an SDK call failed with: its status, Meta's code and subcode from the body, never the message. */
export const failedOf = (error: { readonly _tag: string }): Failed => {
  if (error instanceof HttpClientError.HttpClientError) {
    // A redirect, never followed (`SdkHttp`): answered with its status.
    const redirect = redirectOf(error);
    if (redirect !== undefined)
      return {
        _tag: "Answered",
        status: redirect.status,
        ...noMetaError,
        retryAfterMillis: null,
      };
    const noAnswer: NoAnswer = noAnswerOf(error) ?? {
      _tag: "NoAnswer",
      sent: "unsent",
      reason: null,
    };
    return { _tag: "NoAnswer", noAnswer };
  }
  if (error._tag === "MetaBusinessParseError" || error._tag === "MetaThreadsParseError")
    return { _tag: "Unreadable" };
  const fields = Option.getOrElse(
    Schema.decodeUnknownOption(Fields)(error),
    (): typeof Fields.Type => ({}),
  );
  const status = statusOfClass.get(error._tag) ?? fields.status;
  if (status === undefined) {
    // The SDK could not make the request (its input, its configuration): nothing left.
    return { _tag: "NoAnswer", noAnswer: { _tag: "NoAnswer", sent: "unsent", reason: null } };
  }
  return {
    _tag: "Answered",
    status,
    ...errorOf(decodeErrorBody(fields.body)),
    retryAfterMillis: retryAfterOf(error),
  };
};

/** Reads a hand-written call's answer that is not a success. */
export const failedAnswer = (answer: PlatformAnswer, now: number): Failed => ({
  _tag: "Answered",
  status: answer.status,
  ...errorOf(bodyAs(ErrorBody)(answer)),
  retryAfterMillis: retryAfterMillis(answer, now),
});

/**
 * Why Meta refused a call, sorted for the code that acts on it, from the
 * Graph API's "Handling Errors" and "Rate Limiting" pages:
 *
 * - `token`: the token is invalid, expired or revoked (102, 190, 492; a
 *   bare 401), or lacks a permission (`permission`: 10, 200 to 299), which
 *   no new token from the same sign-in gives;
 * - `rateLimited`: 4, 17, 32, 613, 368, 80001 to 80014, Instagram's
 *   publishing limit (9/2207042), or a 429;
 * - `unavailable`: Meta failed or said to try again (1, 2, `is_transient`, a 5xx);
 * - `duplicate`: the same post was just published (506);
 * - `gone`: the object does not exist, or cannot be loaded (100/33, a 404);
 * - `refused`: anything else, with `code` naming it (`graph<code>` or
 *   `graph<code>.<subcode>`, else `http<status>`).
 */
export type Refusal =
  | { readonly _tag: "token"; readonly code: string; readonly permission: boolean }
  | { readonly _tag: "rateLimited"; readonly retryAfterMillis: number | null }
  | { readonly _tag: "unavailable"; readonly code: string }
  | { readonly _tag: "duplicate" }
  | { readonly _tag: "gone"; readonly code: string }
  | { readonly _tag: "refused"; readonly code: string };

const isPermissionCode = (code: number) => code === 10 || (code >= 200 && code <= 299);
const isTokenCode = (code: number) =>
  code === 102 || code === 190 || code === 492 || isPermissionCode(code);
const isRateLimitCode = (code: number) =>
  code === 4 ||
  code === 17 ||
  code === 32 ||
  code === 613 ||
  code === 368 ||
  (code >= 80_001 && code <= 80_014);

/** Meta's code as kept for support: `graph<code>[.<subcode>]`, else the status. */
export const codeName = (failed: Extract<Failed, { _tag: "Answered" }>): string => {
  if (failed.code === null) return `http${failed.status}`;
  if (failed.subcode === null) return `graph${failed.code}`;
  return `graph${failed.code}.${failed.subcode}`;
};

/** What an answered failure means, by its status, code and subcode. */
export const refusalOf = (failed: Extract<Failed, { _tag: "Answered" }>): Refusal => {
  const { code, subcode, status } = failed;
  const name = codeName(failed);
  if (code !== null) {
    if (isTokenCode(code)) return { _tag: "token", code: name, permission: isPermissionCode(code) };
    if (isRateLimitCode(code) || (code === 9 && subcode === 2_207_042)) {
      return { _tag: "rateLimited", retryAfterMillis: failed.retryAfterMillis };
    }
    if (code === 1 || code === 2 || failed.transient) return { _tag: "unavailable", code: name };
    if (code === 506) return { _tag: "duplicate" };
    if (code === 100 && subcode === 33) return { _tag: "gone", code: name };
  }
  if (status === 429) return { _tag: "rateLimited", retryAfterMillis: failed.retryAfterMillis };
  if (status >= 500) return { _tag: "unavailable", code: name };
  if (code === null && status === 401) return { _tag: "token", code: name, permission: false };
  if (code === null && status === 404) return { _tag: "gone", code: name };
  return { _tag: "refused", code: name };
};

/** A refused call that changed nothing: what publishing's adapters answer, the files' steps refused as media. */
export const callRefusal = (
  failed: Failed,
  as: "content" | "media" = "content",
): Unavailable | RateLimited | TokenRefused | ContentRefused | MediaRefused => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
  return Match.value(refusalOf(failed)).pipe(
    Match.withReturnType<
      Unavailable | RateLimited | TokenRefused | ContentRefused | MediaRefused
    >(),
    Match.tag("gone", "refused", (refusal) =>
      as === "media"
        ? MediaRefused.make({ code: refusal.code })
        : ContentRefused.make({ code: refusal.code }),
    ),
    Match.tagsExhaustive({
      token: (refusal) =>
        // A permission the token lacks is refused again with any token the same sign-in gives:
        // the call fails, and the account, which works for every other call, stays connected.
        refusal.permission ? ContentRefused.make({ code: refusal.code }) : TokenRefused.make(),
      rateLimited: (refusal) =>
        RateLimited.make({ code: null, retryAfterMillis: refusal.retryAfterMillis }),
      unavailable: (refusal) => Unavailable.make({ code: refusal.code }),
      duplicate: () => ContentRefused.make({ code: "duplicate" }),
    }),
  );
};

/**
 * A renewal's failure: only Meta's refusal of the token itself (102, 190,
 * 492, a bare 401) is the token's; a rate limit, a transient code, a
 * permission or anything else Meta answers as a 400 or 403 keeps the set,
 * and is unavailable, so the account is never marked for it.
 */
export const renewalRefusal = (failed: Failed): Unavailable | TokenRefused => {
  if (failed._tag === "NoAnswer") return unanswered(failed.noAnswer);
  if (failed._tag === "Unreadable") return Unavailable.make({ code: "unreadableAnswer" });
  const refusal = refusalOf(failed);
  return refusal._tag === "token" && !refusal.permission
    ? TokenRefused.make()
    : Unavailable.make({ code: codeName(failed) });
};

/** A read's failure: the token refused, a rate limit, else the platform unavailable. */
export const readRefusal = (failed: Failed): Unavailable | RateLimited | TokenRefused => {
  const refusal = callRefusal(failed);
  return refusal._tag === "ContentRefused" || refusal._tag === "MediaRefused"
    ? Unavailable.make({ code: refusal.code })
    : refusal;
};

/**
 * The failure of the one request that makes something visible: no answer,
 * an unreadable answer, or Meta failing on it, and it may be live
 * (`Unknown`); any other refusal changed nothing.
 */
export const commitFailed = (
  failed: Failed,
): Effect.Effect<
  Outcome,
  Unavailable | RateLimited | TokenRefused | ContentRefused | MediaRefused
> => {
  if (failed._tag === "NoAnswer") {
    return failed.noAnswer.sent === "unsent"
      ? Effect.fail(unanswered(failed.noAnswer))
      : Effect.succeed({ _tag: "Unknown", reason: "noResponse" });
  }
  if (failed._tag === "Unreadable")
    return Effect.succeed({ _tag: "Unknown", reason: "unreadableResponse" });
  const refusal = refusalOf(failed);
  return refusal._tag === "unavailable"
    ? Effect.succeed({ _tag: "Unknown", reason: "noResponse" })
    : Effect.fail(callRefusal(failed));
};

// --- Usage ceilings ----------------------------------------------------------

/**
 * How much of Meta's rate limits an answer says is used, from the Graph
 * API's "Rate Limiting" page: `X-App-Usage` (the app's, codes 4 and 17),
 * `X-Business-Use-Case-Usage` (per Page, Instagram account or ad account,
 * each entry with `estimated_time_to_regain_access` in minutes) and the
 * Marketing API's `X-Ad-Account-Usage` (`acc_id_util_pct`,
 * `reset_time_duration` in seconds). `percent` is the highest share any
 * header reports; `waitMillis` the longest wait Meta gave, when it gave one.
 */
export interface GraphUsage {
  readonly percent: number;
  readonly waitMillis: number | null;
}

const Shares = Schema.Struct({
  call_count: Schema.optional(Schema.Finite),
  total_cputime: Schema.optional(Schema.Finite),
  total_time: Schema.optional(Schema.Finite),
  estimated_time_to_regain_access: Schema.optional(Schema.Finite),
});
const decodeAppUsage = Schema.decodeUnknownOption(Schema.fromJsonString(Shares));
const decodeBusinessUsage = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Shares))),
);
const decodeAccountUsage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      acc_id_util_pct: Schema.optional(Schema.Finite),
      reset_time_duration: Schema.optional(Schema.Finite),
    }),
  ),
);

const highest = (shares: typeof Shares.Type) =>
  Math.max(shares.call_count ?? 0, shares.total_cputime ?? 0, shares.total_time ?? 0);

/** What an answer's usage headers say; null when it has none. Every field is optional: Meta adds and drops some between versions. */
export const usageOf = (
  headers: Readonly<Record<string, string | undefined>>,
): GraphUsage | null => {
  const header = (name: string) => headers[name] ?? headers[name.toLowerCase()];
  const app = Option.getOrUndefined(decodeAppUsage(header("x-app-usage") ?? ""));
  const business = Option.getOrUndefined(
    Option.map(decodeBusinessUsage(header("x-business-use-case-usage") ?? ""), (objects) =>
      Object.values(objects).flat(),
    ),
  );
  const account = Option.getOrUndefined(decodeAccountUsage(header("x-ad-account-usage") ?? ""));
  if (app === undefined && business === undefined && account === undefined) return null;
  const waits = [
    ...(business ?? []).flatMap((each) =>
      each.estimated_time_to_regain_access !== undefined && each.estimated_time_to_regain_access > 0
        ? [each.estimated_time_to_regain_access * 60_000]
        : [],
    ),
    ...(account?.reset_time_duration !== undefined && account.reset_time_duration > 0
      ? [account.reset_time_duration * 1000]
      : []),
  ];
  return {
    percent: Math.max(
      app === undefined ? 0 : highest(app),
      ...(business ?? []).map(highest),
      account?.acc_id_util_pct ?? 0,
    ),
    waitMillis: waits.length === 0 ? null : Math.max(...waits),
  };
};

/** The share of Meta's limits past which a sweep stops reading and leaves the rest for later, as the old server did. */
export const haltAtPercent = 75;

/** The usage that answers what a series of reads saw: the highest share, and the longest wait. */
export const usageWatch = () => {
  let seen: GraphUsage | null = null;
  return {
    observe: (usage: GraphUsage) => {
      seen =
        seen === null
          ? usage
          : {
              percent: Math.max(seen.percent, usage.percent),
              waitMillis:
                usage.waitMillis === null
                  ? seen.waitMillis
                  : Math.max(seen.waitMillis ?? 0, usage.waitMillis),
            };
    },
    /** Whether the reads should stop here: Meta's limits are near. */
    halted: () => seen !== null && seen.percent >= haltAtPercent,
    seen: () => seen,
  };
};

// --- Calling Meta ----------------------------------------------------------

/** Who a call is made as: the token, the API's origin, and the app whose proof it carries (none for Instagram Login's and Threads' tokens). */
export interface As {
  readonly token: string;
  readonly origin: string;
  readonly proofOf: MetaApp | null;
}

/**
 * One `meta-business` call as an account, through `withSdk`, with the
 * `appsecret_proof` added to its query where the token is the main app's.
 */
export const graph =
  (as: As, limits: Partial<Limits> = {}, observe?: (usage: GraphUsage) => void) =>
  <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E, MetaBusinessOpContext>) =>
    Effect.gen(function* () {
      const http = yield* PlatformHttp;
      const config = yield* checkBusiness({
        accessToken: Redacted.make(as.token),
        apiVersion: graphVersion,
        apiBaseUrl: as.origin,
      }).pipe(Effect.orDie);
      const proof =
        as.proofOf === null ? null : yield* appSecretProof(as.token, as.proofOf.appSecret);
      const proven =
        proof === null && observe === undefined
          ? call
          : call.pipe(
              Effect.provideServiceEffect(
                HttpClient.HttpClient,
                Effect.map(Effect.service(HttpClient.HttpClient), (client) => {
                  const signed =
                    proof === null
                      ? client
                      : HttpClient.mapRequest(
                          client,
                          HttpClientRequest.setUrlParam("appsecret_proof", proof),
                        );
                  // The usage headers of every answer, which the SDK does not hand back.
                  return observe === undefined
                    ? signed
                    : HttpClient.tap(signed, (response) =>
                        Effect.sync(() => {
                          const usage = usageOf(response.headers);
                          if (usage !== null) observe(usage);
                        }),
                      );
                }),
              ),
            );
      return yield* proven.pipe(
        withSdk({ credentials: BusinessCredentials, retry: BusinessRetry }, config),
        withLimits(limits),
        Effect.mapError(failedOf),
        Effect.provideService(PlatformHttp, http),
      );
    });

/** One `meta-threads` call with a Threads token, through `withSdk`. */
export const threads =
  (token: string, origin: string, limits: Partial<Limits> = {}) =>
  <A, E extends { readonly _tag: string }>(call: Effect.Effect<A, E, MetaThreadsOpContext>) =>
    Effect.gen(function* () {
      const http = yield* PlatformHttp;
      const config = yield* checkThreads({
        accessToken: Redacted.make(token),
        apiVersion: threadsVersion,
        apiBaseUrl: origin,
      }).pipe(Effect.orDie);
      return yield* call.pipe(
        withSdk({ credentials: ThreadsCredentials, retry: ThreadsRetry }, config),
        withLimits(limits),
        Effect.mapError(failedOf),
        Effect.provideService(PlatformHttp, http),
      );
    });

/**
 * A call neither SDK has, over `PlatformHttp`: its answer read as
 * `schema`, a 2xx in another shape `Unreadable`, anything else as Meta
 * answered it.
 */
export const exchange = <A>(
  request: {
    readonly url: URL;
    readonly method: "GET" | "POST" | "DELETE";
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array | null;
  },
  schema: Schema.Codec<A, unknown>,
  timeout?: Duration.Input,
) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const answer = yield* http
      .send({
        url: request.url,
        method: request.method,
        headers: { accept: "application/json", ...request.headers },
        body: request.body ?? null,
        ...(timeout === undefined ? {} : { timeout }),
      })
      .pipe(Effect.mapError((noAnswer): Failed => ({ _tag: "NoAnswer", noAnswer })));
    if (answer.status < 200 || answer.status >= 300) {
      const nowMillis = yield* Clock.currentTimeMillis;
      return yield* Effect.fail(failedAnswer(answer, nowMillis));
    }
    return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(
      new TextDecoder().decode(answer.body),
    ).pipe(Effect.mapError((): Failed => ({ _tag: "Unreadable" })));
  });

/** A form POST over `PlatformHttp` (the OAuth code exchanges). */
export const postForm = <A>(
  url: URL,
  fields: Readonly<Record<string, string>>,
  schema: Schema.Codec<A, unknown>,
) => {
  const body = form(fields);
  return exchange({ url, method: "POST", headers: body.headers, body: body.body }, schema);
};

/** A GET with its query over `PlatformHttp` (the token endpoints neither SDK routes). */
export const getQuery = <A>(
  url: URL,
  query: Readonly<Record<string, string>>,
  schema: Schema.Codec<A, unknown>,
) => {
  const withQuery = new URL(url);
  for (const [name, value] of Object.entries(query)) withQuery.searchParams.set(name, value);
  return exchange({ url: withQuery, method: "GET" }, schema);
};

/**
 * A Graph read `meta-business` cannot make as Meta documents it (an
 * insights edge whose `metric` and `period` the spec types as objects),
 * over `PlatformHttp`: the token in the header, the proof in the query.
 */
export const graphGet = <A>(
  as: As,
  path: string,
  query: Readonly<Record<string, string>>,
  schema: Schema.Codec<A, unknown>,
) => {
  const url = versioned(as.origin, graphVersion, path);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return addProof(url, as.token, as.proofOf).pipe(
    Effect.andThen(
      exchange({ url, method: "GET", headers: { authorization: `Bearer ${as.token}` } }, schema),
    ),
  );
};

/** An address at the API's version: `<origin>/<version><path>`. */
export const versioned = (origin: string, version: string, path: string) =>
  new URL(`/${version}${path}`, origin);

// --- What every adapter reads alike ----------------------------------------

/** An instant as Meta writes it: ISO 8601 with a `+0000` offset, or with a colon. */
export const instantOf = (written: string | undefined): Date | null => {
  if (written === undefined) return null;
  return Option.getOrNull(
    Option.map(DateTime.make(written.replace(/([+-]\d{2})(\d{2})$/u, "$1:$2")), DateTime.toDateUtc),
  );
};

/** Graph's paging, as far as Peal follows it. */
export const Paging = Schema.optional(
  Schema.Struct({
    cursors: Schema.optional(Schema.Struct({ after: Schema.optional(Schema.String) })),
    next: Schema.optional(Schema.String),
  }),
);

/** The cursor of the next page, none when this one is the last. */
export const nextCursor = (paging: typeof Paging.Type): string | null =>
  paging?.next === undefined || paging.cursors?.after === undefined || paging.cursors.after === ""
    ? null
    : paging.cursors.after;

/** An open answer read as `schema`, or `Unreadable`. */
export const decoded = <A>(schema: Schema.Codec<A, unknown>) =>
  flow(
    Schema.decodeUnknownOption(schema),
    Option.match({
      onNone: (): Effect.Effect<A, Failed> => Effect.fail({ _tag: "Unreadable" }),
      onSome: (found): Effect.Effect<A, Failed> => Effect.succeed(found),
    }),
  );

/** Meta's ids, which its pages write as text or as numbers. */
export const IdText = Schema.Union([Schema.String, Schema.Finite]);

/** The answer of a call that makes something: its id. */
export const Made = Schema.Struct({ id: IdText });

/** The answer of a call that sets a state. */
export const Succeeded = Schema.Struct({ success: Schema.Boolean });

/** One post the account published lately, as a lookup reads it. */
export interface Listed {
  readonly id: string;
  readonly text: string;
  readonly at: Date | null;
  readonly permalink: string | null;
}

// Meta's clock and Peal's may differ by a little.
const clockSlack = 60_000;

/**
 * The call's post among the account's latest: the one published since the
 * call started with its text, when exactly one is. Meta keeps no
 * idempotency key, so the text and the time are all a lookup has.
 */
export const matching = (
  text: string,
  startedAtMillis: number,
  listed: ReadonlyArray<Listed>,
): Listed | null => {
  const since = startedAtMillis - clockSlack;
  const found = listed.filter(
    (each) => each.text.trim() === text.trim() && (each.at === null || each.at.getTime() >= since),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
};

/** A token as the SDK gives it: text, or `Redacted` where its spec marks it sensitive. */
export const TokenText = Schema.Union([
  Schema.String,
  Schema.declare((value: unknown): value is Redacted.Redacted<string> =>
    Redacted.isRedacted(value),
  ),
]);

/** A token's text, whichever way the SDK gave it. */
export const reveal = (value: string | Redacted.Redacted<string>): string =>
  Predicate.isString(value) ? value : Redacted.value(value);
