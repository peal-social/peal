import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { CallRefusal } from "../Adapter.ts";
import { bodyAs, json, retryAfterMillis } from "../Exchange.ts";
import type { PlatformAnswer, PlatformHttp, Upload } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";

// LinkedIn's versioned REST API, as every LinkedIn adapter calls it:
// every request names the API version (`Linkedin-Version`, without which
// LinkedIn answers 400, and 426 once it is retired) and Rest.li 2.0.
// LinkedIn has no SDK in `@distilled.cloud`: these requests are written
// by hand over `PlatformHttp`, from LinkedIn's Marketing API references.

/** A URN as Rest.li 2.0 takes one in a path or a query: every reserved character escaped, parentheses included. */
export const encodedUrn = (urn: string): string => encodeURIComponent(urn).replaceAll("(", "%28").replaceAll(")", "%29");

/** Whether the account is a company page: its id is the page's URN. */
export const isOrganization = (accountId: string): boolean => accountId.startsWith("urn:li:organization:");

/** The URN a post and its uploads are by: the page's own, or the person a member's OpenID subject names. */
export const authorUrnOf = (accountId: string): string => (isOrganization(accountId) ? accountId : `urn:li:person:${accountId}`);

/** A post's URN: `urn:li:share:<id>` or `urn:li:ugcPost:<id>`. */
export const postUrn = /^urn:li:(?:share|ugcPost):[\w-]+$/u;

/**
 * LinkedIn's error body: `code` names the error, `status` repeats the
 * HTTP status (which tells LinkedIn's own answer from a page on the way),
 * `message` may quote the post, so it is only searched, never kept.
 */
export const LinkedInError = Schema.Struct({
  status: Schema.optional(Schema.Number),
  code: Schema.optional(Schema.String),
  serviceErrorCode: Schema.optional(Schema.Number),
  message: Schema.optional(Schema.String),
  errorDetails: Schema.optional(
    Schema.Struct({ inputErrors: Schema.optional(Schema.Array(Schema.Struct({ code: Schema.optional(Schema.String) }))) }),
  ),
});
export type LinkedInError = typeof LinkedInError.Type;

export const errorOf = (answer: PlatformAnswer): LinkedInError => Option.getOrElse(bodyAs(LinkedInError)(answer), (): LinkedInError => ({}));

/** Whether a refusal is LinkedIn's own JSON, not a server's page on the way. */
export const isLinkedInError = (answer: PlatformAnswer): boolean => errorOf(answer).status === answer.status;

/** Whether LinkedIn's error names this (its code, a field's code, its words): read to decide, never kept. */
const mentions = (error: LinkedInError, word: string) =>
  [error.code, error.message, ...(error.errorDetails?.inputErrors ?? []).map(({ code }) => code)].some((text) =>
    (text ?? "").toUpperCase().includes(word),
  );

/** LinkedIn's limits are daily and reset at midnight UTC; it sends no header saying when. */
const untilMidnight = (answer: PlatformAnswer, now: number) => {
  const said = retryAfterMillis(answer, now);
  if (said !== null) return said;
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  return midnight.getTime() - now;
};

/**
 * What LinkedIn's refusal means. A 401 in LinkedIn's own body is the token's (LinkedIn renews a
 * page's only with a refresh token). A 403 is about the member's role or
 * the app's permissions, never the token: refused with LinkedIn's code. A
 * 426 is the operator's version to move (`LINKEDIN_API_VERSION`); a 409 or
 * a post whose media is not uploaded yet asks to try again. `call` says
 * whether an upload or the post itself was refused.
 */
export const refusalOf = (answer: PlatformAnswer, call: "media" | "post", now: number): CallRefusal => {
  const { status } = answer;
  const error = errorOf(answer);
  // LinkedIn's own 401 carries its error body; a bare one is a page from something on the way, not the token's.
  if (status === 401) return isLinkedInError(answer) ? new TokenRefused() : new Unavailable({ code: "http401" });
  if (status === 429) return new RateLimited({ code: null, retryAfterMillis: untilMidnight(answer, now) });
  if (status >= 500) return new Unavailable({ code: `http${status}` });
  if (status === 426) return new Unavailable({ code: "apiVersionRetired" });
  if (call === "post" && mentions(error, "PROCESSING_FAILED")) return new MediaRefused({ code: "processingFailed" });
  if (status === 409 || (call === "post" && mentions(error, "WAITING_UPLOAD"))) return new Unavailable({ code: `http${status}` });
  if (call === "post" && mentions(error, "DUPLICATE")) return new ContentRefused({ code: "duplicate" });
  const code = error.code ?? error.errorDetails?.inputErrors?.[0]?.code ?? `http${status}`;
  return call === "media" ? new MediaRefused({ code }) : new ContentRefused({ code });
};

/** The calls the adapters make to LinkedIn's REST API, with the account's token and the pinned version. */
export const linkedinRest = (http: PlatformHttp["Service"], settings: LinkedInSettings) => {
  const headers = (accessToken: string, extra: Readonly<Record<string, string>> = {}) => ({
    accept: "application/json",
    authorization: `Bearer ${accessToken}`,
    "linkedin-version": settings.version,
    "x-restli-protocol-version": "2.0.0",
    ...extra,
  });
  return {
    /** A GET; `query` written whole, as Rest.li 2.0 reads its lists (`List(…)`), never encoded again. */
    get: (accessToken: string, path: string, query = "", extra: Readonly<Record<string, string>> = {}) =>
      http.send({
        url: new URL(`${path}${query === "" ? "" : `?${query}`}`, settings.api),
        method: "GET",
        headers: headers(accessToken, extra),
        body: null,
        maxBytes: 2 * 1024 * 1024,
      }),
    /** A JSON POST. */
    post: (accessToken: string, path: string, body: unknown, extra: Readonly<Record<string, string>> = {}) => {
      const sent = json(body);
      return http.send({
        url: new URL(path, settings.api),
        method: "POST",
        headers: { ...headers(accessToken, extra), ...sent.headers },
        body: sent.body,
      });
    },
    delete: (accessToken: string, path: string) =>
      http.send({ url: new URL(path, settings.api), method: "DELETE", headers: headers(accessToken), body: null }),
    /** Bytes to an upload address LinkedIn gave: with the token to its own hosts only. */
    put: (accessToken: string | null, url: URL, body: Uint8Array) =>
      http.send({
        url,
        method: "PUT",
        headers: { "content-type": "application/octet-stream", ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }) },
        body,
        timeout: Duration.minutes(5),
      }),
    /** A large file to an upload address LinkedIn gave, streamed (`MediaFiles.streamOf`): never whole in memory. */
    putStream: <E>(accessToken: string | null, url: URL, upload: Upload<E>) =>
      http.send({
        url,
        method: "PUT",
        headers: { "content-type": "application/octet-stream", ...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }) },
        body: null,
        stream: upload,
        timeout: Duration.minutes(15),
      }),
  };
};

/** An upload address from LinkedIn's answer, accepted only on LinkedIn's own hosts (or its API's origin, a fake's). */
export const uploadUrlOf = (value: string, api: URL): Effect.Effect<URL, MediaRefused> => {
  const url = URL.parse(value);
  const ours =
    url !== null &&
    (url.origin === api.origin || (url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))));
  return ours ? Effect.succeed(url) : Effect.fail(new MediaRefused({ code: "uploadUrlNotAllowed" }));
};
