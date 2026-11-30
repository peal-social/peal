import { Effect } from "effect";
import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";

import { forwardToApi, servedByApi } from "#api/forward.ts";
import { isRefusedPath } from "#api/path-spelling.ts";
import { localeCookieName, pageAddressHeader } from "#i18n/account-language.ts";
import { routing } from "#i18n/routing.ts";
import { relayed } from "#measurement/relay.ts";
import { isAppPath } from "#shell/workspace-path.ts";

const handleI18nRouting = createMiddleware(routing);

const namesDefaultLanguage = new RegExp(
  `^/${routing.defaultLocale}(?:/|$)`,
  "iu"
);

// A page, through next-intl, which negotiates its language: the address's,
// then the language cookie's, then the browser's. The page gets its own
// address (`pageAddressHeader`), from which the signed-in app's layout
// sends it to the account's language (#i18n/account-language.ts). Sent
// to English, the app's page names it (`/en/…`), and next-intl drops the
// prefix: the cookie is set to English here for every request, as
// next-intl sets it only for a document, never for the router's own
// requests, and the address without a language would otherwise open in
// the cookie's again.
const routePage = (request: NextRequest): NextResponse => {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);

  headers.set(pageAddressHeader, `${pathname}${search}`);

  const response = handleI18nRouting(new NextRequest(request, { headers }));

  if (
    isAppPath(pathname) &&
    namesDefaultLanguage.test(pathname) &&
    request.cookies.get(localeCookieName)?.value !== routing.defaultLocale
  ) {
    response.cookies.set(localeCookieName, routing.defaultLocale, {
      sameSite: "lax",
    });
  }

  return response;
};

// /api/*, the OAuth discovery documents, the API catalogue and llms.txt go
// to the Peal server (see
// src/api/forward.ts). The rewrite lives here rather than in next.config.ts
// because Next resolves config rewrites at build time; here PEAL_API_URL is
// read per request. Everything else is a page: negotiate its locale, with
// English unprefixed and French under /fr (`routePage`); on the signed-in
// app's pages, the account's language then wins (its layout).
//
// A page path with an encoded slash or backslash, or a semicolon (which
// cloudflared drops with what follows it in a segment), is refused (400):
// cloudflared decodes it and resolves its dot segments before it picks the
// rule that says whether Access guards it, while Next keeps `%2F` inside a
// segment, so `/en/admin/users/x%2F..%2F..%2Fy` would be `/y` to the one and
// the staff console to the other (#api/path-spelling.ts). The server
// refuses such a path under /api itself, in the API's envelope.
//
// /pulse/* is the web app's measurement, which its route handler relays to
// PostHog without the visitor's cookies or address (src/measurement/relay.ts,
// app/pulse): it passes through, as no language applies to it. PostHog's paths
// end with a slash, so Next no longer removes trailing slashes
// (`skipTrailingSlashRedirect`): every other path that ends with one is
// redirected here to the path without it, as Next did.
//
// A workspace's pages are named by its id (`/<id>/posts`) until the server
// answers which workspace a slug names (MIGRATION.md in this folder).
const proxy = (request: NextRequest): NextResponse | Promise<NextResponse> => {
  const { pathname } = request.nextUrl;

  if (relayed(pathname)) {
    return NextResponse.next();
  }

  // The same path without its trailing slashes, on the request's own
  // address: Next refuses a relative Location from a proxy.
  if (pathname.length > 1 && pathname.endsWith("/")) {
    const location = `${pathname.replace(/\/+$/u, "") || "/"}${request.nextUrl.search}`;

    return NextResponse.redirect(new URL(location, request.nextUrl), 308);
  }

  if (servedByApi(pathname)) {
    return Effect.runSync(forwardToApi(request));
  }

  if (isRefusedPath(pathname)) {
    return new NextResponse(null, { status: 400 });
  }

  return routePage(request);
};

export default proxy;

export const config = {
  // The relay, /api/*, the discovery documents, and pages: not Next's own files nor
  // anything else with a dot, such as favicon.ico, but any path with an
  // encoded slash or backslash, or a semicolon, which the proxy refuses.
  // The pages' exclusions are whole segments: a workspace's slug may
  // start with `api` (`/api-team/posts`), and never holds a dot
  // (#workspaces/workspace-slug.ts). Tested with Next's own compiler.
  matcher: [
    "/pulse/:path*",
    "/api/:path*",
    "/.well-known/api-catalog",
    "/llms.txt",
    "/.well-known/oauth-authorization-server/:path*",
    "/.well-known/oauth-protected-resource/:path*",
    "/.well-known/openid-configuration/:path*",
    "/((?!(?:api|_next)(?:/|$)|.*\\..*).*)",
    "/(.*(?:%2[fF]|%5[cC]|%3[bB]|;).*)",
  ],
};
