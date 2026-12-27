import type { SocialPlatform } from "@peal/shared/Platforms";
import { MAX_BINARY_UPLOAD_VIDEO_BYTES } from "@peal/shared/PostText";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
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

    const safeUrl = yield* validateOutboundUrl(url).pipe(
      Effect.mapError(
        (error) =>
          new SocialAdapterError({
            kind: "media_rejected",
            platform,
            reason: `Blocked unsafe media URL: ${error.reason}`,
          }),
      ),
    );

    const response = yield* httpClient.execute(HttpClientRequest.get(safeUrl.toString())).pipe(
      Effect.provideService(OutboundByteLimit, maxBytes),
      Effect.mapError((error) =>
        maxBytes < allowedBytes && isResponseTooLarge(error)
          ? largerThanRecorded
          : new SocialAdapterError({
              kind: "pre_publish_error",
              platform,
              reason: `Failed to download media bytes: ${describeHttpFailure(error)}`,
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
        (error) =>
          new SocialAdapterError({
            kind: "pre_publish_error",
            platform,
            reason: `Failed to buffer media response: ${describeHttpFailure(error)}`,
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
        (error) =>
          new SocialAdapterError({
            kind: "media_rejected",
            platform,
            reason: `Blocked unsafe upload URL: ${error.reason}`,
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
        (error) =>
          new SocialAdapterError({
            kind: "pre_publish_error",
            platform,
            reason: `Binary upload PUT failed: ${describeHttpFailure(error)}`,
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
