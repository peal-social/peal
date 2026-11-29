import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { AltTextTooLong } from "./alt-text-too-long.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { ByteCountSchema } from "./int64.ts";
import { MediaImportBusy } from "./media-import-busy.ts";
import { MediaInUse } from "./media-in-use.ts";
import { MediaNotFound } from "./media-not-found.ts";
import { MediaSourceNotPublic } from "./media-source-not-public.ts";
import { MediaSourceUnreachable } from "./media-source-unreachable.ts";
import { MediaStatusSchema } from "./media-status.ts";
import { MediaStoreUnavailable } from "./media-store-unavailable.ts";
import { MediaTooLarge } from "./media-too-large.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { UnsupportedMediaType } from "./unsupported-media-type.ts";
import { UploadIncomplete } from "./upload-incomplete.ts";
import { UploadRejected } from "./upload-rejected.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

export const MediaContentTypeSchema = Schema.Literals([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "application/pdf",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
]).annotate({
  description:
    "A file's content type, among those Peal stores: GIF, JPEG, PNG and WebP images, MP4 and QuickTime videos, PDF documents, and MP3, M4A and WAV audio.",
  identifier: "MediaContentType",
});

export type MediaContentType = typeof MediaContentTypeSchema.Type;

export const MediaKindSchema = Schema.Literals([
  "image",
  "video",
  "document",
  "audio",
]).annotate({
  description:
    "What a file is: `image`, `video`, `document` (a PDF, which LinkedIn shows page by page) or `audio` (MP3, M4A or WAV: a voice-over, or a recording to transcribe; it goes out on no platform). New kinds join the end of the list.",
  identifier: "MediaKind",
});

export type MediaKind = typeof MediaKindSchema.Type;

/**
 * The most characters Peal keeps of a file's name: a longer one is cut,
 * never refused.
 */
export const maxMediaFileNameLength = 255;

const PixelsSchema = Schema.Int.check(Schema.isGreaterThan(0));

const altTextDescription =
  "What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong).";

export const MediaSchema = Schema.Struct({
  aiGenerated: Schema.Boolean.annotateKey({
    description:
      "Whether AI made the file: an image, a video or a voice-over the writing assistant made, or a slide video made of such a file. The file is stored as the provider gave it, and Peal sets no platform's AI label on its own: set it in the post's options (YouTube `containsSyntheticMedia`, TikTok `aiGenerated`, X `madeWithAi`).",
  }),
  altText: Schema.NullOr(Schema.String).annotateKey({
    description:
      "What the file shows, for people who cannot see it, or null when it has no description.",
  }),
  byteSize: ByteCountSchema.annotateKey({
    description: "The file's size, in bytes.",
  }),
  codec: Schema.NullOr(Schema.String).annotateKey({
    description:
      "A video's codec, or an audio file's, as ffprobe names it (`h264`, `hevc`, `mp3`). Null until the file is probed, and for images and documents.",
  }),
  contentType: MediaContentTypeSchema.annotateKey({
    description: "The file's content type.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the media was created, in UTC (ISO 8601).",
  }),
  dimensions: Schema.NullOr(
    Schema.Struct({
      height: PixelsSchema.annotateKey({
        description: "The height as displayed, in pixels.",
      }),
      width: PixelsSchema.annotateKey({
        description: "The width as displayed, in pixels.",
      }),
    })
  ).annotateKey({
    description:
      "An image's or a video's width and height as displayed. Null until the file is probed, and for documents and audio.",
  }),
  durationMs: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "A video's or an audio file's duration, in milliseconds. Null until the file is probed, and for images and documents.",
  }),
  fileName: Schema.NullOr(Schema.String).annotateKey({
    description: `What the file was called where it came from: the name its upload gave, or the last segment of the address it was imported from. One line without control characters, ${String(maxMediaFileNameLength)} characters at most. Null for an image the assistant made, for an upload that gave none, and for files added before Peal kept names. Show it as text: a member wrote it.`,
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The media's id.",
  }),
  kind: MediaKindSchema.annotateKey({ description: "What the file is." }),
  pageCount: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "How many pages a document has. Null until it is probed, when its bytes do not tell, and for other kinds.",
  }),
  status: MediaStatusSchema.annotateKey({
    description:
      "Where the media is in its life: only `ready` media goes in posts.",
  }),
  updatedAt: InstantSchema.annotateKey({
    description: "When the media last changed, in UTC (ISO 8601).",
  }),
  url: Schema.NullOr(Schema.String.annotate({ format: "uri" })).annotateKey({
    description:
      "An address the file can be read from for an hour, to show it. Ask for the media again for a fresh one. Null while the file is not stored.",
  }),
}).annotate({
  description:
    "An image, a video, a document (a PDF) or an audio file of the workspace's media library.",
  identifier: "Media",
});

export type Media = typeof MediaSchema.Type;

export const SignedRequestSchema = Schema.Struct({
  headers: Schema.Record(Schema.String, Schema.String).annotateKey({
    description:
      "The headers to send, by name. Send them exactly as given: the store checks them.",
  }),
  method: Schema.Literal("PUT").annotateKey({
    description: "The HTTP method, always `PUT`.",
  }),
  url: Schema.String.annotate({ format: "uri" }).annotateKey({
    description:
      "The signed address to send the bytes to. Keep it out of logs: anyone who holds it can upload.",
  }),
}).annotate({
  description:
    "A request the client sends straight to the media store, with the file's bytes as its body. Send the headers exactly as given: the store checks them.",
  identifier: "SignedRequest",
});

export type SignedRequest = typeof SignedRequestSchema.Type;

export const UploadPartSchema = Schema.Struct({
  byteSize: ByteCountSchema.annotateKey({
    description: "The part's exact size, in bytes.",
  }),
  partNumber: Schema.Int.annotateKey({
    description:
      "The part's number, from 1. Part n holds the file's bytes from `(n - 1) × partSize`.",
  }),
  request: SignedRequestSchema.annotateKey({
    description: "The request that sends this part.",
  }),
}).annotate({
  description: "One part of a file uploaded in parts, with its exact size.",
  identifier: "UploadPart",
});

export type UploadPart = typeof UploadPartSchema.Type;

export const UploadTargetSchema = Schema.Union([
  Schema.TaggedStruct("single", {
    expiresAt: InstantSchema.annotateKey({
      description:
        "Until when the request can start, in UTC (ISO 8601): ten minutes after the upload was created.",
    }),
    request: SignedRequestSchema.annotateKey({
      description: "The one PUT that sends the whole file.",
    }),
  }),
  Schema.TaggedStruct("multipart", {
    expiresAt: InstantSchema.annotateKey({
      description:
        "Until when the parts' requests can start, in UTC (ISO 8601): six hours after the upload was created.",
    }),
    partSize: Schema.Int.annotateKey({
      description:
        "The size of each part but the last, in bytes. The last part holds what is left.",
    }),
    parts: Schema.Array(UploadPartSchema).annotateKey({
      description: "Every part of the file, in order, each with its request.",
    }),
  }),
]).annotate({
  description:
    "How to send the file. `single`: one PUT of the whole file, up to 16 MiB, which only creates it (sent again once the file is stored, the store answers 412). `multipart`: one PUT per part, in any order, several at once, each of which can be sent again.",
  identifier: "UploadTarget",
});

export type UploadTarget = typeof UploadTargetSchema.Type;

export const NewUploadSchema = Schema.Struct({
  altText: Schema.optionalKey(Schema.NullOr(Schema.String)).annotateKey({
    description: `${altTextDescription} It can also be written later.`,
  }),
  byteSize: ByteCountSchema.check(Schema.isGreaterThan(0)).annotateKey({
    description:
      "The file's exact size, in bytes: the signed requests take this size only. Images up to 16 MiB, videos up to 1 GiB, documents and audio up to 100 MiB (MediaTooLarge).",
  }),
  contentType: Schema.String.annotateKey({
    description:
      "The file's content type, one of `MediaContentType`'s (UnsupportedMediaType otherwise). The signed requests take this type only.",
  }),
  fileName: Schema.optionalKey(Schema.NullOr(Schema.String)).annotateKey({
    description: `What the file is called on the device it comes from, so members find it in the library. Peal keeps its last segment, without any folder, on one line without control characters, and cuts it at ${String(maxMediaFileNameLength)} characters.`,
  }),
}).annotate({
  description: "A file the client is about to upload: its size, type and name.",
  identifier: "NewUpload",
});

export type NewUpload = typeof NewUploadSchema.Type;

export const PreparedUploadSchema = Schema.Struct({
  media: MediaSchema.annotateKey({
    description: "The new media, `pending` until its upload is completed.",
  }),
  upload: UploadTargetSchema.annotateKey({
    description: "How to send the file, and until when.",
  }),
}).annotate({
  description: "The pending media, and how to send its file.",
  identifier: "PreparedUpload",
});

export type PreparedUpload = typeof PreparedUploadSchema.Type;

/** The longest address Peal imports a file from. */
export const maxMediaUrlLength = 2048;

/** How long an import may take, in seconds, from the request to the file. */
export const mediaImportSeconds = 90;

export const MediaImportSchema = Schema.Struct({
  altText: Schema.optionalKey(Schema.NullOr(Schema.String)).annotateKey({
    description: `${altTextDescription} It can also be written later.`,
  }),
  url: Schema.String.annotate({ format: "uri" })
    .check(Schema.isBetweenLength(1, maxMediaUrlLength))
    .annotateKey({
      description: `The file's address: an HTTPS URL anyone can fetch, without credentials, ${String(maxMediaUrlLength)} characters at most.`,
    }),
}).annotate({
  description: "A file to fetch from a public address, and store as media.",
  identifier: "MediaImport",
});

export type MediaImport = typeof MediaImportSchema.Type;

export const MediaDescriptionSchema = Schema.Struct({
  altText: Schema.NullOr(Schema.String).annotateKey({
    description: `${altTextDescription} Null, or only spaces, removes it.`,
  }),
}).annotate({
  description: "A media's new description.",
  identifier: "MediaDescription",
});

export type MediaDescription = typeof MediaDescriptionSchema.Type;

export const MediaPageSchema = Schema.Struct({
  items: Schema.Array(MediaSchema).annotateKey({
    description: "The page's media, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The cursor of the next page, to pass as `cursor`. Null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's media, newest first.",
  identifier: "MediaPage",
});

export type MediaPage = typeof MediaPageSchema.Type;

const postIds = Schema.Array(Schema.String.annotate({ format: "uuid" }));

export const MediaUsageSchema = Schema.Struct({
  drafts: postIds.annotateKey({
    description:
      "The ids of the drafts that show it, which lose it when it is deleted.",
  }),
  scheduled: postIds.annotateKey({
    description:
      "The ids of the posts scheduled or publishing that show it, which keep it from being deleted.",
  }),
  draftArticles: postIds.annotateKey({
    description:
      "The ids of the articles not yet on their site nor on their way (drafts, failed ones and those to check) that show it, which lose it when it is deleted.",
  }),
  scheduledArticles: postIds.annotateKey({
    description:
      "The ids of the articles scheduled or publishing that show it, which keep it from being deleted.",
  }),
}).annotate({
  description:
    "The posts and articles that show a media, by what deleting it would do to them.",
  identifier: "MediaUsage",
});

export type MediaUsage = typeof MediaUsageSchema.Type;

/** How many media a page holds, unless `limit` says otherwise. */
export const defaultMediaPageSize = 30;

/** The most media a page holds. */
export const maxMediaPageSize = 100;

/** The longest text a search of the media library takes. */
export const maxMediaQueryLength = 100;

export const MediaQuerySchema = Schema.String.check(
  Schema.isBetweenLength(1, maxMediaQueryLength),
  Schema.isPattern(/^[^\0]*$/u, { expected: "text without a NUL character" })
).annotate({
  description: `Text to find in the library's file names and descriptions, whatever its case: 1 to ${String(maxMediaQueryLength)} characters, without a NUL.`,
  identifier: "MediaQuery",
});

const media = {
  mediaId: Schema.String.annotate({
    description: "The media's id, as `media.list` answers it.",
    format: "uuid",
  }),
};

/**
 * A workspace's images and videos. Files go from the client straight to the
 * media store with the signed requests that creating an upload returns,
 * never through the API; completing the upload then checks the file and
 * probes it.
 */
export class MediaApi extends HttpApiGroup.make("media")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, MediaStoreUnavailable, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The `nextCursor` of the previous page, for the next one. Left out, the first page.",
          })
        ),
        // A query parameter of a named or a number schema keeps a
        // description given with `annotateKey` alone.
        kind: Schema.optionalKey(MediaKindSchema).annotateKey({
          description: "Only media of this kind. Left out, every kind.",
        }),
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxMediaPageSize, minimum: 1 })
          )
        ).annotateKey({
          description: `How many media to answer, from 1 to ${String(maxMediaPageSize)}. ${String(defaultMediaPageSize)} when left out.`,
        }),
        q: Schema.optionalKey(MediaQuerySchema).annotateKey({
          description: `Only media whose file name or description holds this text, whatever its case: 1 to ${String(maxMediaQueryLength)} characters. A file added before Peal kept names is found by its description only.`,
        }),
      },
      success: MediaPageSchema,
    })
      // The text searched is part of members' file names and descriptions:
      // the server's span keeps the query without it.
      .annotate(HttpApi.RedactedNames, { query: ["q"] })
      .annotateMerge(
        OpenApi.annotations({
          externalDocs: docsLink("/guides/media#find", "Find a file"),
          description: `Lists the workspace's media, newest first, ${defaultMediaPageSize} a page unless \`limit\` (at most ${maxMediaPageSize}) says otherwise. Every filter given must hold: \`kind\` (\`image\`, \`video\`, \`document\` or \`audio\`), and \`q\`, text the file's name or its description holds, whatever its case (a file added before Peal kept names is found by its description only). Pass the page's \`nextCursor\` as \`cursor\`, with the same filters, for the next one. Needs media:read.`,
          summary: "List media",
        })
      ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        MediaStoreUnavailable,
        PlanLimitReached,
      ],
      headers: workspaceHeaders,

      payload: NewUploadSchema,
      success: PreparedUploadSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Records pending media and signs the upload of its file: one PUT for an image or a video up to 16 MiB, one PUT per part for a larger video. Send the file with them, then complete the upload. Give `fileName`, what the file is called on the device, so members find it in the library by its name. The requests only take the declared size and content type. On a server that bills, the declared size must fit the plan's media storage with what the workspace stores (PlanLimitReached `mediaStorage`). Needs media:upload.",
        summary: "Start an upload",
      })
    ),
    HttpApiEndpoint.post("importFromUrl", "/import", {
      error: [
        Forbidden,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        MediaStoreUnavailable,
        PlanLimitReached,
        MediaSourceNotPublic,
        MediaSourceUnreachable,
        UploadRejected,
        MediaImportBusy,
      ],
      headers: workspaceHeaders,

      payload: MediaImportSchema,
      success: MediaSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/guides/media#import",
          "Import from an address"
        ),
        description: `Fetches a file from a public address, stores it as media of the workspace and probes it, as completing an upload does: the answer is the media, ready, or uploaded with why it could not be probed. The media is named after the last segment of the address's path, once redirects are followed, never its query. The server fetches it itself, from HTTPS URLs on the default port whose host resolves to public addresses only, without credentials or cookies, following at most three redirects, each checked the same way (MediaSourceNotPublic otherwise). The file's type is read from its first bytes, not from what the host says: JPEG, PNG, GIF and WebP images up to 16 MiB, MP4 and QuickTime videos up to 1 GiB (UnsupportedMediaType, MediaTooLarge). It must arrive within ${mediaImportSeconds} seconds (MediaSourceUnreachable \`tooSlow\`): upload larger or slower files instead. On a server that bills, it must fit the plan's media storage with what the workspace stores (PlanLimitReached \`mediaStorage\`). A workspace imports two files at once, and the server eight (429 MediaImportBusy: ask again in a moment). Needs media:upload.`,
        summary: "Import media from a URL",
      })
    ),
    HttpApiEndpoint.get("get", "/:mediaId", {
      error: [Forbidden, MediaNotFound, MediaStoreUnavailable],
      headers: workspaceHeaders,
      params: media,
      success: MediaSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: "Shows one of the workspace's media. Needs media:read.",
        summary: "Get media",
      })
    ),
    HttpApiEndpoint.post("complete", "/:mediaId/complete", {
      error: [
        Forbidden,
        MediaNotFound,
        UploadIncomplete,
        UploadRejected,
        MediaStoreUnavailable,
        PlanLimitReached,
        MediaImportBusy,
      ],
      headers: workspaceHeaders,
      params: media,
      success: MediaSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Checks that the file reached the store with the declared size and type, joining its parts first, then probes it: the media is ready, or stays uploaded with why it could not be probed. Calling it again is safe, and probes an uploaded file again, unless its probe refused the file for what its bytes hold (`tooLarge`, `tooManyPages`, `unreadable`), which probing again would only repeat: upload it again instead. A workspace probes two files at once, and the server eight (429 MediaImportBusy: the upload is completed and the media left uploaded; ask again in a moment). On a server that bills, the room an upload was given is held while its URLs work: completed later, it needs room in the plan's media storage again, and without it the file is deleted (PlanLimitReached `mediaStorage`). Needs media:upload.",
        summary: "Complete an upload",
      })
    ),
    HttpApiEndpoint.patch("describe", "/:mediaId", {
      error: [Forbidden, MediaNotFound, AltTextTooLong, MediaStoreUnavailable],
      headers: workspaceHeaders,
      params: media,
      payload: MediaDescriptionSchema,
      success: MediaSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink("/guides/media#alt-text", "Alt text"),
        description:
          "Sets the media's description, which platforms show to people who cannot see it. It can be written while the file uploads. Needs media:upload.",
        summary: "Describe media",
      })
    ),
    HttpApiEndpoint.get("usage", "/:mediaId/usage", {
      error: [Forbidden, MediaNotFound],
      headers: workspaceHeaders,
      params: media,
      success: MediaUsageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink("/guides/media#delete", "Delete media"),
        description:
          "Lists the posts and articles that show the media: drafts, which lose it if it is deleted, and those scheduled or publishing, which keep it from being deleted. Needs media:read.",
        summary: "Get where media is used",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:mediaId", {
      error: [Forbidden, MediaNotFound, MediaInUse, MediaStoreUnavailable],
      headers: workspaceHeaders,
      params: media,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink("/guides/media#delete", "Delete media"),
        description:
          "Deletes the media and its file, and cancels its upload if it is still pending. Drafts that show it lose it. Posts scheduled or publishing that show it refuse the deletion (`MediaInUse`, listing them): take them back to draft first. Needs media:delete.",
        summary: "Delete media",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/media") {}
