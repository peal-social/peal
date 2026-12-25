import * as Zlib from "node:zlib";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FindMyWay from "effect/http/FindMyWay";
import * as HttpBody from "effect/http/HttpBody";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { LimitedPath } from "./GuardedPaths.ts";

/**
 * Dynamic responses only negotiate `zstd` and `gzip`. Never offer brotli on dynamic/streamed
 * responses (Bun's `CompressionStream("brotli")` defaults to quality 11 and causes a ~30x CPU
 * regression).
 */
export const DYNAMIC_CODINGS = ["zstd", "gzip"] as const;

/**
 * Static assets are compressed once per coding and cached in memory, so pre-compressing with
 * brotli has zero per-request CPU cost.
 */
export const STATIC_CODINGS = ["zstd", "br", "gzip"] as const;

/**
 * When a prebuilt Brotli sidecar exists on disk, prefer it on equal weights (zero in-process CPU
 * and smaller than dynamic zstd level 3), while still negotiating `zstd`/`gzip` when `br` is
 * absent or weighted lower.
 */
const PREBUILT_BR_CODINGS = ["br", "zstd", "gzip"] as const;

type Coding = (typeof STATIC_CODINGS)[number];

/** An answer smaller than this fits in a single TCP segment either way. */
const MIN_COMPRESS_BYTES = 1024;

/** Compressing runs on libuv worker threads beside the event loop, keeping cores free for Postgres. */
const compressing = Semaphore.makeUnsafe(2);

const COMPRESSIBLE_TYPE =
  /^(?:text\/(?!event-stream)|image\/svg\+xml|application\/(?:javascript|json|x-ndjson))/u;

const NO_TRANSFORM = /(?:^|,)\s*no-transform(?:\s*,|$)/iu;

// Connect sessions carry capability URLs; webhook endpoint URLs can carry embedded credentials.
const excludedRestPaths = FindMyWay.make<true>();
excludedRestPaths.all("/v1/connect-sessions", true);
excludedRestPaths.all("/v1/connect-sessions/*", true);
excludedRestPaths.all("/v1/WorkspaceWebhooks", true);
excludedRestPaths.all("/v1/WorkspaceWebhooks/*", true);

/** Larger than any request that only reads. */
const MAX_READ_REQUEST_BYTES = 64 * 1024;

const decodeRpcCall = Schema.decodeOption(
  Schema.fromJsonString(Schema.Struct({ tag: Schema.String })),
);
const decodeMcpCall = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.String,
      params: Schema.optional(Schema.Struct({ name: Schema.optional(Schema.String) })),
    }),
  ),
);

const isRpcRead = (line: string): boolean =>
  Option.exists(
    decodeRpcCall(line),
    ({ tag }) => tag.endsWith(".get") && tag !== "WorkspaceWebhooks.get",
  );

const isMcpRead = (message: string): boolean =>
  Option.exists(
    decodeMcpCall(message),
    ({ method, params }) =>
      method === "tools/list" ||
      (method === "tools/call" &&
        params?.name?.endsWith("_get") === true &&
        params.name !== "Peal_WorkspaceWebhooks_get"),
  );

/**
 * Whether the answer to a request may be compressed: only when all it asks for is a read. How far an
 * answer shrinks says something about what is in it (BREACH), so anything that can hold a secret
 * next to attacker-chosen text stays uncompressed. Mutations, auth, session, visitor capability
 * links, and live SSE streams are strictly excluded.
 */
export const mayCompress = (
  path: LimitedPath,
  request: HttpServerRequest.HttpServerRequest,
  body: Uint8Array,
): boolean => {
  if (path === "rest") {
    return (
      request.method === "GET" && excludedRestPaths.find(request.method, request.url) === undefined
    );
  }
  if (
    (path !== "mcp" && path !== "rpc") ||
    request.method !== "POST" ||
    body.byteLength > MAX_READ_REQUEST_BYTES
  ) {
    return false;
  }

  const text = new TextDecoder().decode(body);

  if (path === "mcp") {
    return isMcpRead(text);
  }

  const lines = text.split("\n").filter((line) => line.trim().length > 0);

  return lines.length > 0 && lines.every(isRpcRead);
};

const QUALITY_WEIGHT = /^(?:1(?:\.0{0,3})?|0(?:\.\d{0,3})?)$/u;

const parseCodingDirective = (directive: string): readonly [string, number] | null => {
  const [rawName, ...params] = directive.split(";");
  const name = rawName?.trim().toLowerCase() ?? "";
  if (name.length === 0) {
    return null;
  }

  let weight = 1;
  for (const param of params) {
    const eqIndex = param.indexOf("=");
    if (eqIndex === -1 || param.slice(0, eqIndex).trim().toLowerCase() !== "q") {
      continue;
    }

    const rawWeight = param.slice(eqIndex + 1).trim();
    if (!QUALITY_WEIGHT.test(rawWeight)) {
      return null;
    }
    weight = Number(rawWeight);
  }

  return [name, weight] as const;
};

/**
 * The best of `codings` that an `Accept-Encoding` header accepts, or `null` when it takes none.
 * Respects RFC 9110 quality weights (`q=0` excludes a coding even when `*` is present; higher `q`
 * wins; ties follow the preference order in `codings`).
 */
export const acceptedCoding = <C extends Coding>(
  header: string | undefined,
  codings: readonly C[],
): C | null => {
  if (header === undefined || header.trim().length === 0) {
    return null;
  }

  const weights = new Map<string, number>();
  for (const rawMember of header.split(",")) {
    const parsed = parseCodingDirective(rawMember);
    if (parsed !== null) {
      weights.set(parsed[0], parsed[1]);
    }
  }

  // Someone who takes anything reads gzip at least. The newer codings need to be asked for.
  const weightOf = (coding: Coding): number =>
    weights.get(coding) ?? (coding === "gzip" ? weights.get("*") : undefined) ?? 0;

  let best: C | null = null;
  let bestWeight = 0;
  for (const coding of codings) {
    const weight = weightOf(coding);
    if (weight > bestWeight) {
      best = coding;
      bestWeight = weight;
    }
  }

  return best;
};

/**
 * Compression levels: fast levels for per-request dynamic answers so compression stays well under
 * handler CPU time; stronger levels for static assets compressed once and cached in memory.
 */
const LEVELS = {
  each: { br: 4, gzip: 5, zstd: 3 },
  kept: { br: 9, gzip: 9, zstd: 3 },
} as const satisfies Record<string, Record<Coding, number>>;

/** `bytes` compressed on a libuv worker thread, or `null` when compression fails. */
const compressBytes = (
  bytes: Uint8Array,
  coding: Coding,
  level: number,
): Effect.Effect<Uint8Array | null> =>
  Effect.callback((resume) => {
    const done = (error: Error | null, result: Uint8Array) => {
      resume(Effect.succeed(error === null ? result : null));
    };
    if (coding === "br") {
      Zlib.brotliCompress(
        bytes,
        {
          params: {
            [Zlib.constants.BROTLI_PARAM_QUALITY]: level,
            [Zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength,
          },
        },
        done,
      );
    } else if (coding === "zstd") {
      Zlib.zstdCompress(
        bytes,
        { params: { [Zlib.constants.ZSTD_c_compressionLevel]: level } },
        done,
      );
    } else {
      Zlib.gzip(bytes, { level }, done);
    }
  });

const hasNoTransform = (cacheControl: string | undefined): boolean =>
  cacheControl !== undefined && NO_TRANSFORM.test(cacheControl);

/** Appends `Accept-Encoding` to `Vary` without duplicating it. */
const variesByCoding = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  const { vary } = response.headers;
  if (vary === undefined || vary.trim().length === 0) {
    return HttpServerResponse.setHeader(response, "vary", "Accept-Encoding");
  }

  const tokens = new Set(vary.split(",").map((token) => token.trim().toLowerCase()));
  if (tokens.has("accept-encoding") || tokens.has("*")) {
    return response;
  }

  return HttpServerResponse.setHeader(response, "vary", `${vary}, Accept-Encoding`);
};

const bodyContentType = (body: HttpBody.HttpBody): string | undefined =>
  body._tag === "Empty" || body._tag === "FormData" ? undefined : body.contentType;

const contentTypeOf = (response: HttpServerResponse.HttpServerResponse): string | undefined =>
  response.headers["content-type"] ?? bodyContentType(response.body);

const isCompressible = (
  response: HttpServerResponse.HttpServerResponse,
  byteLength: number,
): boolean =>
  // Not a partial response (206), nor a bodyless status (204, 304), nor error/redirect responses.
  response.status === 200 &&
  byteLength >= MIN_COMPRESS_BYTES &&
  response.headers["content-encoding"] === undefined &&
  !hasNoTransform(response.headers["cache-control"]) &&
  // A strong ETag names these exact uncompressed bytes.
  response.headers["etag"] === undefined &&
  COMPRESSIBLE_TYPE.test(contentTypeOf(response) ?? "");

/** The body of an answer that is complete, in the pieces it was made of. */
type Parts = readonly Uint8Array<ArrayBufferLike>[];

const answerIn = (
  response: HttpServerResponse.HttpServerResponse,
  coding: Coding,
  bytes: Uint8Array,
): HttpServerResponse.HttpServerResponse => {
  const contentType = contentTypeOf(response);

  return response.pipe(
    HttpServerResponse.setBody(HttpBody.uint8Array(bytes, contentType)),
    HttpServerResponse.setHeader("content-encoding", coding),
  );
};

/**
 * Compresses a complete dynamic answer for a reader who takes `acceptEncoding`. `parts` is its body
 * when collected from a stream. Responses excluded by status, size, content type (`text/event-stream`),
 * `Cache-Control: no-transform`, or existing `Content-Encoding`/`ETag` are returned untouched.
 */
export const compressAnswer = (
  response: HttpServerResponse.HttpServerResponse,
  acceptEncoding: string | undefined,
  parts: Parts = response.body._tag === "Uint8Array" ? [response.body.body] : [],
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  const byteLength = parts.reduce((size, part) => size + part.byteLength, 0);
  if (!isCompressible(response, byteLength)) {
    return Effect.succeed(response);
  }

  const coding = acceptedCoding(acceptEncoding, DYNAMIC_CODINGS);
  if (coding === null) {
    return Effect.succeed(variesByCoding(response));
  }

  // Compression runs on a worker thread; keep it uninterruptible so in-flight work finishes cleanly.
  return Effect.suspend(() => compressBytes(Bytes.concat(parts), coding, LEVELS.each[coding])).pipe(
    (effect) => compressing.withPermit(effect),
    Effect.map((compressed) =>
      variesByCoding(
        compressed === null || compressed.byteLength >= byteLength
          ? response
          : answerIn(response, coding, compressed),
      ),
    ),
    Effect.uninterruptible,
  );
};

// RFC 9110 §8.8.3: the weak indicator `W/` is strictly case-sensitive.
const stripWeakPrefix = (tag: string): string => (tag.startsWith("W/") ? tag.slice(2) : tag);

/** RFC 9110 §13.1.2 weak ETag comparison for `If-None-Match`. */
export const ifNoneMatchMatches = (
  ifNoneMatch: string | undefined,
  etag: string | undefined,
): boolean => {
  if (ifNoneMatch === undefined || etag === undefined) {
    return false;
  }

  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") {
    return true;
  }

  const normalizedTarget = stripWeakPrefix(etag.trim());

  return trimmed
    .split(",")
    .some((candidate) => stripWeakPrefix(candidate.trim()) === normalizedTarget);
};

const notModifiedFrom = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  let out = HttpServerResponse.empty({ status: 304 });
  for (const name of ["etag", "cache-control", "vary"] as const) {
    const value = response.headers[name];
    if (value !== undefined) {
      out = HttpServerResponse.setHeader(out, name, value);
    }
  }

  return out;
};

export interface CachedAsset {
  readonly hasPrecompressed: (coding: Coding) => boolean;
  readonly respond: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse>;
  readonly seedPrecompressed: (coding: Coding, bytes: Uint8Array) => void;
}

const sha256HexPrefix = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
    const view = new Uint8Array(digest);
    let hex = "";
    for (let index = 0; index < 12; index += 1) {
      hex += (view[index] ?? 0).toString(16).padStart(2, "0");
    }

    return hex;
  });

/**
 * Wraps immutable/static bytes with a SHA-256 `ETag`, `If-None-Match` -> `304 Not Modified`,
 * `Vary: Accept-Encoding`, and lazily cached compressed representations (`zstd`, `br`, `gzip`)
 * so each static asset is compressed at most once per encoding. Prebuilt sidecars (e.g. Vite
 * `.br` files) can be seeded directly so they are served with zero in-process compression.
 */
export const makeCachedAsset = (
  bytes: Uint8Array,
  options: {
    readonly contentType: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly precompressed?: Partial<Readonly<Record<Coding, Uint8Array>>>;
  },
): CachedAsset => {
  const cacheControl = options.headers?.["cache-control"];
  const isCompressibleType =
    COMPRESSIBLE_TYPE.test(options.contentType) && !hasNoTransform(cacheControl);
  const canCompressOnFly = isCompressibleType && bytes.byteLength >= MIN_COMPRESS_BYTES;

  const precompressed = new Map<Coding, Uint8Array>();
  if (options.precompressed !== undefined) {
    for (const coding of STATIC_CODINGS) {
      const sidecar = options.precompressed[coding];
      if (sidecar !== undefined) {
        precompressed.set(coding, sidecar);
      }
    }
  }

  let baseResponse = HttpServerResponse.uint8Array(bytes, {
    contentType: options.contentType,
  });

  if (options.headers !== undefined) {
    for (const [key, value] of Object.entries(options.headers)) {
      baseResponse = HttpServerResponse.setHeader(baseResponse, key, value);
    }
  }

  if (isCompressibleType || precompressed.size > 0) {
    baseResponse = variesByCoding(baseResponse);
  }

  let cachedHash: string | undefined;
  let cachedRaw: HttpServerResponse.HttpServerResponse | undefined;
  const encoded = new Map<Coding, HttpServerResponse.HttpServerResponse | null>();

  const getRawAndHash = (): Effect.Effect<{
    readonly hash: string;
    readonly raw: HttpServerResponse.HttpServerResponse;
  }> => {
    if (cachedHash !== undefined && cachedRaw !== undefined) {
      return Effect.succeed({ hash: cachedHash, raw: cachedRaw });
    }

    return sha256HexPrefix(bytes).pipe(
      Effect.map((hash) => {
        cachedHash = hash;
        cachedRaw = HttpServerResponse.setHeader(baseResponse, "etag", `"${hash}"`);

        return { hash, raw: cachedRaw };
      }),
    );
  };

  const buildVariant = (
    rawResponse: HttpServerResponse.HttpServerResponse,
    hash: string,
    coding: Coding,
    compressedBytes: Uint8Array,
  ): HttpServerResponse.HttpServerResponse =>
    variesByCoding(
      answerIn(rawResponse, coding, compressedBytes).pipe(
        HttpServerResponse.setHeader("etag", `"${hash}-${coding}"`),
      ),
    );

  const getEncodedResponse = (
    coding: Coding,
    hash: string,
    rawResponse: HttpServerResponse.HttpServerResponse,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
    const cached = encoded.get(coding);
    if (cached !== undefined) {
      return Effect.succeed(cached ?? rawResponse);
    }

    const sidecar = precompressed.get(coding);
    if (sidecar !== undefined) {
      const variant = buildVariant(rawResponse, hash, coding, sidecar);
      encoded.set(coding, variant);

      return Effect.succeed(variant);
    }

    return Effect.suspend(() => compressBytes(bytes, coding, LEVELS.kept[coding])).pipe(
      (effect) => compressing.withPermit(effect),
      Effect.map((compressed) => {
        if (compressed === null) {
          return rawResponse;
        }
        if (compressed.byteLength >= bytes.byteLength) {
          encoded.set(coding, null);

          return rawResponse;
        }

        const variant = buildVariant(rawResponse, hash, coding, compressed);
        encoded.set(coding, variant);

        return variant;
      }),
      Effect.uninterruptible,
    );
  };

  const availableCodings = (): readonly Coding[] => {
    if (canCompressOnFly) {
      return precompressed.has("br") ? PREBUILT_BR_CODINGS : STATIC_CODINGS;
    }

    return precompressed.size > 0 ? [...precompressed.keys()] : [];
  };

  return {
    hasPrecompressed: (coding) => precompressed.has(coding),
    respond: (request) =>
      Effect.gen(function* () {
        const { hash, raw } = yield* getRawAndHash();
        const codings = availableCodings();
        const coding =
          codings.length > 0 ? acceptedCoding(request.headers["accept-encoding"], codings) : null;
        const response = coding === null ? raw : yield* getEncodedResponse(coding, hash, raw);

        return ifNoneMatchMatches(request.headers["if-none-match"], response.headers["etag"])
          ? notModifiedFrom(response)
          : response;
      }),
    seedPrecompressed: (coding, sidecarBytes) => {
      precompressed.set(coding, sidecarBytes);
      encoded.delete(coding);
    },
  };
};
