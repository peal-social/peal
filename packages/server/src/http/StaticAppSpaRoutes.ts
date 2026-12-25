import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { CachedAsset } from "./AnswerCompression.ts";
import { acceptedCoding, makeCachedAsset } from "./AnswerCompression.ts";

const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".webmanifest", "application/json; charset=utf-8"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
]);

const contentTypeForPath = (filePath: string): string => {
  const dot = filePath.lastIndexOf(".");
  if (dot < 0) {
    return "application/octet-stream";
  }

  return CONTENT_TYPES.get(filePath.slice(dot)) ?? "application/octet-stream";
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

const MAX_STATIC_ASSET_CACHE = 256;

const BROTLI_ONLY = ["br"] as const;

/**
 * Serves the built SPA (`PEAL_APP_DIST_DIR`) with:
 * - Uncached 404 responses for missing `/assets/*` files with extensions (never caching misses).
 * - Prebuilt `.br` sidecars seeded directly onto cached assets (zero in-process level-11 CPU).
 * - Lazily cached `zstd`/`br`/`gzip` variants and `ETag` / `If-None-Match` (`304 Not Modified`).
 */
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

    const readExistingFile = (filePath: string): Effect.Effect<Uint8Array | null> =>
      Effect.gen(function* () {
        const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) {
          return null;
        }

        return yield* fs.readFile(filePath).pipe(Effect.orElseSucceed(() => null));
      });

    const indexBytes =
      (yield* fs.readFile(indexPath).pipe(Effect.orElseSucceed(() => null))) ?? new Uint8Array(0);
    const indexBrBytes = yield* readExistingFile(`${indexPath}.br`);
    const indexAsset = makeCachedAsset(indexBytes, {
      contentType: "text/html; charset=utf-8",
      headers: {
        "cache-control": "no-cache",
        "referrer-policy": "strict-origin-when-cross-origin",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
      },
      ...(indexBrBytes !== null ? { precompressed: { br: indexBrBytes } } : {}),
    });

    const missingAssetResponse = HttpServerResponse.empty({ status: 404 }).pipe(
      HttpServerResponse.setHeader("cache-control", "no-store"),
      HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
      HttpServerResponse.setHeader("referrer-policy", "strict-origin-when-cross-origin"),
    );

    // Never store misses in staticAssetCache: 256+ probes for non-existent paths would fill the
    // cache and evict or block real assets from caching until restart.
    const staticAssetCache = new Map<string, CachedAsset>();

    const loadDiskAsset = (
      cleanRelative: string,
      candidate: string,
      isInsideDist: boolean,
    ): Effect.Effect<CachedAsset | null> =>
      Effect.gen(function* () {
        const cached = staticAssetCache.get(cleanRelative);
        if (cached !== undefined) {
          return cached;
        }

        if (!isInsideDist) {
          return null;
        }

        const bytes = yield* readExistingFile(candidate);
        if (bytes === null) {
          return null;
        }

        const cacheControl = cleanRelative.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=3600";
        const contentType = contentTypeForPath(candidate);
        const asset = makeCachedAsset(bytes, {
          contentType,
          headers: {
            "cache-control": cacheControl,
            "referrer-policy": "strict-origin-when-cross-origin",
            "x-content-type-options": "nosniff",
            ...(contentType.startsWith("text/html") ? { "x-frame-options": "DENY" } : {}),
          },
        });

        if (staticAssetCache.size < MAX_STATIC_ASSET_CACHE) {
          staticAssetCache.set(cleanRelative, asset);
        }

        return asset;
      });

    const maybeSeedBrotliSidecar = (
      asset: CachedAsset,
      cleanRelative: string,
      candidate: string,
      isInsideDist: boolean,
      request: HttpServerRequest.HttpServerRequest,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (
          !isInsideDist ||
          cleanRelative.endsWith(".br") ||
          asset.hasPrecompressed("br") ||
          acceptedCoding(request.headers["accept-encoding"], BROTLI_ONLY) !== "br"
        ) {
          return;
        }

        // Do not cache missing .br sidecars; seed only when the prebuilt sidecar exists on disk.
        const brBytes = yield* readExistingFile(`${candidate}.br`);
        if (brBytes !== null) {
          asset.seedPrecompressed("br", brBytes);
        }
      });

    const serveAsset = (
      pathname: string,
      request: HttpServerRequest.HttpServerRequest,
      notFoundWhenMissingExtension = false,
    ) =>
      Effect.gen(function* () {
        const cleanRelative = safeDecodePathname(pathname).replace(/^\/+/u, "");

        if (cleanRelative === "" || cleanRelative === "index.html") {
          return yield* indexAsset.respond(request);
        }

        const candidate = pathApi.resolve(distRoot, cleanRelative);
        const isInsideDist = candidate.startsWith(`${distRoot}${pathApi.sep}`);
        const asset = yield* loadDiskAsset(cleanRelative, candidate, isInsideDist);

        if (asset !== null) {
          yield* maybeSeedBrotliSidecar(asset, cleanRelative, candidate, isInsideDist, request);

          return yield* asset.respond(request);
        }

        if (notFoundWhenMissingExtension && hasFileExtension(cleanRelative, pathApi)) {
          return missingAssetResponse;
        }

        return yield* indexAsset.respond(request);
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
