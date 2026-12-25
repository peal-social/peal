import type { SocialPlatform } from "@peal/shared/Platforms";
import { MAX_BINARY_UPLOAD_VIDEO_BYTES } from "@peal/shared/PostText";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Scope from "effect/Scope";
import {
  isResponseTooLarge,
  OutboundByteLimit,
  validateOutboundUrl,
} from "../../outbound/PublicHttp.ts";
import { describeHttpFailure, SocialAdapterError } from "./SocialAdapter.ts";

export const MAX_SOCIAL_MEDIA_BYTES = MAX_BINARY_UPLOAD_VIDEO_BYTES;

/**
 * How much memory the publisher has set aside for each file of a post, by the file's address. A file
 * that turns out larger is refused before it is read.
 */
export const ReservedMediaBytes = Context.Reference<ReadonlyMap<string, number>>(
  "Peal/ReservedMediaBytes",
  { defaultValue: () => new Map() },
);

interface InFlightMediaDownload {
  readonly deferred: Deferred.Deferred<Uint8Array, SocialAdapterError>;
  readonly fiber: Fiber.Fiber<void>;
  readonly url: string;
  waiters: number;
}

export interface SharedMediaCache {
  readonly clear: Effect.Effect<void>;
  readonly evict: (url: string) => Effect.Effect<void>;
  readonly getOrFetch: (input: {
    readonly download: Effect.Effect<Uint8Array, SocialAdapterError>;
    readonly key: string;
    readonly platform: SocialPlatform;
    readonly url: string;
  }) => Effect.Effect<Uint8Array, SocialAdapterError>;
}

/**
 * Single-flight downloaded bytes shared across targets of one post's publish turn.
 * Strictly scoped to one post inside one workspace and cleared when the file lease or turn ends.
 */
export const SharedMediaFiles = Context.Reference<SharedMediaCache | null>(
  "Peal/SharedMediaFiles",
  { defaultValue: () => null },
);

const withCallerPlatform = (
  platform: SocialPlatform,
  err: SocialAdapterError,
): SocialAdapterError =>
  err.platform === platform
    ? err
    : new SocialAdapterError({
        kind: err.kind,
        platform,
        reason: err.reason,
      });

/**
 * Creates a turn-scoped single-flight media download cache. Concurrent callers requesting the same
 * file share one download; failed attempts are not cached so retries re-download cleanly, and
 * closing the scope interrupts any in-flight downloads and drops all buffered bytes.
 */
export const makeSharedMediaCache: Effect.Effect<SharedMediaCache, never, Scope.Scope> = Effect.gen(
  function* () {
    const scope = yield* Scope.Scope;
    const completed = new Map<string, { readonly bytes: Uint8Array; readonly url: string }>();
    const inFlight = new Map<string, InFlightMediaDownload>();
    const urlGeneration = new Map<string, number>();
    let closed = false;
    const generationOf = (url: string): number => urlGeneration.get(url) ?? 0;

    const interruptEntries = (entries: readonly InFlightMediaDownload[]): Effect.Effect<void> =>
      entries.length === 0
        ? Effect.void
        : Effect.forEach(
            entries,
            (entry) =>
              Fiber.interrupt(entry.fiber).pipe(
                Effect.andThen(Deferred.done(entry.deferred, Exit.interrupt())),
              ),
            { concurrency: "unbounded", discard: true },
          );

    const evict = (url: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        urlGeneration.set(url, generationOf(url) + 1);
        for (const [key, entry] of completed) {
          if (entry.url === url) {
            completed.delete(key);
          }
        }
        const entries: InFlightMediaDownload[] = [];
        for (const [key, entry] of inFlight) {
          if (entry.url === url) {
            inFlight.delete(key);
            entries.push(entry);
          }
        }

        return interruptEntries(entries);
      });

    const clear: Effect.Effect<void> = Effect.suspend(() => {
      closed = true;
      completed.clear();
      const entries = [...inFlight.values()];
      inFlight.clear();

      return interruptEntries(entries);
    });

    yield* Effect.addFinalizer(() => clear);

    const getOrFetch: SharedMediaCache["getOrFetch"] = ({ download, key, platform, url }) =>
      Effect.suspend(() => {
        if (closed) {
          return download;
        }

        const cached = completed.get(key);
        if (cached !== undefined) {
          return Effect.succeed(cached.bytes);
        }

        return Effect.acquireUseRelease(
          Effect.gen(function* () {
            if (closed) {
              return { _tag: "bypass" as const };
            }

            const hit = completed.get(key);
            if (hit !== undefined) {
              return { _tag: "hit" as const, bytes: hit.bytes };
            }

            let entry = inFlight.get(key);
            if (entry === undefined) {
              const startedGen = generationOf(url);
              const deferred = yield* Deferred.make<Uint8Array, SocialAdapterError>();
              const fiber = yield* Effect.forkIn(
                download.pipe(
                  Effect.onExit((exit) =>
                    Effect.suspend(() => {
                      if (inFlight.get(key)?.deferred === deferred) {
                        inFlight.delete(key);
                      }
                      if (Exit.isSuccess(exit) && !closed && generationOf(url) === startedGen) {
                        completed.set(key, { bytes: exit.value, url });
                      }

                      return Deferred.done(deferred, exit);
                    }),
                  ),
                  Effect.ignore,
                ),
                scope,
              );
              const created: InFlightMediaDownload = { deferred, fiber, url, waiters: 0 };
              inFlight.set(key, created);
              entry = created;
            }

            entry.waiters += 1;

            return { _tag: "wait" as const, entry };
          }),
          (acquired) => {
            if (acquired._tag === "bypass") {
              return download;
            }
            if (acquired._tag === "hit") {
              return Effect.succeed(acquired.bytes);
            }

            return Deferred.await(acquired.entry.deferred).pipe(
              Effect.mapError((err) => withCallerPlatform(platform, err)),
            );
          },
          (acquired) =>
            acquired._tag !== "wait"
              ? Effect.void
              : Effect.suspend(() => {
                  acquired.entry.waiters -= 1;
                  if (acquired.entry.waiters === 0 && inFlight.get(key) === acquired.entry) {
                    inFlight.delete(key);

                    return Fiber.interrupt(acquired.entry.fiber);
                  }

                  return Effect.void;
                }),
        );
      });

    return { clear, evict, getOrFetch };
  },
);

const LARGER_THAN_RECORDED_REASON =
  "This file is larger than the size Peal has on record for it, so Peal didn't send it. Upload the file again.";

type LocalMediaResolver = (workspaceId: string, assetId: string) => Uint8Array | null;
let registeredLocalMediaResolver: LocalMediaResolver | null = null;

/**
 * Registers an in-process local media resolver for self-hosted/local dev fallback URLs
 * (`/api/media/local/:workspaceId/:assetId`) so social adapters never fail SSRF validation
 * on relative local paths.
 */
export const registerLocalMediaResolver = (
  resolver: LocalMediaResolver | null,
): LocalMediaResolver | null => {
  const previous = registeredLocalMediaResolver;
  registeredLocalMediaResolver = resolver;
  return previous;
};

/** Whether a file uploaded to this process is still in its memory. */
export const hasLocalMediaFile = (workspaceId: string, assetId: string): boolean =>
  (registeredLocalMediaResolver?.(workspaceId, assetId) ?? null) !== null;

const LOCAL_MEDIA_PATH_RE =
  /^\/api\/media\/local\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})(?:\?.*)?$/u;

const downloadRemoteMediaBytes = (input: {
  readonly allowedBytes: number;
  readonly httpClient: HttpClient.HttpClient;
  readonly maxBytes: number;
  readonly platform: SocialPlatform;
  readonly url: string;
}): Effect.Effect<Uint8Array, SocialAdapterError> =>
  Effect.gen(function* () {
    const { allowedBytes, httpClient, maxBytes, platform, url } = input;
    const largerThanRecorded = new SocialAdapterError({
      kind: "media_rejected",
      platform,
      reason: LARGER_THAN_RECORDED_REASON,
    });

    const safeUrl = yield* validateOutboundUrl(url).pipe(
      Effect.mapError(
        (err) =>
          new SocialAdapterError({
            kind: "media_rejected",
            platform,
            reason: `Blocked unsafe media URL: ${err.reason}`,
          }),
      ),
    );

    const response = yield* httpClient.execute(HttpClientRequest.get(safeUrl.toString())).pipe(
      Effect.provideService(OutboundByteLimit, maxBytes),
      Effect.mapError((err) =>
        maxBytes < allowedBytes && isResponseTooLarge(err)
          ? largerThanRecorded
          : new SocialAdapterError({
              kind: "pre_publish_error",
              platform,
              reason: `Failed to download media bytes: ${describeHttpFailure(err)}`,
            }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform,
        reason: `Media download returned HTTP ${String(response.status)}`,
      });
    }

    const declaredLength = response.headers["content-length"];
    if (declaredLength !== undefined) {
      const parsedLength = Number.parseInt(declaredLength, 10);
      if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform,
          reason: `Media Content-Length (${String(parsedLength)} bytes) exceeds ${String(maxBytes)} byte upload limit`,
        });
      }
    }

    const buffer = yield* response.arrayBuffer.pipe(
      Effect.mapError(
        (err) =>
          new SocialAdapterError({
            kind: "pre_publish_error",
            platform,
            reason: `Failed to buffer media response: ${describeHttpFailure(err)}`,
          }),
      ),
    );

    if (buffer.byteLength === 0) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform,
        reason: "Downloaded empty media payload",
      });
    }

    if (buffer.byteLength > maxBytes) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform,
        reason: `Media payload (${String(buffer.byteLength)} bytes) exceeds ${String(maxBytes)} byte upload limit`,
      });
    }

    return new Uint8Array(buffer);
  });

/**
 * Downloads untouched original media bytes (zero recompression) for binary upload
 * to platform APIs (LinkedIn, X, Bluesky, YouTube).
 */
export const fetchMediaBytes = (
  httpClient: HttpClient.HttpClient,
  platform: SocialPlatform,
  url: string,
  options?: {
    readonly expectedWorkspaceId?: string;
    readonly maxBytes?: number;
  },
): Effect.Effect<Uint8Array, SocialAdapterError> =>
  Effect.gen(function* () {
    const allowedBytes = options?.maxBytes ?? MAX_SOCIAL_MEDIA_BYTES;
    const reserved = yield* ReservedMediaBytes;
    const maxBytes = Math.min(allowedBytes, reserved.get(url) ?? allowedBytes);
    const largerThanRecorded = new SocialAdapterError({
      kind: "media_rejected",
      platform,
      reason: LARGER_THAN_RECORDED_REASON,
    });
    const expectedWorkspaceId = options?.expectedWorkspaceId;
    const localMatch = LOCAL_MEDIA_PATH_RE.exec(url.trim());
    if (localMatch !== null && localMatch[1] !== undefined && localMatch[2] !== undefined) {
      if (expectedWorkspaceId !== undefined && localMatch[1] !== expectedWorkspaceId) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform,
          reason: `Blocked cross-workspace local media reference (${localMatch[1]} != ${expectedWorkspaceId})`,
        });
      }

      const localBytes = registeredLocalMediaResolver?.(localMatch[1], localMatch[2]) ?? null;
      if (localBytes === null) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform,
          reason: `Local media asset ${localMatch[2]} not found`,
        });
      }

      if (localBytes.byteLength > maxBytes && maxBytes < allowedBytes) {
        return yield* largerThanRecorded;
      }

      if (localBytes.byteLength === 0 || localBytes.byteLength > maxBytes) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform,
          reason: `Local media asset size (${String(localBytes.byteLength)} bytes) is invalid or exceeds limit`,
        });
      }

      return localBytes;
    }

    const download = downloadRemoteMediaBytes({
      allowedBytes,
      httpClient,
      maxBytes,
      platform,
      url,
    });
    const shared = yield* SharedMediaFiles;
    if (shared === null) {
      return yield* download;
    }

    return yield* shared.getOrFetch({
      download,
      key: `${url}\0${String(maxBytes)}\0${maxBytes < allowedBytes ? "r" : "a"}\0${expectedWorkspaceId ?? ""}`,
      platform,
      url,
    });
  });

/**
 * Uploads raw binary bytes via HTTP PUT to a platform-presigned upload URL (e.g., LinkedIn).
 * Returns the `etag` response header when present (required for LinkedIn video part finalization).
 */
export const uploadBinaryPut = (
  httpClient: HttpClient.HttpClient,
  platform: SocialPlatform,
  uploadUrl: string,
  bytes: Uint8Array,
  contentType: string,
  extraHeaders?: Readonly<Record<string, string>>,
): Effect.Effect<{ readonly etag: string | undefined }, SocialAdapterError> =>
  Effect.gen(function* () {
    const safeUploadUrl = yield* validateOutboundUrl(uploadUrl).pipe(
      Effect.mapError(
        (err) =>
          new SocialAdapterError({
            kind: "media_rejected",
            platform,
            reason: `Blocked unsafe upload URL: ${err.reason}`,
          }),
      ),
    );

    let request = HttpClientRequest.put(safeUploadUrl.toString()).pipe(
      HttpClientRequest.setHeader("content-type", contentType),
      HttpClientRequest.bodyUint8Array(bytes, contentType),
    );

    if (extraHeaders !== undefined) {
      for (const [key, value] of Object.entries(extraHeaders)) {
        request = HttpClientRequest.setHeader(request, key, value);
      }
    }

    const response = yield* httpClient.execute(request).pipe(
      Effect.mapError(
        (err) =>
          new SocialAdapterError({
            kind: "pre_publish_error",
            platform,
            reason: `Binary upload PUT failed: ${describeHttpFailure(err)}`,
          }),
      ),
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform,
        reason: `Binary upload PUT returned HTTP ${String(response.status)}`,
      });
    }

    const rawEtag = response.headers["etag"];

    return {
      etag: rawEtag !== undefined ? rawEtag.replaceAll('"', "") : undefined,
    };
  });

/**
 * Encodes binary media bytes to standard base64 for JSON media upload endpoints (e.g., X v2 upload).
 */
export const bytesToBase64 = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
