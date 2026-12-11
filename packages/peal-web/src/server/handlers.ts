import { Effect, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { serverUrl } from "#api/server-url.ts";
import { relayToPostHog, relayed } from "#measurement/relay.ts";
import { relayedFileOf, relayedTypeOf } from "#studio/asset-relay.ts";

export const apiPrefix = "/api/";
export const browserRpcPrefix = "/api/rpc/";
export const browserStaffPrefix = "/api/staff/";
export const forwardedHeader = "x-peal-forwarded";

const discoveryDocuments = [
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/openid-configuration",
];

const serverDocuments: ReadonlySet<string> = new Set([
  "/.well-known/api-catalog",
  "/.well-known/openai-apps-challenge",
  "/llms.txt",
]);

export const serverPathOf = (pathname: string): string => {
  if (pathname.startsWith(browserRpcPrefix)) {
    return pathname.slice("/api".length).replace(/\/+$/u, "");
  }

  if (pathname.startsWith(browserStaffPrefix)) {
    return pathname.slice("/api".length);
  }

  return pathname;
};

export const servedByApi = (pathname: string): boolean =>
  pathname.startsWith(apiPrefix) ||
  serverDocuments.has(pathname) ||
  discoveryDocuments.some(
    (document) => pathname === document || pathname.startsWith(`${document}/`),
  );

// Studio asset relay.
const studioMaxBytes = 12 * 1024 * 1024;
const studioTimeoutMs = 15_000;

const tooLarge = { _tag: "TooLarge" } as const;

/**
 * The asset's bytes, read no further than `studioMaxBytes`, within
 * `studioTimeoutMs`, without cookies or redirects; null when it fails,
 * answers other than 2xx, or is larger.
 */
const fetchBounded = (url: string): Promise<Uint8Array<ArrayBuffer> | null> =>
  Effect.gen(function* fetchAsset() {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const response = yield* client.get(url);
    const declared = Number(response.headers["content-length"] ?? "0");

    if (declared > studioMaxBytes) {
      return null;
    }

    const chunks: Uint8Array[] = [];
    let size = 0;

    yield* response.stream.pipe(
      Stream.runForEach((chunk) => {
        size += chunk.byteLength;

        if (size > studioMaxBytes) {
          return Effect.fail(tooLarge);
        }

        chunks.push(chunk);

        return Effect.void;
      }),
    );

    const bytes = new Uint8Array(new ArrayBuffer(size));
    let at = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }

    return bytes;
  }).pipe(
    Effect.timeout(studioTimeoutMs),
    Effect.orElseSucceed(() => null),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { credentials: "omit", redirect: "error" }),
    // A third party's file: no trace headers leave with the request.
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.runPromise,
  );

export const handleStudioAssets = async (pathname: string): Promise<Response | null> => {
  if (!pathname.startsWith("/studio-assets/")) {
    return null;
  }

  const segments = pathname
    .slice("/studio-assets/".length)
    .split("/")
    .filter((s) => s.length > 0);

  const file = relayedFileOf(segments);

  if (file === null) {
    return new Response(null, { status: 404 });
  }

  const bytes = await fetchBounded(file.url);

  if (bytes === null) {
    return new Response(null, { status: 502 });
  }

  return new Response(bytes, {
    headers: {
      "Cache-Control": `public, max-age=${String(file.maxAge)}, immutable`,
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "Content-Type": relayedTypeOf(file.url),
      "X-Content-Type-Options": "nosniff",
    },
  });
};

// PostHog measurement relay.
export const handlePulse = async (request: Request, pathname: string): Promise<Response | null> => {
  if (!relayed(pathname)) {
    return null;
  }

  return await Effect.runPromise(relayToPostHog(request, fetch));
};

// Reverse proxy for /api/*, /.well-known/*, and /llms.txt -> PEAL_API_URL.
const proxyTimeoutMs = 120_000;

export const proxyToApi = async (request: Request): Promise<Response> => {
  if (request.headers.has(forwardedHeader)) {
    return new Response(null, { status: 508 });
  }

  const url = new URL(request.url);
  const base = Effect.runSync(serverUrl).replace(/\/+$/u, "");
  const target = new URL(`${base}${serverPathOf(url.pathname)}${url.search}`);

  if (target.origin === url.origin) {
    return new Response(null, { status: 502 });
  }

  const headers = new Headers(request.headers);

  headers.delete("host");
  headers.set(forwardedHeader, "1");

  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  try {
    const upstream = await fetch(target, {
      body: hasBody ? request.body : null,
      duplex: hasBody ? "half" : undefined,
      headers,
      method: request.method,
      redirect: "manual",
      signal: AbortSignal.timeout(proxyTimeoutMs),
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);

    responseHeaders.delete("transfer-encoding");
    responseHeaders.delete("content-encoding");

    return new Response(upstream.body, {
      headers: responseHeaders,
      status: upstream.status,
      statusText: upstream.statusText,
    });
  } catch {
    return new Response(null, { status: 502 });
  }
};
