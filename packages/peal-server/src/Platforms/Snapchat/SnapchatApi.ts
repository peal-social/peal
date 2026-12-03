import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { bodyAs, retryAfterMillis } from "../Exchange.ts";
import type { PlatformAnswer } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Snap's Public Profile API (developers.snap.com, Marketing API, Public
// Profile API, read 2026-11-26 by the old server's authors), hand-written
// over `PlatformHttp`: no SDK exists. Every Business API answer carries
// `request_status` (`SUCCESS`, `ERROR`, or `PARTIAL` on a list), and an
// error `error_code`, `debug_message` and `display_message`. The two
// messages may quote what was sent, so they are never read; the pages do
// not say which HTTP status comes with `ERROR`, so an answer is a success
// only when its body says `SUCCESS`. From the old server's
// `snapchat-api.ts` and `snapchat-refusal.ts`.

/** The OAuth app the operator made in Snap's Business Manager, and where Snap is. */
export interface SnapchatSettings {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** `https://accounts.snapchat.com`: the sign-in page and the tokens. */
  readonly accounts: URL;
  /** `https://businessapi.snapchat.com`: the Public Profile API. */
  readonly api: URL;
  /** A part's size: Snap's 32 MiB (`split -b 32m`), a few blocks in tests. */
  readonly partSize?: number;
}

export const snapchatHosts = {
  accounts: new URL("https://accounts.snapchat.com"),
  api: new URL("https://businessapi.snapchat.com"),
};

/** The page the member signs in and agrees on, on `accounts`. */
export const authorizePath = "/login/oauth2/authorize";

/** Where codes and refresh tokens are exchanged, on `accounts`. */
export const tokenPath = "/login/oauth2/access_token";

/** The envelope every Business API answer shares, read for its status and code. */
const Envelope = Schema.Struct({
  error_code: Schema.optionalKey(Schema.String),
  request_status: Schema.String,
});
export type Envelope = typeof Envelope.Type;

/** The answer's envelope when its body is Snap's; none for an empty body, a proxy's page, another shape. */
export const envelopeOf = (answer: PlatformAnswer): Option.Option<Envelope> =>
  bodyAs(Envelope)(answer);

/** Whether an envelope says the request succeeded. */
export const succeeded = (envelope: Envelope) =>
  envelope.request_status.toUpperCase() === "SUCCESS";

// A code such as `AUTHORIZATION_PERMISSION_DENIED`, kept only when it is a plain identifier.
const identifier = /^[A-Za-z][\w.:-]{0,63}$/u;

/** An envelope's `error_code`, when it names a plain identifier. */
export const plainCodeOf = (envelope: Envelope): Option.Option<string> =>
  Option.fromUndefinedOr(envelope.error_code).pipe(Option.filter((code) => identifier.test(code)));

const profileIdPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;

/** Whether a value is a Public Profile's id, a UUID in either case: it goes into every path. */
export const isProfileId = (value: string) => profileIdPattern.test(value);

/** Which call Snap refused: making the media object, a part or the finish of it, or the Spotlight. */
export type SnapchatCall = "createMedia" | "upload" | "spotlight";

/**
 * What Snap's refusal of a call means, from its status, its
 * `WWW-Authenticate` header and whether the body is Snap's envelope:
 *
 * - 5xx: Snap down; 429: a rate limit, as long as `Retry-After` says.
 * - 401 naming `invalid_token`, or a 401 that is not Snap's envelope (its
 *   gateway's bare `unauthorized`): the token.
 * - 401 or 403 in Snap's envelope: Snap refusing for a reason of its own (a
 *   permission, the allowlist), which no new token changes: the post's.
 * - 403 without the envelope (an app not allowlisted yet): unavailable,
 *   never the account's.
 * - a code starting `MEDIA_`, or any code on a part or the finish: the file.
 * - another code: the post (`snapchat:<code>`); else `http<status>`.
 */
export const refusalOf = (answer: PlatformAnswer, call: SnapchatCall, now: number) => {
  const { status } = answer;
  if (status >= 500) return Unavailable.make({ code: `http${status}` });
  if (status === 429)
    return RateLimited.make({ code: null, retryAfterMillis: retryAfterMillis(answer, now) });
  if (status === 401 && (answer.headers["www-authenticate"] ?? "").includes("invalid_token"))
    return TokenRefused.make();
  const envelope = envelopeOf(answer);
  if (Option.isNone(envelope)) {
    if (status === 401) return TokenRefused.make();
    return status === 403
      ? Unavailable.make({ code: "http403" })
      : ContentRefused.make({ code: `http${status}` });
  }
  const code = `snapchat:${Option.getOrElse(plainCodeOf(envelope.value), () => "refused")}`;
  if (status === 401 || status === 403) return ContentRefused.make({ code });
  return code.startsWith("snapchat:MEDIA_") || call === "upload"
    ? MediaRefused.make({ code })
    : ContentRefused.make({ code });
};
