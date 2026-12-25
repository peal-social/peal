import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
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
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("x-frame-options", "DENY"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    const missingAssetResponse = HttpServerResponse.empty({ status: 404 }).pipe(
      HttpServerResponse.setHeader("cache-control", "no-store"),
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    const staticAssetCache = new Map<string, HttpServerResponse.HttpServerResponse>();
    const MAX_STATIC_ASSET_CACHE = 256;

    const serveAsset = (pathname: string, notFoundWhenMissingExtension = false) =>
      Effect.gen(function* () {
        const cleanRelative = safeDecodePathname(pathname).replace(/^\/+/u, "");

        if (cleanRelative === "" || cleanRelative === "index.html") {
          return indexResponse;
        }

        const cached = staticAssetCache.get(cleanRelative);
        if (cached !== undefined) {
          return cached;
        }

        const candidate = pathApi.resolve(distRoot, cleanRelative);

        if (candidate.startsWith(`${distRoot}${pathApi.sep}`)) {
          const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));

          if (exists) {
            const bytes = yield* fs.readFile(candidate).pipe(Effect.orElseSucceed(() => null));

            if (bytes !== null) {
              const isImmutableAsset = cleanRelative.startsWith("assets/");
              const cacheControl = isImmutableAsset
                ? "public, max-age=31536000, immutable"
                : "public, max-age=3600";

              const contentType = contentTypeForPath(candidate);
              let response = HttpServerResponse.uint8Array(bytes, {
                contentType,
              }).pipe(
                HttpServerResponse.setHeader("cache-control", cacheControl),
                HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
                HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
              );

              if (contentType.startsWith("text/html")) {
                response = HttpServerResponse.setHeader(response, "x-frame-options", "DENY");
              }

              if (staticAssetCache.size < MAX_STATIC_ASSET_CACHE) {
                staticAssetCache.set(cleanRelative, response);
              }

              return response;
            }
          }
        }

        // Do not cache misses: 256+ requests for non-existent paths would fill staticAssetCache
        // and force real files to be read from disk on every request until restart.
        if (notFoundWhenMissingExtension && hasFileExtension(cleanRelative, pathApi)) {
          return missingAssetResponse;
        }

        return indexResponse;
      });

    yield* router.add("GET", "/", () => serveAsset("/index.html"));
    yield* router.add("GET", "/favicon.svg", () => serveAsset("/favicon.svg"));
    yield* router.add("GET", "/favicon.ico", () => serveAsset("/favicon.ico"));
    yield* router.add("GET", "/robots.txt", () => serveAsset("/robots.txt"));
    yield* router.add("GET", "/assets/*", (request) =>
      serveAsset(new URL(request.url, "http://peal.local").pathname, true),
    );
    yield* router.add("GET", "/login", () => serveAsset("/index.html"));
    yield* router.add("GET", "/signup", () => serveAsset("/index.html"));
    yield* router.add("GET", "/demo", () => serveAsset("/index.html"));
    yield* router.add("GET", "/demo/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/invite/:slug", () => serveAsset("/index.html"), {
      redactedParams: ["slug"],
    });
    yield* router.add("GET", "/oauth/consent", () => serveAsset("/index.html"));
    yield* router.add("GET", "/onboarding/welcome", () => serveAsset("/index.html"));
    yield* router.add("GET", "/account/settings", () => serveAsset("/index.html"));
    yield* router.add("GET", "/account/settings/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/review/:token", () => serveAsset("/index.html"), {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/connect/:token", () => serveAsset("/index.html"), {
      redactedParams: ["token"],
    });
    yield* router.add("GET", "/:workspace/publish", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/publish/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/media", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/analytics", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/ads", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/settings", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace/settings/*", () => serveAsset("/index.html"));
    yield* router.add("GET", "/:workspace", () => serveAsset("/index.html"));
  }),
);
