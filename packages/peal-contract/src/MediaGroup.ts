import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AltTextTooLong,
  commandHeaders,
  ImportFailed,
  IdempotencyKeyReused,
  InvalidCursor,
  MediaInUse,
  MediaNotFound,
  MediaRejected,
  MediaTooLarge,
  PartsNotOpen,
  StorageFull,
  UnsupportedMediaType,
  UploadExpired,
  UploadNotPending,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";
import { PlatformSchema } from "./platform.ts";
import { notReplayed } from "./Replay.ts";

// A workspace's files, `/api/v1/media`: declared, sent straight to the
// bucket with signed requests, completed, then probed until ready.

export const maxMediaPageSize = 100;
export const defaultMediaPageSize = 30;
/** The longest description a file keeps, in characters. */
export const maxAltTextLength = 2000;

export const MediaStatusSchema = Schema.Literals([
  "pending",
  "checking",
  "uploaded",
  "ready",
  "rejected",
]).annotate({
  identifier: "MediaStatus",
  description:
    "`pending` until its bytes are sent and the upload completed, `checking` while the bucket is read, `uploaded` while it is probed, then `ready`, or `rejected` when the bucket held another size or type than declared.",
});

export const MediaKindSchema = Schema.Literals(["image", "video", "document", "audio"]).annotate({
  identifier: "MediaKind",
});

/** What the probe read of a file. */
export const MediaMetadataSchema = Schema.Struct({
  width: Schema.NullOr(Schema.Int),
  height: Schema.NullOr(Schema.Int),
  durationMs: Schema.NullOr(Schema.Int),
  codec: Schema.NullOr(Schema.String),
  pages: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "MediaMetadata" });

export const MediaSchema = Schema.Struct({
  id: Schema.String,
  status: MediaStatusSchema,
  contentType: Schema.String,
  kind: MediaKindSchema,
  byteSize: Schema.Int,
  fileName: Schema.NullOr(Schema.String),
  altText: Schema.NullOr(Schema.String).annotate({
    description: "What the file shows, for people who cannot see it.",
  }),
  createdAt: Schema.DateTimeUtc,
  metadata: Schema.NullOr(MediaMetadataSchema).annotate({
    description: "What the probe read; null until it did.",
  }),
  probeFailure: Schema.NullOr(Schema.String).annotate({
    description: "Why the probe could not read the file, while it could not; null otherwise.",
  }),
  rejection: Schema.NullOr(Schema.Literals(["sizeMismatch", "typeMismatch"])).annotate({
    description: "Why it was rejected; null otherwise.",
  }),
  usedBy: Schema.Array(
    Schema.Struct({ type: Schema.Literals(["post", "article"]), id: Schema.String }),
  ).annotate({
    description: "The posts and articles on their way with it, which keep it from being deleted.",
  }),
}).annotate({ identifier: "Media" });

/** One file on the list: never its name or its description. */
export const MediaItemSchema = Schema.Struct({
  id: Schema.String,
  status: Schema.Literals(["pending", "uploaded", "ready", "rejected"]),
  contentType: Schema.String,
  byteSize: Schema.Int,
  createdAt: Schema.DateTimeUtc,
}).annotate({ identifier: "MediaItem" });

export const MediaPageSchema = pageOf(MediaItemSchema, "MediaPage");

/** A request the client sends as it is, straight to the bucket. Its URL is a credential until `expiresAt`. */
export const SignedRequestSchema = Schema.Struct({
  method: Schema.Literals(["PUT", "GET"]),
  url: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  expiresAt: Schema.DateTimeUtc,
}).annotate({ identifier: "SignedRequest" });

/** How to send a file's bytes: one request, or one per part. */
export const UploadSchema = Schema.Struct({
  requests: Schema.Array(
    Schema.Struct({
      /** The part's number, from 1; null for a single upload. */
      partNumber: Schema.NullOr(Schema.Int),
      byteSize: Schema.Int,
      request: SignedRequestSchema,
    }),
  ).annotate({
    description: "The requests to send: one for a single upload, one per part for a large file.",
  }),
  completeBy: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the upload must be completed by.",
  }),
}).annotate({ identifier: "Upload" });

export const NewMediaSchema = Schema.Struct({
  contentType: Schema.String.check(Schema.isMaxLength(255)).annotate({
    description:
      "The file's content type, as browsers name it: `image/png`, `video/mp4`, `application/pdf`…",
  }),
  byteSize: Schema.Int.check(Schema.isGreaterThan(0)).annotate({
    description: "Its exact size in bytes.",
  }),
  fileName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  altText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxAltTextLength))),
}).annotate({ identifier: "NewMedia" });

export const ImportMediaSchema = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(2048)).annotate({
    description:
      "The file's public HTTPS address. Peal fetches it once, from its own servers, and stores what it answers.",
  }),
  fileName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  altText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxAltTextLength))),
}).annotate({ identifier: "ImportMedia" });

export const CreatedMediaSchema = Schema.Struct({
  media: MediaSchema,
  upload: UploadSchema,
}).annotate({ identifier: "CreatedMedia" });

export const DescribeMediaSchema = Schema.Struct({
  altText: Schema.String.check(Schema.isMaxLength(maxAltTextLength)).annotate({
    description: "What the file shows, for people who cannot see it. Empty text clears it.",
  }),
}).annotate({ identifier: "DescribeMedia" });

export const PrepareMediaSchema = Schema.Struct({
  platforms: Schema.Array(PlatformSchema)
    .check(Schema.isMinLength(1), Schema.isMaxLength(15))
    .annotate({
      description:
        "Target platforms to verify/prepare the asset for; checks all platforms when omitted.",
    })
    .pipe(Schema.optionalKey),
  format: Schema.optionalKey(
    Schema.Literals(["feed", "story", "reel"]).annotate({
      description:
        "Optional post format for platforms with format-specific rules (Instagram/Facebook story or reel).",
    }),
  ),
  waitForProbe: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Wait briefly for in-flight media probing to complete before returning preparation status.",
    }),
  ),
}).annotate({ identifier: "PrepareMedia" });

export const PlatformMediaPreparationSchema = Schema.Struct({
  platform: PlatformSchema,
  ready: Schema.Boolean,
  transcodeRequired: Schema.Boolean,
  reasons: Schema.Array(Schema.String),
  violations: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
}).annotate({ identifier: "PlatformMediaPreparation" });

export const PreparedMediaSchema = Schema.Struct({
  media: MediaSchema,
  ready: Schema.Boolean,
  transcodeRequired: Schema.Boolean,
  platforms: Schema.Array(PlatformMediaPreparationSchema),
}).annotate({ identifier: "PreparedMedia" });

const mediaId = { mediaId: Schema.String };
const mediaDocs = OpenApi.annotations({
  description:
    "Images, videos and documents in the workspace library. Declare an upload, send the bytes to the signed URL, complete it, and attach the media id to posts.",
  externalDocs: docsLink("/peal-creative/media", "Media"),
  override: tagLabel("Media"),
});

export class MediaGroup extends HttpApiGroup.make("media")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        ...pageQuery(maxMediaPageSize),
        status: Schema.optionalKey(Schema.Literals(["pending", "uploaded", "ready", "rejected"])),
      },
      success: MediaPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the media",
        description: `Lists the workspace's files, newest first, ${defaultMediaPageSize} a page unless \`limit\` says otherwise, of one \`status\` or all. A file that expired or was deleted is not listed. Needs media:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: NewMediaSchema,
      success: CreatedMediaSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        StorageFull,
      ],
    })
      .annotateMerge(
        OpenApi.annotations({
          summary: "Create a file",
          description:
            "Declares a file before sending it: its content type, its exact size, its name and its description. Answers the file, `pending`, and the signed requests that send its bytes straight to the bucket: send each as it is, then complete the upload. Needs media:upload.",
        }),
      )
      .annotateMerge(
        notReplayed(
          "runsAgain",
          "Its answer holds signed upload addresses that expire; the same key answers the same file with new ones.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("import", "/import", {
      headers: commandHeaders,
      payload: ImportMediaSchema,
      success: MediaSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        ImportFailed,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        StorageFull,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Import a file from an address",
        description:
          "Fetches a file from its public HTTPS address and stores it as the workspace's, as an upload would: answers the file, `uploaded` while it is probed, then `ready`. The type is the one the address answers with; a file larger than its kind takes is refused before it is stored. Needs media:upload.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:mediaId", {
      headers: workspaceHeaders,
      params: mediaId,
      success: MediaSchema,
      error: [...workspaceErrors, MediaNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a file",
        description:
          "Answers one file: its status, type, size, name, description, what the probe read, and the posts on their way with it. Read it again after completing an upload until it is `ready`. Needs media:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("upload", "/:mediaId/upload", {
      headers: workspaceHeaders,
      params: mediaId,
      success: UploadSchema,
      error: [...workspaceErrors, MediaNotFound, UploadExpired, UploadNotPending, PartsNotOpen],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Sign a file's upload again",
        description:
          "Signs fresh requests that send a pending file's bytes to the bucket, when those answered at its creation ran out. Needs media:upload.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("complete", "/:mediaId/complete", {
      headers: commandHeaders,
      params: mediaId,
      success: MediaSchema,
      error: [...workspaceErrors, MediaNotFound, UploadExpired, MediaRejected],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Complete an upload",
        description:
          "Says the file's bytes are sent. Peal checks the bucket holds the declared size and type, then probes the file: read it until it is `ready`. Safe to send again. Needs media:upload.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("prepare", "/:mediaId/prepare", {
      headers: commandHeaders,
      params: mediaId,
      payload: PrepareMediaSchema,
      success: PreparedMediaSchema,
      error: [...workspaceErrors, MediaNotFound, MediaRejected],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Prepare a file for target platforms",
        description:
          "Checks whether an uploaded file is probed and compatible with each requested platform's format, size, resolution, aspect-ratio, and duration rules, optionally waiting for in-flight probing to finish. Reports per-platform readiness and whether transcoding or resizing is required. Needs media:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("describe", "/:mediaId", {
      headers: commandHeaders,
      params: mediaId,
      payload: DescribeMediaSchema,
      success: MediaSchema,
      error: [...workspaceErrors, MediaNotFound, AltTextTooLong],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Describe a file",
        description: `Sets the text platforms attach to a file for people who cannot see it, at most ${maxAltTextLength} characters. Empty text clears it. Needs media:upload.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:mediaId", {
      headers: commandHeaders,
      params: mediaId,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, MediaNotFound, MediaInUse],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a file",
        description:
          "Deletes a file and its bytes. Refused while a post scheduled or publishing shows it; drafts that show it lose it. Needs media:delete.",
      }),
    ),
  )
  .annotateMerge(mediaDocs)
  .prefix("/api/v1/media") {}
