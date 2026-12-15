import * as S3Credentials from "@distilled.cloud/s3/Credentials";
import * as S3Presign from "@distilled.cloud/s3/Presign";
import * as S3Region from "@distilled.cloud/s3/Region";
import type { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";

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

const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
const MAX_PDF_BYTES = 100 * 1024 * 1024;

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
  readonly presignDownload: (
    objectKey: string,
    expiresInSeconds?: number,
  ) => Effect.Effect<string, MediaStorageError>;
  readonly presignUpload: (
    input: PresignUploadInput,
  ) => Effect.Effect<PresignedUploadResult, MediaStorageError>;
}

/**
 * Zero-recompression S3/R2 direct presigned upload service backed by `@distilled.cloud/s3/Presign`.
 */
export class MediaStorage extends Context.Service<MediaStorage, MediaStorageShape>()(
  "Peal/MediaStorage",
) {}

const sanitizeFilename = (filename: string): string => {
  const cleaned = filename.replaceAll(/[^a-zA-Z0-9._-]/g, "-").replaceAll(/-+/g, "-");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "asset.bin";
};

const validateMediaUpload = (input: PresignUploadInput): Effect.Effect<void, MediaStorageError> => {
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

    const buildS3Layer = (): Effect.Effect<
      Layer.Layer<S3Credentials.Credentials | S3Region.Region>,
      MediaStorageError
    > => {
      if (Option.isNone(config.s3AccessKeyId) || Option.isNone(config.s3SecretAccessKey)) {
        return Effect.fail(
          new MediaStorageError({
            reason:
              "S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for live media presigning",
          }),
        );
      }

      const accessKeyId = config.s3AccessKeyId.value;
      const secretAccessKey = config.s3SecretAccessKey.value;
      const region = config.s3Region;

      return Effect.succeed(
        Layer.mergeAll(
          Layer.succeed(
            S3Credentials.Credentials,
            Effect.succeed({
              accessKeyId,
              region,
              secretAccessKey,
              sessionToken: undefined,
            }),
          ),
          Layer.succeed(S3Region.Region, Effect.succeed(region)),
        ),
      );
    };

    const presignUpload: MediaStorageShape["presignUpload"] = Effect.fn(function* (input) {
      yield* validateMediaUpload(input);
      const s3Layer = yield* buildS3Layer();
      const expiresInSeconds = input.expiresInSeconds ?? 900;
      const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;
      const endpointBase = Option.getOrElse(
        config.s3Endpoint,
        () => `https://${config.s3Bucket}.s3.${config.s3Region}.amazonaws.com`,
      ).replace(/\/+$/, "");

      const targetUrl = `${endpointBase}/${config.s3Bucket}/${objectKey}`;
      const uploadUrl = yield* S3Presign.presignUrl({
        expiresIn: expiresInSeconds,
        headers: {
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

      const publicBase = Option.getOrElse(config.s3PublicBaseUrl, () => endpointBase).replace(
        /\/+$/,
        "",
      );

      return {
        bucket: config.s3Bucket,
        expiresInSeconds,
        headers: {
          "content-type": input.mimeType,
        },
        objectKey,
        publicUrl: `${publicBase}/${objectKey}`,
        uploadUrl,
        zeroRecompression: true,
      };
    });

    const presignDownload: MediaStorageShape["presignDownload"] = Effect.fn(function* (
      objectKey,
      expiresInSeconds = 900,
    ) {
      const s3Layer = yield* buildS3Layer();
      const endpointBase = Option.getOrElse(
        config.s3Endpoint,
        () => `https://${config.s3Bucket}.s3.${config.s3Region}.amazonaws.com`,
      ).replace(/\/+$/, "");

      const targetUrl = `${endpointBase}/${config.s3Bucket}/${objectKey}`;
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

    return {
      presignDownload,
      presignUpload,
    };
  }),
);

/**
 * Deterministic in-memory `MediaStorage` for local development & tests without S3 credentials.
 */
export const MediaStorageMemory: Layer.Layer<MediaStorage> = Layer.succeed(MediaStorage, {
  presignDownload: Effect.fn(function* (objectKey: string, expiresInSeconds = 900) {
    return `https://storage.peal.local/download/${objectKey}?expires=${String(expiresInSeconds)}`;
  }),
  presignUpload: Effect.fn(function* (input: PresignUploadInput) {
    yield* validateMediaUpload(input);
    const expiresInSeconds = input.expiresInSeconds ?? 900;
    const objectKey = `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${sanitizeFilename(input.filename)}`;

    return {
      bucket: "peal-local-media",
      expiresInSeconds,
      headers: { "content-type": input.mimeType },
      objectKey,
      publicUrl: `https://cdn.peal.local/${objectKey}`,
      uploadUrl: `https://storage.peal.local/upload/${objectKey}?expires=${String(expiresInSeconds)}`,
      zeroRecompression: true as const,
    };
  }),
});
