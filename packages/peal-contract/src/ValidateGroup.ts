import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  ImportFailed,
  MediaNotFound,
  UnsupportedMediaType,
  workspaceErrors,
} from "./Errors.ts";
import { MediaContentTypeSchema } from "./media-content-type.ts";
import { MediaKindSchema } from "./MediaGroup.ts";
import { PlatformSchema } from "./platform.ts";
import {
  ContentSchema,
  maxTargets,
  maxTextLength,
  NewTargetSchema,
  PostStatusSchema,
  ScheduleSchema,
} from "./PostsGroup.ts";

// Pre-flight validation (`/api/v1/validate/*`): check a post, measure text
// across platforms, or check whether a media file fits each platform before
// writing or scheduling anything. Nothing is created, claimed or stored.

export const TextUnitSchema = Schema.Literals([
  "graphemes",
  "codePoints",
  "utf8Bytes",
  "emojiBytes",
  "utf16Units",
  "weighted",
  "escapedUtf16Units",
]).annotate({
  identifier: "TextUnit",
  description: "How a platform measures the length of a post's text.",
});

export const ValidatePostSchema = Schema.Struct({
  content: ContentSchema,
  targets: Schema.Array(NewTargetSchema).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxTargets),
  ),
  /** When it would go out; without one the post is checked as a draft. */
  schedule: Schema.optionalKey(ScheduleSchema),
  allowDuplicate: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Check as if duplicates within 23 hours are allowed." }),
  ),
  postId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "An existing post id being revised, so it never clashes with itself or its own queue slot.",
    }),
  ),
}).annotate({ identifier: "ValidatePost" });

export const ViolationRecordSchema = Schema.Record(Schema.String, Schema.Unknown).annotate({
  identifier: "ValidationViolation",
  description:
    "A single rule violation (`_tag`, `platform`, `socialAccountId`, optional `part` and rule-specific fields).",
});

export const TargetValidationSchema = Schema.Struct({
  socialAccountId: Schema.String,
  valid: Schema.Boolean,
  violations: Schema.Array(ViolationRecordSchema),
}).annotate({ identifier: "TargetValidation" });

export const TimeValidationSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("kept"),
    at: Schema.DateTimeUtc,
    timeZone: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("inPast"),
    at: Schema.DateTimeUtc,
  }),
]).annotate({
  identifier: "TimeValidation",
  description: "Where the requested schedule stands: the resolved UTC instant, or in the past.",
});

export const QueueValidationSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal("slot"), at: Schema.DateTimeUtc }),
  Schema.Struct({ status: Schema.Literal("notFound") }),
  Schema.Struct({
    status: Schema.Literal("noRoom"),
    reason: Schema.Literals(["noSlots", "full"]),
  }),
  Schema.Struct({ status: Schema.Literal("needsTime") }),
  Schema.Struct({ status: Schema.Literal("taken"), slotId: Schema.String }),
]).annotate({
  identifier: "QueueValidation",
  description: "Where the post stands in the named queue: the slot it would take, or why none.",
});

export const PostValidationSchema = Schema.Struct({
  valid: Schema.Boolean.annotate({
    description: "True when nothing checked here would refuse saving or scheduling the post.",
  }),
  status: Schema.NullOr(PostStatusSchema).annotate({
    description: "The existing post's status when it can no longer be changed; null otherwise.",
  }),
  repeats: Schema.Boolean.annotate({
    description: "True when the post names a social account more than once.",
  }),
  emptyParts: Schema.Array(Schema.Int).annotate({
    description: "Parts that have neither text nor media, 1-indexed.",
  }),
  unknownSocialAccounts: Schema.Array(Schema.String),
  unknownMedia: Schema.Array(Schema.String),
  violations: Schema.Array(ViolationRecordSchema).annotate({
    description: "Every violation across the post and its targets.",
  }),
  perTarget: Schema.Array(TargetValidationSchema).annotate({
    description: "Violations grouped per requested target.",
  }),
  time: Schema.NullOr(TimeValidationSchema).annotate({
    description: "Resolved schedule verdict; null when validating a draft.",
  }),
  queue: Schema.NullOr(QueueValidationSchema).annotate({
    description: "Queue slot verdict; null when no queue was named.",
  }),
  duplicates: Schema.Array(
    Schema.Struct({ socialAccountId: Schema.String, postId: Schema.String }),
  ).annotate({
    description: "Existing posts sending the same content to a target within 23 hours.",
  }),
  awaitsApproval: Schema.Boolean.annotate({
    description: "True when scheduling this post would hold it for workspace approval.",
  }),
}).annotate({ identifier: "PostValidation" });

export const ValidatePostLengthSchema = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(maxTextLength)).annotate({
    description: "The text to measure against each platform's character rules.",
  }),
  platforms: Schema.Array(PlatformSchema)
    .check(Schema.isMinLength(1), Schema.isMaxLength(15))
    .annotate({
      description: "Platforms to check; all supported platforms are measured when omitted.",
    })
    .pipe(Schema.optionalKey),
  hasMedia: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Whether the post part carries media (affects platforms whose caption limit differs, such as Telegram).",
    }),
  ),
  options: Schema.optionalKey(
    Schema.Record(Schema.String, TargetOptionsSchema).annotate({
      description:
        "Optional platform-specific options keyed by platform name (for format or counted-text rules).",
    }),
  ),
}).annotate({ identifier: "ValidatePostLength" });

export const TextLimitCheckSchema = Schema.Struct({
  unit: TextUnitSchema,
  length: Schema.Int,
  maximum: Schema.Int,
  remaining: Schema.Int,
  exceeds: Schema.Boolean,
}).annotate({ identifier: "TextLimitCheck" });

export const PlatformLengthSchema = Schema.Struct({
  platform: PlatformSchema,
  sendsText: Schema.Boolean,
  valid: Schema.Boolean,
  limits: Schema.Array(TextLimitCheckSchema),
  forbiddenCharacters: Schema.Array(Schema.String),
  maxHashtags: Schema.NullOr(Schema.Int),
  maxMentions: Schema.NullOr(Schema.Int),
  maxLinks: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "PlatformLength" });

export const PostLengthValidationSchema = Schema.Struct({
  hashtags: Schema.Int,
  mentions: Schema.Int,
  links: Schema.Int,
  platforms: Schema.Array(PlatformLengthSchema),
}).annotate({ identifier: "PostLengthValidation" });

export const ValidateMediaSchema = Schema.Struct({
  mediaId: Schema.optionalKey(
    Schema.String.annotate({
      description: "An uploaded workspace media id to validate using its probed metadata.",
    }),
  ),
  url: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048)).annotate({
      description: "A public HTTPS URL to fetch and inspect without storing it.",
    }),
  ),
  /** Inline MIME type when checking metadata directly without an uploaded asset or URL. */
  contentType: Schema.optionalKey(MediaContentTypeSchema),
  byteSize: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({
      description: "Inline size in bytes when checking metadata directly.",
    }),
  ),
  width: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({
      description: "Optional width in pixels.",
    }),
  ),
  height: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({
      description: "Optional height in pixels.",
    }),
  ),
  durationMs: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "Optional duration in milliseconds (for videos).",
    }),
  ),
  altText: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(5000)).annotate({
      description: "Optional alt text to check against each platform's alt-text limit.",
    }),
  ),
  platforms: Schema.Array(PlatformSchema)
    .check(Schema.isMinLength(1), Schema.isMaxLength(15))
    .annotate({
      description: "Platforms to check; all supported platforms are checked when omitted.",
    })
    .pipe(Schema.optionalKey),
  format: Schema.optionalKey(
    Schema.Literals(["feed", "story", "reel"]).annotate({
      description:
        "Post format for platforms whose rules differ by format (Instagram/Facebook story or reel).",
    }),
  ),
}).annotate({ identifier: "ValidateMedia" });

export const InspectedMediaSchema = Schema.Struct({
  contentType: Schema.String,
  kind: MediaKindSchema,
  byteSize: Schema.Int,
  width: Schema.NullOr(Schema.Int),
  height: Schema.NullOr(Schema.Int),
  durationMs: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "InspectedMedia" });

export const PlatformMediaValidationSchema = Schema.Struct({
  platform: PlatformSchema,
  valid: Schema.Boolean,
  violations: Schema.Array(ViolationRecordSchema),
}).annotate({ identifier: "PlatformMediaValidation" });

export const MediaValidationSchema = Schema.Struct({
  valid: Schema.Boolean,
  media: InspectedMediaSchema,
  platforms: Schema.Array(PlatformMediaValidationSchema),
}).annotate({ identifier: "MediaValidation" });

const validateDocs = OpenApi.annotations({
  description:
    "Check post text lengths, media attachments and per-platform rules without saving or scheduling anything.",
  externalDocs: docsLink("/peal-api/posting#validate", "Pre-flight validation"),
  override: tagLabel("Validate"),
});
const doc = (summary: string, description: string) => OpenApi.annotations({ summary, description });

export class ValidateGroup extends HttpApiGroup.make("validate")
  .add(
    HttpApiEndpoint.post("post", "/post", {
      headers: commandHeaders,
      payload: ValidatePostSchema,
      success: PostValidationSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "Validate a post",
        "Checks a post with the same payload as creating a post, without creating, scheduling or claiming anything. Returns every problem at once: empty parts, unknown social accounts or media, per-target platform rule violations, schedule and queue slot status, duplicates within 23 hours, and whether it would await approval. Needs post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("postLength", "/post-length", {
      headers: commandHeaders,
      payload: ValidatePostLengthSchema,
      success: PostLengthValidationSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "Measure post length per platform",
        "Computes each platform's exact character count (including X weighted length, Threads emoji-byte count, Slack escaping, graphemes, code points, and UTF-16/UTF-8 units), remaining room, forbidden characters, and hashtag/mention/link counts. Needs post:read or post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("media", "/media", {
      headers: commandHeaders,
      payload: ValidateMediaSchema,
      success: MediaValidationSchema,
      error: [...workspaceErrors, MediaNotFound, ImportFailed, UnsupportedMediaType],
    }).annotateMerge(
      doc(
        "Validate media fit per platform",
        "Checks whether a media file fits each platform's format, size, resolution, aspect-ratio, duration, and alt-text rules without storing anything. Provide `mediaId` (an uploaded workspace asset), `url` (a public HTTPS file to fetch and inspect), or inline `contentType` and `byteSize` with optional dimensions and duration. Needs post:read or post:create (and media:read when checking a `mediaId`).",
      ),
    ),
  )
  .annotateMerge(validateDocs)
  .prefix("/api/v1/validate") {}
