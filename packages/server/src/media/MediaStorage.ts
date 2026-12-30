import * as S3Category from "@distilled.cloud/s3/Category";
import * as S3Credentials from "@distilled.cloud/s3/Credentials";
import * as S3Endpoint from "@distilled.cloud/s3/Endpoint";
import * as S3Presign from "@distilled.cloud/s3/Presign";
import * as S3Region from "@distilled.cloud/s3/Region";
import * as S3 from "@distilled.cloud/s3/s3";
import type { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { SAFE_ID_PATTERN } from "@peal/shared/Ids";
import type { mediaUploadHeaders } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { isProductionServer, ServerConfig } from "../config/ServerConfig.ts";
import type { MediaAssetRecord } from "../db/OperationalStoreTypes.ts";
import type { PublicHttpShape } from "../outbound/PublicHttp.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";

export class MediaStorageError extends Schema.TaggedError<
  MediaStorageError,
  { readonly brand: unique symbol }
>()("MediaStorageError", {
  reason: Schema.String,
}) {}

/** Storage didn't answer, so nothing is known about the file. Trying again can work. */
export class MediaStorageUnavailableError extends Schema.TaggedError<
  MediaStorageUnavailableError,
  { readonly brand: unique symbol }
>()("MediaStorageUnavailableError", {
  reason: Schema.String,
}) {}

const STORAGE_TIMEOUT_MS = 120_000;

const MAX_LISTED_PAGES = 100;

/** Turns a refusal or an outage of the storage itself into the failure that can be tried again. */
const orStorageUnavailable = Effect.mapError(
  (error: Error) =>
    new MediaStorageUnavailableError({
      reason: Schema.is(MediaStorageError)(error) ? error.reason : String(error),
    }),
);

/** Reading a stored object's size or storing one outlasts the limits kept for third-party calls. */
export const makeStorageHttpClient = (publicHttp: PublicHttpShape): HttpClient.HttpClient =>
  publicHttp.clientWithPolicy({
    maxBytes: Number.MAX_SAFE_INTEGER,
    timeoutMs: STORAGE_TIMEOUT_MS,
  });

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

export interface MultipartPlan {
  readonly byteSize: number;
  readonly partSizeBytes: number;
}

export interface CompleteMultipartUploadInput extends MultipartPlan {
  readonly objectKey: string;
  readonly parts: readonly CompletedMultipartPart[];
  readonly uploadId: string;
}

export interface PresignUploadPartsInput extends MultipartPlan {
  readonly expiresInSeconds?: number;
  readonly objectKey: string;
  readonly partNumbers: readonly number[];
  readonly uploadId: string;
}

export interface StoreObjectInput {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly filename: string;
  readonly mediaAssetId: MediaAssetId;
  readonly mimeType: string;
  readonly workspaceId: WorkspaceId;
}

export interface StoredObject {
  readonly objectKey: string;
  readonly publicUrl: string;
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
  /** Drops the uploaded parts. Also succeeds when an earlier call dropped them already. */
  readonly abortMultipartUpload: (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
    readonly uploadId: string;
  }) => Effect.Effect<void, MediaStorageError | MediaStorageUnavailableError>;
  /**
   * Joins the uploaded parts and reads the stored object's size. Answers `rejected`, with the object
   * deleted, when that size isn't the declared `byteSize`. When storage doesn't answer, the object is
   * kept and calling this again finishes the check, also if the parts were joined the first time.
   */
  readonly completeMultipartUpload: (
    input: CompleteMultipartUploadInput & { readonly httpClient?: HttpClient.HttpClient },
  ) => Effect.Effect<"rejected" | "stored", MediaStorageError | MediaStorageUnavailableError>;
  /** Deletes everything stored for one media file, and returns how many objects that was. */
  readonly deleteMediaFiles: (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly mediaAssetId: string;
    readonly workspaceId: string;
  }) => Effect.Effect<number, MediaStorageError>;
  /** Deletes all objects under `workspaces/<workspaceId>/` during GDPR workspace erasure. */
  readonly deleteWorkspaceMedia: (
    workspaceId: WorkspaceId,
    httpClient?: HttpClient.HttpClient,
  ) => Effect.Effect<number, MediaStorageError>;
  readonly hasObject: (input: {
    readonly httpClient?: HttpClient.HttpClient;
    readonly objectKey: string;
  }) => Effect.Effect<boolean, MediaStorageError | MediaStorageUnavailableError>;
  readonly initiateMultipartUpload: (
    input: PresignUploadInput & {
      readonly httpClient?: HttpClient.HttpClient;
      readonly partSizeBytes?: number;
    },
  ) => Effect.Effect<
    PresignedMultipartUploadResult,
    MediaStorageError | MediaStorageUnavailableError
  >;
  readonly presignDownload: (
    objectKey: string,
    expiresInSeconds?: number,
  ) => Effect.Effect<string, MediaStorageError>;
  readonly presignUpload: (
    input: PresignUploadInput,
  ) => Effect.Effect<PresignedUploadResult, MediaStorageError | MediaStorageUnavailableError>;
  /** Signs each requested part once, bound to its exact length. */
  readonly presignUploadParts: (
    input: PresignUploadPartsInput,
  ) => Effect.Effect<
    readonly MultipartUploadPart[],
    MediaStorageError | MediaStorageUnavailableError
  >;
  /** Stores bytes the server already holds as a new object, under the same key as an upload. */
  readonly storeObject: (
    input: StoreObjectInput & { readonly httpClient?: HttpClient.HttpClient },
  ) => Effect.Effect<StoredObject, MediaStorageError>;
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

/** Whether files go straight to S3 storage, and none through this process's memory. */
export const hasS3Credentials = (
  config: Pick<ServerConfigValues, "s3AccessKeyId" | "s3SecretAccessKey">,
): boolean => Option.isSome(config.s3AccessKeyId) && Option.isSome(config.s3SecretAccessKey);

export const MEDIA_STORAGE_REQUIRED =
  "File storage isn't set up on this Peal server, so it can't take uploads. Whoever runs it can set S3_BUCKET, S3_ENDPOINT, S3_PUBLIC_BASE_URL, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, then restart Peal.";

/**
 * Whether an uploaded file would only live in this process's memory, on a server where people
 * expect it to outlast a restart.
 */
export const losesLocalMedia = (
  config: Pick<ServerConfigValues, "nodeEnv" | "s3AccessKeyId" | "s3SecretAccessKey">,
): boolean => isProductionServer(config) && !hasS3Credentials(config);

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

  if (hasS3Credentials(config)) {
    const apiBase = stripTrailingSlashes(config.apiUrl);
    return `${apiBase}/api/media/view/${encodeURIComponent(input.workspaceId)}/${encodeURIComponent(input.mediaAssetId)}`;
  }

  if (Option.isSome(config.s3Endpoint) && config.s3Endpoint.value.trim().length > 0) {
    const endpointBase = stripTrailingSlashes(config.s3Endpoint.value);
    return `${endpointBase}/${encodeRfc3986Segment(config.s3Bucket)}/${encodedKey}`;
  }

  return `https://cdn.peal.local/${encodedKey}`;
};

const LOCAL_MEDIA_PATH_PREFIX = "/api/media/local/";

const isOwnLocalMediaUrl = (
  config: Pick<ServerConfigValues, "apiUrl">,
  asset: Pick<MediaAssetRecord, "mediaAssetId" | "publicUrl" | "workspaceId">,
): boolean => {
  const url = URL.parse(asset.publicUrl, config.apiUrl);

  return (
    url !== null &&
    url.origin === URL.parse(config.apiUrl)?.origin &&
    url.pathname === `${LOCAL_MEDIA_PATH_PREFIX}${asset.workspaceId}/${asset.mediaAssetId}`
  );
};

/** A stored asset row that names no file in this workspace's own storage. */
export class MediaNotStoredError extends Schema.TaggedError<
  MediaNotStoredError,
  { readonly brand: unique symbol }
>()("MediaNotStoredError", {
  reason: Schema.String,
}) {}

/**
 * The address reviewers and social networks read an asset from. It always names the object in the
 * workspace's own storage, whatever address the row carries, so what was reviewed is what is
 * published. Fails with `MediaNotStoredError` when Peal holds no copy.
 */
export const resolveMediaDeliveryUrl = (input: {
  readonly asset: MediaAssetRecord;
  readonly config: ServerConfigValues;
  readonly expiresInSeconds: number;
  readonly maybeMediaStorage: Option.Option<MediaStorageShape>;
}): Effect.Effect<string, MediaNotStoredError | MediaStorageError> =>
  Effect.gen(function* () {
    const { asset, config, maybeMediaStorage } = input;
    const notStored = new MediaNotStoredError({
      reason: `Peal doesn't have a copy of "${asset.fileName}". Add the file to the post again.`,
    });
    if (!isSafeMediaObjectKey(asset.objectKey, asset.workspaceId)) {
      return yield* notStored;
    }
    if (isOwnLocalMediaUrl(config, asset)) {
      return asset.publicUrl;
    }

    const storedUrl = resolveMediaPublicUrl(config, {
      mediaAssetId: asset.mediaAssetId,
      storageKey: asset.objectKey,
      workspaceId: asset.workspaceId,
    });
    // Rows saved from a link before Peal kept its own copy have no size and an outside address.
    const mayBeLinkOnly = asset.byteSize === 0 || !hasS3Credentials(config);
    if (mayBeLinkOnly && asset.publicUrl !== storedUrl) {
      return yield* notStored;
    }

    const hasPublicBaseUrl =
      Option.isSome(config.s3PublicBaseUrl) && config.s3PublicBaseUrl.value.trim().length > 0;
    if (!hasS3Credentials(config) || hasPublicBaseUrl) {
      return storedUrl;
    }
    if (Option.isNone(maybeMediaStorage)) {
      return yield* new MediaStorageError({ reason: "Media storage is not available" });
    }

    return yield* maybeMediaStorage.value.presignDownload(asset.objectKey, input.expiresInSeconds);
  });

/**
 * Whether the file an asset names is really in storage. A row can exist before its file does,
 * because an upload address is given out first.
 */
export const isMediaFileStored = (input: {
  readonly asset: MediaAssetRecord;
  readonly config: ServerConfigValues;
  readonly hasLocalFile: (workspaceId: string, mediaAssetId: string) => boolean;
  readonly httpClient: HttpClient.HttpClient | undefined;
  readonly maybeMediaStorage: Option.Option<MediaStorageShape>;
}): Effect.Effect<boolean, MediaStorageError | MediaStorageUnavailableError> =>
  Effect.gen(function* () {
    const { asset, config, httpClient, maybeMediaStorage } = input;
    const maybeUrl = yield* resolveMediaDeliveryUrl({
      asset,
      config,
      expiresInSeconds: 60,
      maybeMediaStorage,
    }).pipe(
      Effect.asSome,
      Effect.catchTag("MediaNotStoredError", () => Effect.succeed(Option.none<string>())),
    );
    if (Option.isNone(maybeUrl)) {
      return false;
    }
    if (isOwnLocalMediaUrl(config, asset)) {
      return input.hasLocalFile(asset.workspaceId, asset.mediaAssetId);
    }
    // Without storage credentials Peal gives out no upload address, so nobody can fill the row later.
    if (!hasS3Credentials(config)) {
      return true;
    }
    if (Option.isNone(maybeMediaStorage)) {
      return yield* new MediaStorageError({ reason: "Media storage is not available" });
    }

    return yield* maybeMediaStorage.value.hasObject({
      ...(httpClient !== undefined ? { httpClient } : {}),
      objectKey: asset.objectKey,
    });
  });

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

/** Storage refuses the write when the object exists, so an upload address can't replace a file. */
const CREATE_ONLY_HEADERS = { "if-none-match": "*" } as const;

const singleUploadHeaders = (input: Pick<PresignUploadInput, "byteSize" | "mimeType">) =>
  ({
    ...CREATE_ONLY_HEADERS,
    "content-length": String(input.byteSize),
    "content-type": input.mimeType,
  }) satisfies Record<(typeof mediaUploadHeaders)[number], string>;

const mediaObjectPrefix = (workspaceId: string, mediaAssetId: string): string =>
  `workspaces/${workspaceId}/media/${mediaAssetId}/`;

/** Whether `objectKey` is one Peal gave out together with this media id. */
export const isObjectKeyOfMedia = (
  objectKey: string,
  { workspaceId, mediaAssetId }: { readonly workspaceId: string; readonly mediaAssetId: string },
): boolean =>
  isSafeMediaObjectKey(objectKey, workspaceId) &&
  objectKey.startsWith(mediaObjectPrefix(workspaceId, mediaAssetId));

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

const mediaObjectKey = (
  input: Pick<PresignUploadInput, "filename" | "mediaAssetId" | "workspaceId">,
): string =>
  `${mediaObjectPrefix(input.workspaceId, input.mediaAssetId)}${sanitizeFilename(input.filename)}`;

const partCountOf = (plan: MultipartPlan): number =>
  Math.max(1, Math.ceil(plan.byteSize / plan.partSizeBytes));

const planMultipartUpload = (
  input: Pick<PresignUploadInput, "byteSize"> & { readonly partSizeBytes?: number },
): MultipartPlan & { readonly partNumbers: readonly number[] } => {
  const plan = {
    byteSize: input.byteSize,
    partSizeBytes: Math.max(
      MIN_MULTIPART_PART_BYTES,
      Math.trunc(input.partSizeBytes ?? DEFAULT_MULTIPART_PART_BYTES),
    ),
  };

  return {
    ...plan,
    partNumbers: globalThis.Array.from({ length: partCountOf(plan) }, (_, index) => index + 1),
  };
};

/** The requested parts, each once, with the exact length the file's plan gives them. */
const resolvePartLengths = (
  plan: MultipartPlan,
  partNumbers: readonly number[],
): Effect.Effect<
  readonly { readonly byteSize: number; readonly partNumber: number }[],
  MediaStorageError
> => {
  const partCount = partCountOf(plan);
  const distinct = [...new Set(partNumbers)];
  const unknown = distinct.find(
    (partNumber) => !Number.isInteger(partNumber) || partNumber < 1 || partNumber > partCount,
  );
  if (unknown !== undefined) {
    return Effect.fail(
      new MediaStorageError({
        reason: `Invalid multipart partNumber ${String(unknown)}: this upload has parts 1 to ${String(partCount)}`,
      }),
    );
  }

  return Effect.succeed(
    distinct.map((partNumber) => ({
      byteSize:
        partNumber < partCount
          ? plan.partSizeBytes
          : plan.byteSize - plan.partSizeBytes * (partCount - 1),
      partNumber,
    })),
  );
};

const validateCompletedParts = (
  input: CompleteMultipartUploadInput,
): Effect.Effect<void, MediaStorageError> => {
  if (Array.isReadonlyArrayEmpty(input.parts)) {
    return Effect.fail(
      new MediaStorageError({
        reason: "At least one completed part with ETag is required to complete multipart upload",
      }),
    );
  }

  return resolvePartLengths(
    input,
    input.parts.map((part) => part.partNumber),
  ).pipe(
    Effect.flatMap((distinct) =>
      distinct.length === input.parts.length && distinct.length === partCountOf(input)
        ? Effect.void
        : Effect.fail(
            new MediaStorageError({
              reason: `List each of the ${String(partCountOf(input))} uploaded parts once to complete multipart upload`,
            }),
          ),
    ),
  );
};

const isStorageOutage = (error: Schema.Top["Type"]): boolean =>
  S3Category.isTransientError(error) ||
  S3Category.isServerError(error) ||
  S3Category.isTimeoutError(error);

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

    const publicUrlOf = (encodedObjectKey: string): string =>
      publicBasePrefix !== null
        ? `${publicBasePrefix}${encodedObjectKey}`
        : buildObjectUrl(encodedObjectKey);

    const requireS3ClientLayer = (httpClient: HttpClient.HttpClient | undefined) =>
      Effect.gen(function* () {
        const s3Layer = yield* buildS3Layer();
        if (httpClient === undefined) {
          return yield* new MediaStorageError({
            reason: "Media storage requests need an HTTP client on this server",
          });
        }

        return Layer.mergeAll(
          s3Layer,
          Layer.succeed(HttpClient.HttpClient, httpClient),
          Layer.succeed(
            S3Endpoint.Endpoint,
            Effect.succeed(Option.getOrUndefined(config.s3Endpoint)),
          ),
        );
      });

    const presignUpload: MediaStorageShape["presignUpload"] = Effect.fn(function* (input) {
      yield* validateSafeStorageId("workspaceId", input.workspaceId);
      yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
      yield* validateMediaUpload(input);
      const s3Layer = yield* buildS3Layer().pipe(orStorageUnavailable);
      const expiresInSeconds = input.expiresInSeconds ?? 900;
      const objectKey = mediaObjectKey(input);
      const encodedObjectKey = encodeObjectKeyPath(objectKey);
      const headers = singleUploadHeaders(input);
      const uploadUrl = yield* S3Presign.presignUrl({
        expiresIn: expiresInSeconds,
        headers,
        method: "PUT",
        region: config.s3Region,
        service: "s3",
        url: buildObjectUrl(encodedObjectKey),
      }).pipe(Effect.provide(s3Layer), orStorageUnavailable);

      return {
        bucket: config.s3Bucket,
        expiresInSeconds,
        headers,
        objectKey,
        publicUrl: publicUrlOf(encodedObjectKey),
        uploadUrl,
        zeroRecompression: true,
      };
    });

    const deleteObjects = Effect.fn(function* (
      keys: readonly string[],
      prefix: string,
      s3Layer: Effect.Success<ReturnType<typeof requireS3ClientLayer>>,
    ) {
      const { Errors: errors = [] } = yield* S3.deleteObjects({
        Bucket: config.s3Bucket,
        Delete: {
          Objects: keys.map((Key) => ({ Key })),
          Quiet: true,
        },
        region: config.s3Region,
      }).pipe(
        Effect.provide(s3Layer),
        Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
      );
      if (errors.length > 0) {
        return yield* new MediaStorageError({
          reason: `S3 deleteObjects failed for ${String(errors.length)} object(s) under ${prefix}`,
        });
      }
    });

    /** Deletes every object whose key starts with `prefix`. Does nothing without credentials. */
    const deletePrefix = Effect.fn(function* (
      prefix: string,
      httpClient: HttpClient.HttpClient | undefined,
    ) {
      if (
        httpClient === undefined ||
        Option.isNone(config.s3AccessKeyId) ||
        Option.isNone(config.s3SecretAccessKey)
      ) {
        return 0;
      }

      const fullS3Layer = yield* requireS3ClientLayer(httpClient);
      let deletedCount = 0;
      let continuationToken: string | undefined;
      let truncated = false;

      for (let page = 0; page < MAX_LISTED_PAGES; page += 1) {
        const listed = yield* S3.listObjectsV2({
          Bucket: config.s3Bucket,
          ...(continuationToken !== undefined ? { ContinuationToken: continuationToken } : {}),
          Prefix: prefix,
          region: config.s3Region,
        }).pipe(
          Effect.provide(fullS3Layer),
          Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
        );

        const keys = (listed.Contents ?? [])
          .map((item) => item.Key)
          .filter((key): key is string => typeof key === "string" && key.startsWith(prefix));

        if (Array.isReadonlyArrayNonEmpty(keys)) {
          yield* deleteObjects(keys, prefix, fullS3Layer);
          deletedCount += keys.length;
        }

        if (listed.IsTruncated !== true) {
          truncated = false;
          break;
        }

        if (listed.NextContinuationToken === undefined) {
          return yield* new MediaStorageError({
            reason: `S3 listObjectsV2 returned IsTruncated=true without NextContinuationToken for ${prefix}`,
          });
        }

        truncated = true;
        continuationToken = listed.NextContinuationToken;
      }

      if (truncated) {
        return yield* new MediaStorageError({
          reason: `S3 media deletion under ${prefix} remained truncated after ${String(MAX_LISTED_PAGES)} pages; retry required`,
        });
      }

      return deletedCount;
    });

    /** Drops the parts of every unfinished upload whose key starts with `prefix`. */
    const abortUploadsUnder = Effect.fn(function* (
      prefix: string,
      httpClient: HttpClient.HttpClient | undefined,
    ) {
      if (httpClient === undefined || !hasS3Credentials(config)) {
        return;
      }

      const s3Layer = yield* requireS3ClientLayer(httpClient);
      let after: { readonly key: string; readonly uploadId: string | undefined } | undefined;

      for (let page = 0; page < MAX_LISTED_PAGES; page += 1) {
        const listed = yield* S3.listMultipartUploads({
          Bucket: config.s3Bucket,
          ...(after !== undefined ? { KeyMarker: after.key, UploadIdMarker: after.uploadId } : {}),
          Prefix: prefix,
          region: config.s3Region,
        }).pipe(
          Effect.provide(s3Layer),
          Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
        );

        yield* Effect.forEach(
          listed.Uploads ?? [],
          ({ Key, UploadId }) =>
            Key === undefined || UploadId === undefined || !Key.startsWith(prefix)
              ? Effect.void
              : S3.abortMultipartUpload({
                  Bucket: config.s3Bucket,
                  Key,
                  region: config.s3Region,
                  UploadId,
                }).pipe(
                  // Its sender finished or gave it up a moment ago.
                  Effect.catchTag("NoSuchUpload", () => Effect.void),
                  Effect.provide(s3Layer),
                  Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
                ),
          { concurrency: 4, discard: true },
        );

        if (listed.IsTruncated !== true) {
          return;
        }
        if (listed.NextKeyMarker === undefined) {
          return yield* new MediaStorageError({
            reason: `S3 listMultipartUploads returned IsTruncated=true without NextKeyMarker for ${prefix}`,
          });
        }

        after = { key: listed.NextKeyMarker, uploadId: listed.NextUploadIdMarker };
      }

      return yield* new MediaStorageError({
        reason: `Unfinished uploads under ${prefix} remained truncated after ${String(MAX_LISTED_PAGES)} pages; retry required`,
      });
    });

    const deleteMediaFiles: MediaStorageShape["deleteMediaFiles"] = Effect.fn(function* (input) {
      yield* validateSafeStorageId("workspaceId", input.workspaceId);
      yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);

      return yield* deletePrefix(
        mediaObjectPrefix(input.workspaceId, input.mediaAssetId),
        input.httpClient,
      );
    });

    const deleteWorkspaceMedia: MediaStorageShape["deleteWorkspaceMedia"] = Effect.fn(
      function* (workspaceId, httpClient) {
        yield* validateSafeStorageId("workspaceId", workspaceId);

        const prefix = `workspaces/${workspaceId}/`;
        // First, so an upload that finishes meanwhile is a file by the time files are listed.
        yield* abortUploadsUnder(prefix, httpClient);

        return yield* deletePrefix(prefix, httpClient);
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
        Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
      );

      return url;
    });

    const presignUploadParts: MediaStorageShape["presignUploadParts"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        const s3Layer = yield* buildS3Layer().pipe(orStorageUnavailable);
        const expiresInSeconds = input.expiresInSeconds ?? 900;
        const targetUrl = buildObjectUrl(encodeObjectKeyPath(input.objectKey));
        const encodedUploadId = encodeURIComponent(input.uploadId);
        const signed: MultipartUploadPart[] = [];

        for (const { byteSize, partNumber } of yield* resolvePartLengths(
          input,
          input.partNumbers,
        )) {
          const uploadUrl = yield* S3Presign.presignUrl({
            expiresIn: expiresInSeconds,
            headers: { "content-length": String(byteSize) },
            method: "PUT",
            region: config.s3Region,
            service: "s3",
            url: `${targetUrl}?partNumber=${String(partNumber)}&uploadId=${encodedUploadId}`,
          }).pipe(Effect.provide(s3Layer), orStorageUnavailable);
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
        const s3Layer = yield* buildS3Layer().pipe(orStorageUnavailable);
        const expiresInSeconds = input.expiresInSeconds ?? 900;
        const plan = planMultipartUpload(input);
        const objectKey = mediaObjectKey(input);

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
          }).pipe(Effect.provide(fullS3Layer), orStorageUnavailable);
          if (created.UploadId === undefined || created.UploadId.length === 0) {
            return yield* new MediaStorageUnavailableError({
              reason: "S3 createMultipartUpload returned an empty UploadId",
            });
          }

          uploadId = created.UploadId;
        }

        const parts = yield* presignUploadParts({
          ...plan,
          expiresInSeconds,
          objectKey,
          uploadId,
        });

        return {
          bucket: config.s3Bucket,
          expiresInSeconds,
          objectKey,
          partSizeBytes: plan.partSizeBytes,
          parts,
          publicUrl: publicUrlOf(encodeObjectKeyPath(objectKey)),
          uploadId,
          zeroRecompression: true,
        };
      },
    );

    /** The stored object's size, or `none` when storage answers that there is no such object. */
    const headObject = (
      objectKey: string,
      s3ClientLayer: Effect.Success<ReturnType<typeof requireS3ClientLayer>>,
    ): Effect.Effect<Option.Option<number | undefined>, MediaStorageUnavailableError> =>
      S3.headObject({ Bucket: config.s3Bucket, Key: objectKey, region: config.s3Region }).pipe(
        Effect.map((found) => Option.some(found.ContentLength)),
        Effect.catchTag("NotFound", () => Effect.succeed(Option.none<number | undefined>())),
        Effect.provide(s3ClientLayer),
        Effect.mapError((error) => new MediaStorageUnavailableError({ reason: String(error) })),
      );

    const hasObject: MediaStorageShape["hasObject"] = Effect.fn(function* (input) {
      yield* validateMediaObjectKey(input.objectKey);
      const s3ClientLayer = yield* requireS3ClientLayer(input.httpClient);

      const found = yield* headObject(input.objectKey, s3ClientLayer);

      return Option.isSome(found);
    });

    const completeMultipartUpload: MediaStorageShape["completeMultipartUpload"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        yield* validateCompletedParts(input);
        const s3ClientLayer = yield* requireS3ClientLayer(input.httpClient);

        const joined = yield* S3.completeMultipartUpload({
          Bucket: config.s3Bucket,
          Key: input.objectKey,
          MultipartUpload: {
            Parts: input.parts
              .toSorted((left, right) => left.partNumber - right.partNumber)
              .map((part) => ({
                ETag: part.etag,
                PartNumber: part.partNumber,
              })),
          },
          UploadId: input.uploadId,
          region: config.s3Region,
        }).pipe(Effect.provide(s3ClientLayer), Effect.result);

        // Read even when joining failed: an earlier call may have joined the parts already.
        const stored = yield* headObject(input.objectKey, s3ClientLayer);
        if (Option.isNone(stored)) {
          if (Result.isFailure(joined) && !isStorageOutage(joined.failure)) {
            return yield* new MediaStorageError({ reason: String(joined.failure) });
          }

          return yield* new MediaStorageUnavailableError({
            reason: "The joined file isn't in storage yet",
          });
        }
        if (stored.value === input.byteSize) {
          return "stored";
        }
        if (stored.value === undefined) {
          return yield* new MediaStorageUnavailableError({
            reason: "Storage didn't give the size of the joined file",
          });
        }

        yield* S3.deleteObject({
          Bucket: config.s3Bucket,
          Key: input.objectKey,
          region: config.s3Region,
        }).pipe(
          Effect.provide(s3ClientLayer),
          Effect.mapError((error) => new MediaStorageUnavailableError({ reason: String(error) })),
        );

        return "rejected";
      },
    );

    const storeObject: MediaStorageShape["storeObject"] = Effect.fn(function* (input) {
      yield* validateSafeStorageId("workspaceId", input.workspaceId);
      yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
      yield* validateMediaUpload({ byteSize: input.bytes.byteLength, mimeType: input.mimeType });
      const s3ClientLayer = yield* requireS3ClientLayer(input.httpClient);
      const objectKey = mediaObjectKey(input);
      yield* S3.putObject({
        Body: input.bytes,
        Bucket: config.s3Bucket,
        ContentLength: input.bytes.byteLength,
        ContentType: input.mimeType,
        IfNoneMatch: CREATE_ONLY_HEADERS["if-none-match"],
        Key: objectKey,
        region: config.s3Region,
      }).pipe(
        Effect.provide(s3ClientLayer),
        Effect.mapError((error) => new MediaStorageError({ reason: String(error) })),
      );

      return { objectKey, publicUrl: publicUrlOf(encodeObjectKeyPath(objectKey)) };
    });

    const abortMultipartUpload: MediaStorageShape["abortMultipartUpload"] = Effect.fn(
      function* (input) {
        yield* validateMediaObjectKey(input.objectKey);
        if (input.httpClient === undefined) {
          return;
        }

        const s3ClientLayer = yield* requireS3ClientLayer(input.httpClient).pipe(
          orStorageUnavailable,
        );
        yield* S3.abortMultipartUpload({
          Bucket: config.s3Bucket,
          Key: input.objectKey,
          UploadId: input.uploadId,
          region: config.s3Region,
        }).pipe(
          Effect.provide(s3ClientLayer),
          Effect.catchTag("NoSuchUpload", () =>
            headObject(input.objectKey, s3ClientLayer).pipe(
              Effect.filterOrFail(
                Option.isNone,
                () =>
                  new MediaStorageError({
                    reason:
                      "The parts of this upload are already joined. Complete the upload instead.",
                  }),
              ),
            ),
          ),
          Effect.mapError((error) =>
            Schema.is(MediaStorageError)(error)
              ? error
              : new MediaStorageUnavailableError({ reason: String(error) }),
          ),
        );
      },
    );

    return {
      abortMultipartUpload,
      completeMultipartUpload,
      deleteMediaFiles,
      deleteWorkspaceMedia,
      hasObject,
      initiateMultipartUpload,
      presignDownload,
      presignUpload,
      presignUploadParts,
      storeObject,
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
  completeMultipartUpload: Effect.fn(function* (input: CompleteMultipartUploadInput) {
    yield* validateMediaObjectKey(input.objectKey);
    yield* validateCompletedParts(input);

    return "stored" as const;
  }),
  deleteMediaFiles: Effect.fn(function* (input: {
    readonly mediaAssetId: string;
    readonly workspaceId: string;
  }) {
    yield* validateSafeStorageId("workspaceId", input.workspaceId);
    yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);

    return 0;
  }),
  deleteWorkspaceMedia: Effect.fn(function* (workspaceId: WorkspaceId) {
    yield* validateSafeStorageId("workspaceId", workspaceId);

    return 0;
  }),
  hasObject: Effect.fn(function* (input: { readonly objectKey: string }) {
    yield* validateMediaObjectKey(input.objectKey);

    return true;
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
    const { partNumbers, partSizeBytes } = planMultipartUpload(input);
    const objectKey = mediaObjectKey(input);
    const uploadId = `mpu_${input.mediaAssetId}`;
    const parts = partNumbers.map((partNumber) => ({
      partNumber,
      uploadUrl: `https://storage.peal.local/upload/${objectKey}?partNumber=${String(partNumber)}&uploadId=${uploadId}&expires=${String(expiresInSeconds)}`,
    }));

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
    const objectKey = mediaObjectKey(input);

    return {
      bucket: "peal-local-media",
      expiresInSeconds,
      headers: singleUploadHeaders(input),
      objectKey,
      publicUrl: `https://cdn.peal.local/${objectKey}`,
      uploadUrl: `https://storage.peal.local/upload/${objectKey}?expires=${String(expiresInSeconds)}`,
      zeroRecompression: true as const,
    };
  }),
  presignUploadParts: Effect.fn(function* (input: PresignUploadPartsInput) {
    yield* validateMediaObjectKey(input.objectKey);
    const expiresInSeconds = input.expiresInSeconds ?? 900;
    const encodedObjectKey = encodeObjectKeyPath(input.objectKey);
    const encodedUploadId = encodeURIComponent(input.uploadId);

    return (yield* resolvePartLengths(input, input.partNumbers)).map(({ partNumber }) => ({
      partNumber,
      uploadUrl: `https://storage.peal.local/upload/${encodedObjectKey}?partNumber=${String(partNumber)}&uploadId=${encodedUploadId}&expires=${String(expiresInSeconds)}`,
    }));
  }),
  storeObject: Effect.fn(function* (input: StoreObjectInput) {
    yield* validateSafeStorageId("workspaceId", input.workspaceId);
    yield* validateSafeStorageId("mediaAssetId", input.mediaAssetId);
    yield* validateMediaUpload({ byteSize: input.bytes.byteLength, mimeType: input.mimeType });
    const objectKey = mediaObjectKey(input);

    return { objectKey, publicUrl: `https://cdn.peal.local/${objectKey}` };
  }),
});
