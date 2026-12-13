import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpMethod from "effect/http/HttpMethod";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { normalizeCrispWebsiteId } from "#lib/support";

const contentTypes = new Map<string, string>([
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

export const securityHeaders = {
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
} as const;

const forwardRequestHeaders = [
  "accept",
  "accept-language",
  "authorization",
  "cf-connecting-ip",
  "content-type",
  "cookie",
  "origin",
  "peal-workspace",
  "referer",
  "traceparent",
  "x-forwarded-for",
  "x-real-ip",
  "x-requested-with",
] as const;

// RFC 9110 §7.6.1 hop-by-hop headers plus content-encoding (auto-decompressed
// by FetchHttpClient) and set-cookie (forwarded via HttpServerResponse cookies).
const strippedResponseHeaders = new Set([
  "connection",
  "content-encoding",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const sanitizeUpstreamHeaders = (
  upstreamHeaders: Headers.Headers,
  preserveContentLength: boolean,
): Headers.Headers => {
  const connectionTokens = new Set(
    (upstreamHeaders["connection"] ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter((token) => token !== ""),
  );

  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(upstreamHeaders)) {
    const lower = key.toLowerCase();
    if (
      strippedResponseHeaders.has(lower) ||
      connectionTokens.has(lower) ||
      (lower === "content-length" && !preserveContentLength)
    ) {
      continue;
    }
    out[lower] = value;
  }
  return Headers.fromInput(out);
};

/**
 * Validates and resolves an incoming `/api` request URL against `apiBase`,
 * rejecting path-traversal escapes (`..`), protocol-relative URLs, or origin
 * switches.
 */
export const resolveApiTarget = (apiBase: string, incomingUrl: string): string | null => {
  if (!incomingUrl.startsWith("/") || incomingUrl.startsWith("//")) {
    return null;
  }
  let baseUrl: URL;
  let targetUrl: URL;
  let decodedPath: string;
  try {
    baseUrl = new URL(apiBase);
    targetUrl = new URL(incomingUrl, baseUrl);
    decodedPath = decodeURIComponent(targetUrl.pathname);
  } catch {
    return null;
  }
  if (
    targetUrl.origin !== baseUrl.origin ||
    decodedPath.includes("\0") ||
    decodedPath.includes("\\")
  ) {
    return null;
  }
  const segments = decodedPath.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  if (decodedPath !== "/api" && !decodedPath.startsWith("/api/")) {
    return null;
  }
  return targetUrl.toString();
};

const isAssetLikePath = (pathname: string): boolean => {
  if (pathname.startsWith("/assets/")) {
    return true;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  if (!lastSegment.includes(".")) {
    return false;
  }
  return !lastSegment.toLowerCase().endsWith(".html");
};

const hasBody = (method: HttpMethod.HttpMethod): boolean =>
  method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

const hasNoResponseBody = (status: number): boolean =>
  status === 204 || status === 205 || status === 304 || (status >= 100 && status < 200);

const proxyApi = (apiBase: string) =>
  Effect.gen(function* () {
    const incoming = yield* HttpServerRequest;
    const client = yield* HttpClient.HttpClient;

    if (!HttpMethod.isHttpMethod(incoming.method)) {
      return HttpServerResponse.text("Method not allowed", { status: 405 });
    }

    const targetUrl = resolveApiTarget(apiBase, incoming.url);
    if (targetUrl === null) {
      return HttpServerResponse.text("Bad request", { status: 400 });
    }

    let outgoing = HttpClientRequest.make(incoming.method)(targetUrl);
    for (const name of forwardRequestHeaders) {
      const value = incoming.headers[name];
      if (value !== undefined && value !== "") {
        outgoing = HttpClientRequest.setHeader(outgoing, name, value);
      }
    }

    if (hasBody(incoming.method)) {
      const rawLength = incoming.headers["content-length"];
      const parsedLength =
        rawLength !== undefined && /^\d+$/u.test(rawLength) ? Number(rawLength) : undefined;
      outgoing = HttpClientRequest.bodyStream(outgoing, incoming.stream, {
        contentType: incoming.headers["content-type"],
        contentLength: parsedLength,
      });
    }

    const upstream = yield* client.execute(outgoing);
    const isHead = incoming.method === "HEAD";
    const headers = sanitizeUpstreamHeaders(upstream.headers, isHead);

    if (isHead || hasNoResponseBody(upstream.status)) {
      return HttpServerResponse.empty({
        status: upstream.status,
        headers,
        cookies: upstream.cookies,
      });
    }

    return HttpServerResponse.stream(upstream.stream, {
      status: upstream.status,
      headers,
      cookies: upstream.cookies,
    });
  }).pipe(
    Effect.orElseSucceed(() =>
      HttpServerResponse.text("Upstream API unavailable", { status: 502 }),
    ),
  );

const injectCrispMeta = (html: string, rawWebsiteId: string | null): string => {
  const safeId = normalizeCrispWebsiteId(rawWebsiteId);
  if (safeId === null) {
    return html;
  }
  const tag = `<meta name="peal-crisp-website-id" content="${safeId}" />`;
  return html.includes("</head>")
    ? html.replace("</head>", () => `  ${tag}\n  </head>`)
    : `${tag}\n${html}`;
};

const serveStaticOrSpa = (clientDir: string, crispWebsiteId: string | null) =>
  Effect.gen(function* () {
    const req = yield* HttpServerRequest;
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;

    const rawPath = req.url.split("?")[0] ?? "/";
    const decoded = yield* Effect.try({
      try: () => decodeURIComponent(rawPath),
      catch: () => "bad-encoding" as const,
    }).pipe(Effect.orElseSucceed(() => null));

    if (decoded === null || decoded.includes("\0")) {
      return HttpServerResponse.text("Bad request", { status: 400 });
    }

    const realRoot = yield* fs.realPath(clientDir).pipe(Effect.orElseSucceed(() => clientDir));
    const requested = decoded === "/" ? "/index.html" : decoded;
    const candidate = p.resolve(realRoot, `.${requested}`);

    const withinRoot = (target: string): boolean =>
      target === realRoot || target.startsWith(`${realRoot}${p.sep}`);

    if (!withinRoot(candidate)) {
      return HttpServerResponse.text("Not found", { status: 404 });
    }

    const resolvedFile = yield* Effect.gen(function* () {
      const info = yield* fs.stat(candidate);
      if (info.type !== "File") {
        return null;
      }
      const real = yield* fs.realPath(candidate);

      return withinRoot(real) ? real : null;
    }).pipe(Effect.orElseSucceed(() => null));

    if (resolvedFile === null && isAssetLikePath(decoded)) {
      return HttpServerResponse.text("Not found", { status: 404 });
    }

    const targetFile = resolvedFile ?? p.join(realRoot, "index.html");
    const ext = p.extname(targetFile).toLowerCase();
    const contentType = contentTypes.get(ext) ?? "application/octet-stream";
    const isHashedAsset = resolvedFile !== null && decoded.startsWith("/assets/");

    if (ext === ".html" && crispWebsiteId !== null) {
      return yield* fs.readFileString(targetFile).pipe(
        Effect.map((html) =>
          HttpServerResponse.text(injectCrispMeta(html, crispWebsiteId), {
            contentType: "text/html; charset=utf-8",
            headers: { "cache-control": "no-cache" },
          }),
        ),
        Effect.orElseSucceed(() => HttpServerResponse.text("Not found", { status: 404 })),
      );
    }

    return yield* HttpServerResponse.file(targetFile, {
      contentType,
      headers: {
        "cache-control": isHashedAsset ? "public, max-age=31536000, immutable" : "no-cache",
      },
    }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("Not found", { status: 404 })));
  });

const withSecurityHeaders = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R> =>
  Effect.map(app, (response) => HttpServerResponse.setHeaders(response, securityHeaders));

export const SecurityHeadersMiddleware = HttpRouter.middleware((app) => withSecurityHeaders(app), {
  global: true,
});

export const makeWebRoutes = (options: {
  readonly apiBase: string;
  readonly clientDir: string;
  readonly crispWebsiteId?: string | null | undefined;
}) => {
  const safeCrispId = normalizeCrispWebsiteId(options.crispWebsiteId);
  return Layer.mergeAll(
    SecurityHeadersMiddleware,
    HttpRouter.add("GET", "/healthz", HttpServerResponse.jsonUnsafe({ ok: true }, { status: 200 })),
    HttpRouter.add("*", "/api/*", proxyApi(options.apiBase)),
    HttpRouter.add("*", "/api", proxyApi(options.apiBase)),
    HttpRouter.add("GET", "/*", serveStaticOrSpa(options.clientDir, safeCrispId)),
  );
};
