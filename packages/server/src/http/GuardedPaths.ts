import * as FindMyWay from "effect/http/FindMyWay";

/** The parts of the server whose requests are checked before they reach a route. */
export type GuardedPath = "mcp" | "rest" | "rpc";

/** The parts whose requests are also counted (`RequestLimits.ts`): `live` is a read that stays open. */
export type LimitedPath = GuardedPath | "auth" | "live" | "visitor";

// `HttpRouter` matches with this same matcher and these same defaults: it ignores letter case,
// repeated slashes and percent-encoding, and ends the path at `;`. Reading the path any other way
// would leave spellings that reach a route without its checks.
const limitedPaths = FindMyWay.make<LimitedPath>();
limitedPaths.all("/api/mcp", "mcp");
limitedPaths.all("/rpc", "rpc");
limitedPaths.all("/v1/*", "rest");
limitedPaths.all("/v1/:name/:key/watch", "live");
limitedPaths.all("/api/auth", "auth");
limitedPaths.all("/api/auth/*", "auth");
limitedPaths.all("/api/public/:kind/:token", "visitor");
limitedPaths.all("/api/public/:kind/:token/*", "visitor");

export interface LimitedRequest {
  readonly path: LimitedPath;
  /** The token of a review or connect link, when the request came through one. */
  readonly visitorToken: string | undefined;
}

/** Which limited part of the server the router sends this request to, if any. */
export const limitedRequestOf = (
  method: string,
  requestUrl: string,
): LimitedRequest | undefined => {
  const found = limitedPaths.find(method, requestUrl);

  return found === undefined
    ? undefined
    : { path: found.handler, visitorToken: found.params["token"] };
};

/** Which guarded part of the server the router sends this request to, if any. */
export const guardedPathOf = (method: string, requestUrl: string): GuardedPath | undefined => {
  const path = limitedRequestOf(method, requestUrl)?.path;
  if (path === "live") {
    return "rest";
  }

  return path === "auth" || path === "visitor" ? undefined : path;
};

/**
 * The path of a request as it was sent, without its query and with single slashes. `new URL` is
 * not used because it takes the start of `//v1/posts` for a host name.
 */
export const requestPathname = (requestUrl: string): string =>
  (requestUrl.split(/[?#;]/u, 1)[0] ?? "").replace(/\/{2,}/gu, "/");
