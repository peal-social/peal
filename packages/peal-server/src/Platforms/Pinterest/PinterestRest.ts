import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { CallRefusal } from "../Adapter.ts";
import { bodyAs, json } from "../Exchange.ts";
import type { PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { MediaRefused } from "../Refusal/MediaRefused.ts";
import { RateLimited } from "../Refusal/RateLimited.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import type { PinterestSettings } from "./PinterestSettings.ts";

// Pinterest's REST API v5, as the Pinterest adapters call it, by hand over
// `PlatformHttp` (no SDK in `@distilled.cloud`), from Pinterest's API
// description (github.com/pinterest/api-description). Every refusal is a
// JSON object with a numeric `code` and a `message`, which may quote what
// was sent: only the code is kept.

const PinterestError = Schema.Struct({ code: Schema.Number });

/** Pinterest's code for a refusal, none when the body is not Pinterest's own (a proxy's page). */
export const pinterestCodeOf = (answer: PlatformAnswer): number | null =>
  Option.getOrNull(Option.map(bodyAs(PinterestError)(answer), ({ code }) => code));

/** How long a 429 asked to wait: `x-ratelimit-reset` (seconds to wait), else `Retry-After`. */
const waitOf = (answer: PlatformAnswer): number | null => {
  const reset = Number(answer.headers["x-ratelimit-reset"] ?? answer.headers["retry-after"]);
  return Number.isFinite(reset) && reset >= 0 ? Math.round(reset * 1000) : null;
};

/**
 * What Pinterest's refusal means: a 5xx Pinterest down; a 429 a rate limit
 * (per user and per minute with Standard access, per app and per day with
 * Trial access); a 401 in Pinterest's own JSON the token, expired or
 * invalid; a 401 or 403 that is not Pinterest's a server on the way
 * (unavailable); anything else Pinterest refused what was sent (a board
 * that is not the account's, a field it does not take), kept as
 * `pinterest<code>`.
 */
export const refusalOf = (answer: PlatformAnswer, about: "media" | "pin"): CallRefusal => {
  const { status } = answer;
  if (status >= 500) return new Unavailable({ code: `http${status}` });
  if (status === 429) return new RateLimited({ code: null, retryAfterMillis: waitOf(answer) });
  const code = pinterestCodeOf(answer);
  if (code === null) return status === 401 || status === 403 ? new Unavailable({ code: `http${status}` }) : new ContentRefused({ code: `http${status}` });
  if (status === 401) return new TokenRefused();
  return about === "media" ? new MediaRefused({ code: `pinterest${code}` }) : new ContentRefused({ code: `pinterest${code}` });
};

/** The calls the adapters make with the account's token. */
export const pinterestRest = (http: PlatformHttp["Service"], settings: PinterestSettings) => {
  const auth = (accessToken: string) => ({ accept: "application/json", authorization: `Bearer ${accessToken}` });
  return {
    get: (accessToken: string, path: string, query: Readonly<Record<string, string>> = {}) => {
      const url = new URL(path, settings.api);
      url.search = new URLSearchParams(query).toString();
      return http.send({ url, method: "GET", headers: auth(accessToken), body: null, maxBytes: 2 * 1024 * 1024 });
    },
    post: (accessToken: string, path: string, body: unknown) => {
      const sent = json(body);
      return http.send({ url: new URL(path, settings.api), method: "POST", headers: { ...auth(accessToken), ...sent.headers }, body: sent.body });
    },
    delete: (accessToken: string, path: string) => http.send({ url: new URL(path, settings.api), method: "DELETE", headers: auth(accessToken), body: null }),
  };
};
