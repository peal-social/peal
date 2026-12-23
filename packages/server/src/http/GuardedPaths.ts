import * as FindMyWay from "effect/http/FindMyWay";

/** The parts of the server whose requests are checked before they reach a route. */
export type GuardedPath = "mcp" | "rest" | "rpc";

// `HttpRouter` matches with this same matcher and these same defaults: it ignores letter case,
// repeated slashes and percent-encoding, and ends the path at `;`. Reading the path any other way
// would leave spellings that reach a route without its checks.
const guardedPaths = FindMyWay.make<GuardedPath>();
guardedPaths.all("/api/mcp", "mcp");
guardedPaths.all("/rpc", "rpc");
guardedPaths.all("/v1/*", "rest");

/** Which guarded part of the server the router sends this request to, if any. */
export const guardedPathOf = (method: string, requestUrl: string): GuardedPath | undefined =>
  guardedPaths.find(method, requestUrl)?.handler;

/**
 * The path of a request as it was sent, without its query and with single slashes. `new URL` is
 * not used because it takes the start of `//v1/posts` for a host name.
 */
export const requestPathname = (requestUrl: string): string =>
  (requestUrl.split(/[?#;]/u, 1)[0] ?? "").replace(/\/{2,}/gu, "/");
