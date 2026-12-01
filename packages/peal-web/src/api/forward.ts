import { Effect } from "effect";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { serverUrl } from "#api/server-url.ts";

export const apiPrefix = "/api/";

// OAuth discovery (RFC 8414, RFC 9728), which clients look for at the root
// of the origin: the server answers it for its authorization server, the
// HTTP API and the MCP endpoint.
const discoveryDocuments = [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/openid-configuration",
];

/**
 * The domain models' Apis, which the browser calls on the app's origin
 * under `/api/rpc/<name>` and the server serves at `/rpc/<name>`
 * (peal-server's `rpcPaths`): the one path the forward changes.
 */
export const browserRpcPrefix = "/api/rpc/";

/**
 * The staff's calls, each model's `StaffApi` over plain HTTP, which the
 * browser calls under `/api/staff/<model>/` and the server serves at
 * `/staff/<model>/` (peal-server's `StaffServerApi`).
 */
export const browserStaffPrefix = "/api/staff/";

/** The path the server answers a forwarded path at. */
export const serverPathOf = (pathname: string): string =>
  pathname.startsWith(browserRpcPrefix) ||
  pathname.startsWith(browserStaffPrefix)
    ? pathname.slice("/api".length)
    : pathname;

// What says where the API and the MCP endpoint are, each at the one path
// its specification gives: the API catalogue (RFC 9727) and llms.txt
// (llmstxt.org), which the server writes from its own address.
const serverDocuments: ReadonlySet<string> = new Set([
  "/.well-known/api-catalog",
  "/llms.txt",
]);

/** Whether the server, not a page, answers this path. */
export const servedByApi = (pathname: string): boolean =>
  pathname.startsWith(apiPrefix) ||
  serverDocuments.has(pathname) ||
  discoveryDocuments.some(
    (document) => pathname === document || pathname.startsWith(`${document}/`)
  );

// Marks a request this proxy forwarded. Were PEAL_API_URL to lead back to
// this app, under any name, the forwarded request would come through again
// carrying it, and is refused instead of going round.
export const forwardedHeader = "x-peal-forwarded";

// Rewrites /api/* and the discovery documents to the Peal server, so the
// browser stays same-origin and the API needs no CORS: the path unchanged
// but the domain models' Apis', `/api/rpc/<name>` to `/rpc/<name>`
// (`serverPathOf`). The server answers under /api itself: the HTTP API,
// Better Auth and Peal's own sign-in routes. A live read's WebSocket
// upgrade goes the same way. A server URL with this app's own origin is
// refused as well.
export const forwardToApi = Effect.fn("forwardToApi")(function* forward(
  request: NextRequest
) {
  if (request.headers.has(forwardedHeader)) {
    return new NextResponse(null, { status: 508 });
  }

  const base = (yield* serverUrl).replace(/\/+$/u, "");

  const target = new URL(
    `${base}${serverPathOf(request.nextUrl.pathname)}${request.nextUrl.search}`
  );

  if (target.origin === request.nextUrl.origin) {
    return new NextResponse(null, { status: 502 });
  }

  const headers = new Headers(request.headers);

  headers.set(forwardedHeader, "1");

  return NextResponse.rewrite(target, { request: { headers } });
});
