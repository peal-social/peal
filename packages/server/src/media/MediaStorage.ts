import * as S3Credentials from "@distilled.cloud/s3/Credentials";
import * as S3Endpoint from "@distilled.cloud/s3/Endpoint";
import * as S3Presign from "@distilled.cloud/s3/Presign";
import * as S3Region from "@distilled.cloud/s3/Region";
import * as S3 from "@distilled.cloud/s3/s3";
import type { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { SAFE_ID_PATTERN } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";

export class MediaStorageError extends Schema.TaggedError<
  MediaStorageError,
  { readonly brand: unique symbol }
>()("MediaStorageError", {
  reason: Schema.String,
}) {}

export const ALLOWED_MEDIA_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
]);

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
export const MULTIPART_THRESHOLD_BYTES = 90 * 1024 * 1024;
export const MIN_MULTIPART_PART_BYTES = 5 * 1024 * 1024;
export const DEFAULT_MULTIPART_PART_BYTES = 64 * 1024 * 1024;

export interface MultipartUploadPart {
  readonly partNumber: number;
  readonly uploadUrl: string;
}

export interface PresignedMultipartUploadResult {
  readonly bucket: string;
  readonly expiresInSeconds: number;
  readonly objectKey: string;
  readonly partSizeBytes: number;
  readonly parts: readonly MultipartUploadPart[];
  readonly publicUrl: string;
  readonly uploadId: string;
  readonly zeroRecompression: true;
}

export interface CompletedMultipartPart {
  readonly etag: string;
  readonly partNumber: number;
}

export interface PresignUploadInput {
  readonly byteSize: number;
  readonly expiresInSeconds?: number;
  readonly filename: string;
  readonly mediaAssetId: MediaAssetId;
  readonly mimeType: string;
  readonly workspaceId: WorkspaceId;
}

export interface PresignedUploadResult {
  readonly bucket: string;
  readonly expiresInSeconds: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly objectKey: string;
  readonly publicUrl: string;
  readonly uploadUrl: string;
  /** Peal NEVER re-compresses uploads; originals go straight to S3/R2 and platform APIs. */
  readonly zeroRecompression: true;
}

export interface MediaStorageShape {
  readonly abortMultipartUpload: (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
    readonly uploadId: string;
  }) => Effect.Effect<void, MediaStorageError>;
  readonly completeMultipartUpload: (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
    readonly parts: readonly CompletedMultipartPart[];
    readonly uploadId: string;
  }) => Effect.Effect<void, MediaStorageError>;
  /** Deletes all objects under `workspaces/<workspaceId>/` during GDPR workspace erasure. */
  readonly deleteWorkspaceMedia: (
    workspaceId: WorkspaceId,
    httpClient?: HttpClient.HttpClient,
  ) => Effect.Effect<number, MediaStorageError>;
  readonly initiateMultipartUpload: (
    input: PresignUploadInput & {
      readonly httpClient?: HttpClient.HttpClient;
      readonly partSizeBytes?: number;
    },
  ) => Effect.Effect<PresignedMultipartUploadResult, MediaStorageError>;
  readonly presignDownload: (
    objectKey: string,
    expiresInSeconds?: number,
  ) => Effect.Effect<string, MediaStorageError>;
  readonly presignUpload: (
    input: PresignUploadInput,
  ) => Effect.Effect<PresignedUploadResult, MediaStorageError>;
  readonly presignUploadParts: (input: {
    readonly expiresInSeconds?: number;
    readonly objectKey: string;
    readonly partNumbers: readonly number[];
    readonly uploadId: string;
  }) => Effect.Effect<readonly MultipartUploadPart[], MediaStorageError>;
}

/**
 * Zero-recompression S3/R2 direct presigned upload service backed by `@distilled.cloud/s3/Presign`.
 */
export class MediaStorage extends Context.Service<MediaStorage, MediaStorageShape>()(
  "Peal/MediaStorage",
) {}

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
const MAX_OBJECT_KEY_UTF8_BYTES = 1024;
const MAX_URI_DECODE_PASSES = 4;
const MAX_DIAGNOSTIC_VALUE_LENGTH = 160;
const utf8Encoder = new TextEncoder();

const encodeDiagnosticJsonString = Schema.encodeOption(Schema.fromJsonString(Schema.String));

const formatDiagnosticValue = (value: string): string => {
  const truncated =
    value.length > MAX_DIAGNOSTIC_VALUE_LENGTH
      ? `${value.slice(0, MAX_DIAGNOSTIC_VALUE_LENGTH)}...`
      : value;

  return Option.getOrElse(encodeDiagnosticJsonString(truncated), () => '""').replaceAll(
    /[\u007f-\u009f\u2028\u2029]/gu,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
};

const encodeRfc3986Segment = (segment: string): string =>
  encodeURIComponent(segment).replaceAll(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const encodeObjectKeyPath = (objectKey: string): string =>
  objectKey.split("/").map(encodeRfc3986Segment).join("/");

/**
 * Resolves the canonical public or authenticated-view URL for a media object key registered via
 * domain commands (`ReserveMediaUpload` / `MarkMediaReady`) so `PostDispatchWorker` and media
 * listings see a deterministic URL matching S3/R2/local storage configuration.
 */
export const resolveMediaPublicUrl = (
  config: Pick<
    ServerConfigValues,
    | "apiUrl"
    | "s3AccessKeyId"
    | "s3Bucket"
    | "s3Endpoint"
    | "s3PublicBaseUrl"
    | "s3Region"
    | "s3SecretAccessKey"
  >,
  input: {
    readonly mediaAssetId: string;
    readonly storageKey: string;
    readonly workspaceId: string;
  },
): string => {
  const encodedKey = encodeObjectKeyPath(input.storageKey);
  if (Option.isSome(config.s3PublicBaseUrl) && config.s3PublicBaseUrl.value.trim().length > 0) {
    return `${stripTrailingSlashes(config.s3PublicBaseUrl.value)}/${encodedKey}`;
  }

  const hasS3Credentials =
    Option.isSome(config.s3AccessKeyId) && Option.isSome(config.s3SecretAccessKey);
  if (hasS3Credentials) {
    const apiBase = stripTrailingSlashes(config.apiUrl);
    return `${apiBase}/api/media/view/${encodeURIComponent(input.workspaceId)}/${encodeURIComponent(input.mediaAssetId)}`;
  }

  if (Option.isSome(config.s3Endpoint) && config.s3Endpoint.value.trim().length > 0) {
    const endpointBase = stripTrailingSlashes(config.s3Endpoint.value);
    return `${endpointBase}/${encodeRfc3986Segment(config.s3Bucket)}/${encodedKey}`;
  }

  return `https://cdn.peal.local/${encodedKey}`;
};

const isUnsafeObjectKeySegment = (segment: string): boolean => {
  const trimmed = segment.trim();

  return (
    segment.length === 0 ||
    trimmed.length === 0 ||
    trimmed === "." ||
    trimmed === ".." ||
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("?") ||
    segment.includes("#") ||
    CONTROL_CHAR_PATTERN.test(segment)
  );
};

/**
 * Validates that a media `objectKey` stays strictly inside `workspaces/<workspaceId>/...`
 * with normalized non-empty path segments (<= 1,024 UTF-8 bytes, well-formed Unicode) and
 * rejects backslashes, `?`, `#`, C0/C1 control chars, Unicode line separators, leading/trailing
 * whitespace, empty/`.`/`..` segments, and single- or multi-encoded traversal.
 */
export const isSafeMediaObjectKey = (objectKey: string, expectedWorkspaceId?: string): boolean => {
  if (
    objectKey.length === 0 ||
    objectKey.length > MAX_OBJECT_KEY_UTF8_BYTES ||
    !objectKey.isWellFormed() ||
    utf8Encoder.encode(objectKey).byteLength > MAX_OBJECT_KEY_UTF8_BYTES ||
    objectKey !== objectKey.trim() ||
    objectKey.includes("\\") ||
    objectKey.includes("?") ||
    objectKey.includes("#") ||
    CONTROL_CHAR_PATTERN.test(objectKey)
  ) {
    return false;
  }

  const segments = objectKey.split("/");
  if (segments.length < 3 || segments[0] !== "workspaces") {
    return false;
  }

  const workspaceSegment = segments[1];
  if (workspaceSegment === undefined || !SAFE_ID_PATTERN.test(workspaceSegment)) {
    return false;
  }

  if (expectedWorkspaceId !== undefined && workspaceSegment !== expectedWorkspaceId) {
    return false;
  }

  for (const segment of segments) {
    if (isUnsafeObjectKeySegment(segment)) {
      return false;
    }

    let current = segment;
    let passes = 0;
    while (current.includes("%")) {
      if (passes >= MAX_URI_DECODE_PASSES) {
        return false;
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(current);
      } catch {
        return false;
      }

      if (isUnsafeObjectKeySegment(decoded)) {
        return false;
      }

      if (decoded === current) {
        break;
      }

      current = decoded;
      passes += 1;
    }
  }

  return true;
};

export const validateMediaObjectKey = (
  objectKey: string,
  expectedWorkspaceId?: string,
): Effect.Effect<void, MediaStorageError> =>
  isSafeMediaObjectKey(objectKey, expectedWorkspaceId)
    ? Effect.void
    : Effect.fail(
        new MediaStorageError({
          reason: `Unsafe objectKey ${formatDiagnosticValue(objectKey)} rejected`,
        }),
      );

const validateSafeStorageId = (
  label: string,
  value: string,
): Effect.Effect<void, MediaStorageError> =>
  SAFE_ID_PATTERN.test(value)
    ? Effect.void
    : Effect.fail(
        new MediaStorageError({
          reason: `Invalid ${label} ${formatDiagnosticValue(value)}: path traversal or disallowed characters rejected`,
        }),
      );

export const sanitizeFilename = (filename: string): string => {
  const cleaned = filename
    .replaceAll(/[^a-zA-Z0-9._-]/g, "-")
    .replaceAll(/-+/g, "-")
    .replace(/^\.+/u, "")
    .replaceAll("..", ".");

  return cleaned.length > 0 && cleaned !== "." ? cleaned.slice(0, 120) : "asset.bin";
};

export const validateMediaUpload = (
  input: Pick<PresignUploadInput, "byteSize" | "mimeType">,
): Effect.Effect<void, MediaStorageError> => {
  if (!ALLOWED_MEDIA_MIME_TYPES.has(input.mimeType)) {
    return Effect.fail(
      new MediaStorageError({
        reason: `Unsupported media MIME type "${input.mimeType}"`,
      }),
    );
  }

  if (!Number.isInteger(input.byteSize) || input.byteSize <= 0) {
    return Effect.fail(
      new MediaStorageError({
        reason: "Media byteSize must be a positive integer",
      }),
    );
  }

  let maxAllowed = MAX_IMAGE_BYTES;
  if (input.mimeType.startsWith("video/")) {
    maxAllowed = MAX_VIDEO_BYTES;
  } else if (input.mimeType === "application/pdf") {
    maxAllowed = MAX_PDF_BYTES;
  }

  if (input.byteSize > maxAllowed) {
    return Effect.fail(
      new MediaStorageError({
        reason: `File size ${String(input.byteSize)} exceeds ${String(maxAllowed)} byte limit for ${input.mimeType}`,
      }),
    );
  }

  return Effect.void;
};

/**
 * Live `MediaStorage` signing direct PUT/GET URLs with SigV4 via `@distilled.cloud/s3/Presign`.
 */
export const MediaStorageLive: Layer.Layer<MediaStorage, never, ServerConfig> = Layer.effect(
  MediaStorage,
  Effect.gen(function* () {
    const config = yield* ServerConfig;

    const cachedS3Layer: Layer.Layer<S3Credentials.Credentials | S3Region.Region> | null =
      Option.isSome(config.s3AccessKeyId) && Option.isSome(config.s3SecretAccessKey)
        ? Layer.mergeAll(
            Layer.succeed(
              S3Credentials.Credentials,
              Effect.succeed({
                accessKeyId: config.s3AccessKeyId.value,
                region: config.s3Region,
                secretAccessKey: config.s3SecretAccessKey.value,
                sessionToken: undefined,
              }),
            ),
            Layer.succeed(S3Region.Region, Effect.succeed(config.s3Region)),
          )
        : null;

    const buildS3Layer = (): Effect.Effect<
      Layer.Layer<S3Credentials.Credentials | S3Region.Region>,
      MediaStorageError
    > =>
      cachedS3Layer !== null
        ? Effect.succeed(cachedS3Layer)
        : Effect.fail(
            new MediaStorageError({
              reason:
                "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for live media presigning",
            }),
          );

    const endpointBase = Option.getOrElse(
      config.s3Endpoint,
      () => `https://${config.s3Bucket}.s3.${config.s3Region}.amazonaws.com`,
    ).replace(/\/+$/, "");
    const objectUrlPrefix = Option.isSome(config.s3Endpoint)
      ? `${endpointBase}/${encodeRfc3986Segment(config.s3Bucket)}/`
      : `${endpointBase}/`;
    const publicBasePrefix = Option.isSome(config.s3PublicBaseUrl)
      ? `${config.s3PublicBaseUrl.value.replace(/\/+$/, "")}/`
      : null;

    const buildObjectUrl = (encodedObjectKey: string): string =>
      `${objectUrlPrefix}${encodedObjectKey}`;

    const presignUpload: MediaStorageShape["presignUpload"] = Effect.fn(function* (input) {
      yield* validateSafeStorageId("workspaceId", input.workspaceId);
      yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
      yield* validateMediaUpload(input);
      const s3Layer = yield* buildS3Layer();
      const expiresInSeconds = input.expiresInSeconds ?? 900;
      const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;
      const encodedObjectKey = encodeObjectKeyPath(objectKey);
      const targetUrl = buildObjectUrl(encodedObjectKey);
      const contentLength = String(input.byteSize);
      const uploadUrl = yield* S3Presign.presignUrl({
        expiresIn: expiresInSeconds,
        headers: {
          "content-length": contentLength,
          "content-type": input.mimeType,
        },
        method: "PUT",
        region: config.s3Region,
        service: "s3",
        url: targetUrl,
      }).pipe(
        Effect.provide(s3Layer),
        Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
      );

      const publicUrl =
        publicBasePrefix !== null ? `${publicBasePrefix}${encodedObjectKey}` : targetUrl;

      return {
        bucket: config.s3Bucket,
        expiresInSeconds,
        headers: {
          "content-length": contentLength,
          "content-type": input.mimeType,
        },
        objectKey,
        publicUrl,
        uploadUrl,
        zeroRecompression: true,
      };
    });

    const deleteWorkspaceMedia: MediaStorageShape["deleteWorkspaceMedia"] = Effect.fn(
      function* (workspaceId, httpClient) {
        yield* validateSafeStorageId("workspaceId", workspaceId);
        if (
          httpClient === undefined ||
          Option.isNone(config.s3AccessKeyId) ||
          Option.isNone(config.s3SecretAccessKey)
        ) {
          return 0;
        }

        const s3Layer = yield* buildS3Layer();
        const fullS3Layer = Layer.mergeAll(
          s3Layer,
          Layer.succeed(HttpClient.HttpClient, httpClient),
          Layer.succeed(
            S3Endpoint.Endpoint,
            Effect.succeed(Option.getOrUndefined(config.s3Endpoint)),
          ),
        );
        const prefix = `workspaces/${workspaceId}/`;
        let deletedCount = 0;
        let continuationToken: string | undefined;
        let truncated = false;

        for (let page = 0; page < 100; page += 1) {
          const listed = yield* S3.listObjectsV2({
            Bucket: config.s3Bucket,
            ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
            Prefix: prefix,
            region: config.s3Region,
          }).pipe(
            Effect.provide(fullS3Layer),
            Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
          );

          const keys = (listed.Contents ?? [])
            .map((item) => item.Key)
            .filter((key): key is string => typeof key === "string" && key.startsWith(prefix));

          if (keys.length > 0) {
            const deleteResult = yield* S3.deleteObjects({
              Bucket: config.s3Bucket,
              Delete: {
                Objects: keys.map((Key) => ({ Key })),
                Quiet: true,
              },
              region: config.s3Region,
            }).pipe(
              Effect.provide(fullS3Layer),
              Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
            );
            const deleteErrors = deleteResult.Errors ?? [];
            if (deleteErrors.length > 0) {
              return yield* new MediaStorageError({
                reason: `S3 deleteObjects failed for ${String(deleteErrors.length)} object(s) in workspace ${workspaceId}`,
              });
            }
            deletedCount += keys.length;
          }

          if (listed.IsTruncated !== true) {
            truncated = false;
            break;
          }

          if (listed.NextContinuationToken === undefined) {
            return yield* new MediaStorageError({
              reason: `S3 listObjectsV2 returned IsTruncated=true without NextContinuationToken for workspace ${workspaceId}`,
            });
          }

          truncated = true;
          continuationToken = listed.NextContinuationToken;
        }

        if (truncated) {
          return yield* new MediaStorageError({
            reason: `S3 media deletion for workspace ${workspaceId} remained truncated after 100 pages; retry required`,
          });
        }

        return deletedCount;
      },
    );

    const presignDownload: MediaStorageShape["presignDownload"] = Effect.fn(function* (
      objectKey,
      expiresInSeconds = 900,
    ) {
      yield* validateMediaObjectKey(objectKey);

      const s3Layer = yield* buildS3Layer();
      const targetUrl = buildObjectUrl(encodeObjectKeyPath(objectKey));
      const url = yield* S3Presign.presignUrl({
        expiresIn: expiresInSeconds,
        method: "GET",
        region: config.s3Region,
        service: "s3",
        url: targetUrl,
      }).pipe(
        Effect.provide(s3Layer),
        Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
      );

      return url;
    });

    const presignUploadParts: MediaStorageShape["presignUploadParts"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        const s3Layer = yield* buildS3Layer();
        const expiresInSeconds = input.expiresInSeconds ?? 900;
        const targetUrl = buildObjectUrl(encodeObjectKeyPath(input.objectKey));
        const encodedUploadId = encodeURIComponent(input.uploadId);
        const signed: MultipartUploadPart[] = [];

        for (const partNumber of input.partNumbers) {
          if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
            return yield* new MediaStorageError({
              reason: `Invalid S3 multipart partNumber ${String(partNumber)} (must be 1..10000)`,
            });
          }

          const uploadUrl = yield* S3Presign.presignUrl({
            expiresIn: expiresInSeconds,
            method: "PUT",
            region: config.s3Region,
            service: "s3",
            url: `${targetUrl}?partNumber=${String(partNumber)}&uploadId=${encodedUploadId}`,
          }).pipe(
            Effect.provide(s3Layer),
            Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
          );
          signed.push({ partNumber, uploadUrl });
        }

        return signed;
      },
    );

    const initiateMultipartUpload: MediaStorageShape["initiateMultipartUpload"] = Effect.fn(
      function* (input) {
        yield* validateSafeStorageId("workspaceId", input.workspaceId);
        yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
        yield* validateMediaUpload(input);
        const s3Layer = yield* buildS3Layer();
        const expiresInSeconds = input.expiresInSeconds ?? 900;
        const partSizeBytes = Math.max(
          MIN_MULTIPART_PART_BYTES,
          input.partSizeBytes ?? DEFAULT_MULTIPART_PART_BYTES,
        );
        const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;
        const encodedObjectKey = encodeObjectKeyPath(objectKey);
        const targetUrl = buildObjectUrl(encodedObjectKey);

        let uploadId = `mpu_${input.mediaAssetId}`;
        if (input.httpClient !== undefined) {
          const fullS3Layer = Layer.mergeAll(
            s3Layer,
            Layer.succeed(HttpClient.HttpClient, input.httpClient),
            Layer.succeed(
              S3Endpoint.Endpoint,
              Effect.succeed(Option.getOrUndefined(config.s3Endpoint)),
            ),
          );
          const created = yield* S3.createMultipartUpload({
            Bucket: config.s3Bucket,
            ContentType: input.mimeType,
            Key: objectKey,
            region: config.s3Region,
          }).pipe(
            Effect.provide(fullS3Layer),
            Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
          );
          if (created.UploadId === undefined || created.UploadId.length === 0) {
            return yield* new MediaStorageError({
              reason: "S3 createMultipartUpload returned an empty UploadId",
            });
          }

          uploadId = created.UploadId;
        }

        const partCount = Math.max(1, Math.ceil(input.byteSize / partSizeBytes));
        const partNumbers: number[] = [];
        for (let i = 1; i <= partCount; i += 1) {
          partNumbers.push(i);
        }

        const parts = yield* presignUploadParts({
          expiresInSeconds,
          objectKey,
          partNumbers,
          uploadId,
        });
        const publicUrl =
          publicBasePrefix !== null ? `${publicBasePrefix}${encodedObjectKey}` : targetUrl;

        return {
          bucket: config.s3Bucket,
          expiresInSeconds,
          objectKey,
          partSizeBytes,
          parts,
          publicUrl,
          uploadId,
          zeroRecompression: true,
        };
      },
    );

    const completeMultipartUpload: MediaStorageShape["completeMultipartUpload"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        if (input.parts.length === 0) {
          return yield* new MediaStorageError({
            reason:
              "At least one completed part with ETag is required to complete multipart upload",
          });
        }

        if (input.httpClient === undefined) {
          return;
        }

        const s3Layer = yield* buildS3Layer();
        const fullS3Layer = Layer.mergeAll(
          s3Layer,
          Layer.succeed(HttpClient.HttpClient, input.httpClient),
          Layer.succeed(
            S3Endpoint.Endpoint,
            Effect.succeed(Option.getOrUndefined(config.s3Endpoint)),
          ),
        );

        yield* S3.completeMultipartUpload({
          Bucket: config.s3Bucket,
          Key: input.objectKey,
          MultipartUpload: {
            Parts: input.parts
              .toSorted((a, b) => a.partNumber - b.partNumber)
              .map((part) => ({
                ETag: part.etag,
                PartNumber: part.partNumber,
              })),
          },
          UploadId: input.uploadId,
          region: config.s3Region,
        }).pipe(
          Effect.provide(fullS3Layer),
          Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
        );
      },
    );

    const abortMultipartUpload: MediaStorageShape["abortMultipartUpload"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        if (input.httpClient === undefined) {
          return;
        }

        const s3Layer = yield* buildS3Layer();
        const fullS3Layer = Layer.mergeAll(
          s3Layer,
          Layer.succeed(HttpClient.HttpClient, input.httpClient),
          Layer.succeed(
            S3Endpoint.Endpoint,
            Effect.succeed(Option.getOrUndefined(config.s3Endpoint)),
          ),
        );

        yield* S3.abortMultipartUpload({
          Bucket: config.s3Bucket,
          Key: input.objectKey,
          UploadId: input.uploadId,
          region: config.s3Region,
        }).pipe(
          Effect.provide(fullS3Layer),
          Effect.mapError((err) => new MediaStorageError({ reason: String(err) })),
        );
      },
    );

    return {
      abortMultipartUpload,
      completeMultipartUpload,
      deleteWorkspaceMedia,
      initiateMultipartUpload,
      presignDownload,
      presignUpload,
      presignUploadParts,
    };
  }),
);

/**
 * Deterministic in-memory `MediaStorage` for local development & tests without S3 credentials.
 */
export const MediaStorageMemory: Layer.Layer<MediaStorage> = Layer.succeed(MediaStorage, {
  abortMultipartUpload: Effect.fn(function* (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
    readonly uploadId: string;
  }) {
    yield* validateMediaObjectKey(input.objectKey);
  }),
  completeMultipartUpload: Effect.fn(function* (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
    readonly parts: readonly CompletedMultipartPart[];
    readonly uploadId: string;
  }) {
    yield* validateMediaObjectKey(input.objectKey);
    if (input.parts.length === 0) {
      return yield* new MediaStorageError({
        reason: "At least one completed part with ETag is required to complete multipart upload",
      });
    }
  }),
  deleteWorkspaceMedia: Effect.fn(function* (workspaceId: WorkspaceId) {
    yield* validateSafeStorageId("workspaceId", workspaceId);

    return 0;
  }),
  initiateMultipartUpload: Effect.fn(function* (
    input: PresignUploadInput & {
      readonly httpClient?: HttpClient.HttpClient;
      readonly partSizeBytes?: number;
    },
  ) {
    yield* validateSafeStorageId("workspaceId", input.workspaceId);
    yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
    yield* validateMediaUpload(input);
    const expiresInSeconds = input.expiresInSeconds ?? 900;
    const partSizeBytes = Math.max(
      MIN_MULTIPART_PART_BYTES,
      input.partSizeBytes ?? DEFAULT_MULTIPART_PART_BYTES,
    );
    const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;
    const uploadId = `mpu_${input.mediaAssetId}`;
    const partCount = Math.max(1, Math.ceil(input.byteSize / partSizeBytes));
    const parts: MultipartUploadPart[] = [];
    for (let i = 1; i <= partCount; i += 1) {
      parts.push({
        partNumber: i,
        uploadUrl: `https://storage.peal.local/upload/${objectKey}?partNumber=${String(i)}&uploadId=${uploadId}&expires=${String(expiresInSeconds)}`,
      });
    }

    return {
      bucket: "peal-local-media",
      expiresInSeconds,
      objectKey,
      partSizeBytes,
      parts,
      publicUrl: `https://cdn.peal.local/${objectKey}`,
      uploadId,
      zeroRecompression: true as const,
    };
  }),
  presignDownload: Effect.fn(function* (objectKey: string, expiresInSeconds = 900) {
    yield* validateMediaObjectKey(objectKey);

    return `https://storage.peal.local/download/${encodeObjectKeyPath(objectKey)}?expires=${String(expiresInSeconds)}`;
  }),
  presignUpload: Effect.fn(function* (input: PresignUploadInput) {
    yield* validateSafeStorageId("workspaceId", input.workspaceId);
    yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
    yield* validateMediaUpload(input);
    const expiresInSeconds = input.expiresInSeconds ?? 900;
    const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;

    return {
      bucket: "peal-local-media",
      expiresInSeconds,
      headers: {
        "content-length": String(input.byteSize),
        "content-type": input.mimeType,
      },
      objectKey,
      publicUrl: `https://cdn.peal.local/${objectKey}`,
      uploadUrl: `https://storage.peal.local/upload/${objectKey}?expires=${String(expiresInSeconds)}`,
      zeroRecompression: true as const,
    };
  }),
  presignUploadParts: Effect.fn(function* (input: {
    readonly expiresInSeconds?: number;
    readonly objectKey: string;
    readonly partNumbers: readonly number[];
    readonly uploadId: string;
  }) {
    yield* validateMediaObjectKey(input.objectKey);
    const expiresInSeconds = input.expiresInSeconds ?? 900;
    const encodedObjectKey = encodeObjectKeyPath(input.objectKey);
    const encodedUploadId = encodeURIComponent(input.uploadId);
    const signed: MultipartUploadPart[] = [];

    for (const partNumber of input.partNumbers) {
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
        return yield* new MediaStorageError({
          reason: `Invalid S3 multipart partNumber ${String(partNumber)} (must be 1..10000)`,
        });
      }

      signed.push({
        partNumber,
        uploadUrl: `https://storage.peal.local/upload/${encodedObjectKey}?partNumber=${String(partNumber)}&uploadId=${encodedUploadId}&expires=${String(expiresInSeconds)}`,
      });
    }

    return signed;
  }),
});
