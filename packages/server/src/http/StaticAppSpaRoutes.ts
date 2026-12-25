import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ServerConfig } from "../config/ServerConfig.ts";

const contentTypeForPath = (filePath: string): string => {
  if (filePath.endsWith(".js") || filePath.endsWith(".mjs")) {
    return "application/javascript; charset=utf-8";
  }

  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }

  if (filePath.endsWith(".svg")) {
    return "image/svg+xml";
  }

  if (filePath.endsWith(".png")) {
    return "image/png";
  }

  if (filePath.endsWith(".webp")) {
    return "image/webp";
  }

  if (filePath.endsWith(".ico")) {
    return "image/x-icon";
  }

  if (filePath.endsWith(".woff2")) {
    return "font/woff2";
  }

  if (filePath.endsWith(".json") || filePath.endsWith(".webmanifest")) {
    return "application/json; charset=utf-8";
  }

  if (filePath.endsWith(".txt")) {
    return "text/plain; charset=utf-8";
  }

  if (filePath.endsWith(".html")) {
    return "text/html; charset=utf-8";
  }

  return "application/octet-stream";
};

const safeDecodePathname = (rawPathname: string): string => {
  try {
    return decodeURIComponent(rawPathname);
  } catch {
    return rawPathname;
  }
};

const hasFileExtension = (relativePath: string, pathApi: Path.Path): boolean => {
  const lastSegment = relativePath.slice(relativePath.lastIndexOf("/") + 1);

  return pathApi.extname(lastSegment).length > 1;
};

const parseQualityWeight = (rawValue: string): number | null => {
  if (!/^\d+(?:\.\d+)?$/u.test(rawValue)) {
    return null;
  }

  const quality = Number(rawValue);

  return quality <= 1 ? quality : null;
};

const directiveAcceptsBrotli = (directive: string): boolean => {
  const [rawCoding, ...params] = directive.split(";");
  if (rawCoding?.trim().toLowerCase() !== "br") {
    return false;
  }

  let quality = 1;

  for (const param of params) {
    const eqIndex = param.indexOf("=");
    if (eqIndex === -1 || param.slice(0, eqIndex).trim().toLowerCase() !== "q") {
      continue;
    }

    const parsed = parseQualityWeight(param.slice(eqIndex + 1).trim());
    if (parsed === null) {
      return false;
    }
    quality = parsed;
  }

  return quality > 0;
};

const acceptsBrotli = (acceptEncoding: string | undefined): boolean =>
  acceptEncoding !== undefined && acceptEncoding.split(",").some(directiveAcceptsBrotli);

const buildAssetResponse = (
  bytes: Uint8Array,
  contentType: string,
  cacheControl: string,
  encoding: "br" | "identity",
): HttpServerResponse.HttpServerResponse => {
  let response = HttpServerResponse.uint8Array(bytes, {
    contentType,
  }).pipe(
    HttpServerResponse.setHeader("cache-control", cacheControl),
    HttpServerResponse.setHeader("vary", "Accept-Encoding"),
    HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
    HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
  );

  if (encoding === "br") {
    response = HttpServerResponse.setHeader(response, "content-encoding", "br");
  }

  if (contentType.startsWith("text/html")) {
    response = HttpServerResponse.setHeader(response, "x-frame-options", "DENY");
  }

  return response;
};

export const StaticAppSpaRoutes = HttpRouter.use(
  Effect.fn(function* (router) {
    const config = yield* ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const pathApi = yield* Path.Path;

    if (Option.isNone(config.appDistDir)) {
      return;
    }

    const distRoot = pathApi.resolve(config.appDistDir.value);
    const indexPath = pathApi.join(distRoot, "index.html");
    const hasIndex = yield* fs.exists(indexPath).pipe(Effect.orElseSucceed(() => false));

    if (!hasIndex) {
      return;
    }

    const indexHtml = yield* fs.readFileString(indexPath).pipe(Effect.orElseSucceed(() => ""));
    const indexResponse = HttpServerResponse.html(indexHtml).pipe(
      HttpServerResponse.setHeader("cache-control", "no-cache"),
      HttpServerResponse.setHeader("vary", "Accept-Encoding"),
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("x-frame-options", "DENY"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    const indexBrPath = `${indexPath}.br`;
    const hasIndexBr = yield* fs.exists(indexBrPath).pipe(Effect.orElseSucceed(() => false));
    const indexBrBytes = hasIndexBr
      ? yield* fs.readFile(indexBrPath).pipe(Effect.orElseSucceed(() => null))
      : null;
    const indexBrResponse =
      indexBrBytes === null
        ? null
        : buildAssetResponse(indexBrBytes, "text/html; charset=utf-8", "no-cache", "br");

    const getIndexResponse = (useBrotli: boolean): HttpServerResponse.HttpServerResponse =>
      useBrotli && indexBrResponse !== null ? indexBrResponse : indexResponse;

    const missingAssetResponse = HttpServerResponse.empty({ status: 404 }).pipe(
      HttpServerResponse.setHeader("cache-control", "no-store"),
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    const staticAssetCache = new Map<string, HttpServerResponse.HttpServerResponse>();
    const MAX_STATIC_ASSET_CACHE = 256;

    const loadCachedAsset = (
      cacheKey: string,
      filePath: string,
      contentType: string,
      cacheControl: string,
      encoding: "br" | "identity",
      isInsideDist: boolean,
    ) =>
      Effect.gen(function* () {
        const cached = staticAssetCache.get(cacheKey);
        if (cached !== undefined) {
          return cached;
        }

        if (!isInsideDist) {
          return null;
        }

        const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) {
          return null;
        }

        const bytes = yield* fs.readFile(filePath).pipe(Effect.orElseSucceed(() => null));
        if (bytes === null) {
          return null;
        }

        const response = buildAssetResponse(bytes, contentType, cacheControl, encoding);
        if (staticAssetCache.size < MAX_STATIC_ASSET_CACHE) {
          staticAssetCache.set(cacheKey, response);
        }

        return response;
      });

    const serveAsset = (
      pathname: string,
      request: HttpServerRequest.HttpServerRequest,
      notFoundWhenMissingExtension = false,
    ) =>
      Effect.gen(function* () {
        const cleanRelative = safeDecodePathname(pathname).replace(/^\/+/u, "");
        const useBrotli = acceptsBrotli(request.headers["accept-encoding"]);

        if (cleanRelative === "" || cleanRelative === "index.html") {
          return getIndexResponse(useBrotli);
        }

        const candidate = pathApi.resolve(distRoot, cleanRelative);
        const isInsideDist = candidate.startsWith(`${distRoot}${pathApi.sep}`);
        const contentType = contentTypeForPath(candidate);
        const cacheControl = cleanRelative.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=3600";

        if (useBrotli && !cleanRelative.endsWith(".br")) {
          const brResponse = yield* loadCachedAsset(
            `br:${cleanRelative}`,
            `${candidate}.br`,
            contentType,
            cacheControl,
            "br",
            isInsideDist,
          );
          if (brResponse !== null) {
            return brResponse;
          }
        }

        const identityResponse = yield* loadCachedAsset(
          `identity:${cleanRelative}`,
          candidate,
          contentType,
          cacheControl,
          "identity",
          isInsideDist,
        );
        if (identityResponse !== null) {
          return identityResponse;
        }

        // Do not cache misses: 256+ requests for non-existent paths would fill staticAssetCache
        // and force real files to be read from disk on every request until restart.
        if (notFoundWhenMissingExtension && hasFileExtension(cleanRelative, pathApi)) {
          return missingAssetResponse;
        }

        return getIndexResponse(useBrotli);
      });

    const serveIndex = (request: HttpServerRequest.HttpServerRequest) =>
      serveAsset("/index.html", request);

    yield* router.add("GET", "/", serveIndex);
    yield* router.add("GET", "/favicon.svg", (request) => serveAsset("/favicon.svg", request));
    yield* router.add("GET", "/favicon.ico", (request) => serveAsset("/favicon.ico", request));
    yield* router.add("GET", "/robots.txt", (request) => serveAsset("/robots.txt", request));
    yield* router.add("GET", "/assets/*", (request) =>
      serveAsset(new URL(request.url, "http://peal.local").pathname, request, true),
    );
    yield* router.add("GET", "/login", serveIndex);
    yield* router.add("GET", "/signup", serveIndex);
    yield* router.add("GET", "/demo", serveIndex);
    yield* router.add("GET", "/demo/*", serveIndex);
    yield* router.add("GET", "/invite/:slug", serveIndex, {
      redactedParams: ["slug"],
    });
    yield* router.add("GET", "/oauth/consent", serveIndex);
    yield* router.add("GET", "/onboarding/welcome", serveIndex);
    yield* router.add("GET", "/account/settings", serveIndex);
    yield* router.add("GET", "/account/settings/*", serveIndex);
    yield* router.add("GET", "/review/:token", serveIndex, {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/connect/:token", serveIndex, {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/:workspace/publish", serveIndex);
    yield* router.add("GET", "/:workspace/publish/*", serveIndex);
    yield* router.add("GET", "/:workspace/media", serveIndex);
    yield* router.add("GET", "/:workspace/analytics", serveIndex);
    yield* router.add("GET", "/:workspace/ads", serveIndex);
    yield* router.add("GET", "/:workspace/settings", serveIndex);
    yield* router.add("GET", "/:workspace/settings/*", serveIndex);
    yield* router.add("GET", "/:workspace", serveIndex);
  }),
);
