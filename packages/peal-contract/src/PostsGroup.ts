import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AltTextTooLong,
  ApprovalChanged,
  CallInFlight,
  commandHeaders,
  ContentRejected,
  DuplicatePost,
  DuplicateSocialAccount,
  EmptyPart,
  IdempotencyKeyReused,
  ImportFailed,
  ImportKeyReused,
  ImportNotFound,
  ImportUnreadable,
  InvalidCursor,
  InvalidTransition,
  LastTargetLeft,
  MediaRejected,
  MediaTooLarge,
  NotChangeable,
  PlanLimitReached,
  PostNotFound,
  PostNotRecyclable,
  QueueHasNoRoom,
  QueueNotFound,
  RecyclingEndsTooSoon,
  RecyclingPlatformNotSupported,
  RowsRepeat,
  RowsUnreadable,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
  StorageFull,
  TagNotFound,
  TargetNotFound,
  TooManyRecyclingRules,
  TooManyTags,
  UnknownMedia,
  UnknownSocialAccounts,
  UnsupportedMediaType,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { pageOf, pageQuery } from "./Page.ts";
import { InlineRecyclingSchema } from "./RecyclingGroup.ts";
import { notReplayed } from "./Replay.ts";

// A workspace's posts, `/api/v1/posts`: written, given a time or sent now,
// taken back, cancelled or deleted; what went out on each social account,
// retried or confirmed; approvals; and changes to what is live.

export const maxPostPageSize = 100;
export const defaultPostPageSize = 30;
/** The most social accounts one post goes to. */
export const maxTargets = 50;
/** A post's first part and the 24 that may follow it. */
export const maxParts = 25;
/** The most files a part shows. */
export const maxMediaPerPart = 20;
/** The most a part's text holds, in UTF-16 units, on any platform; each platform's own rules narrow it. */
export const maxTextLength = 65_536;
/** The longest a part waits after the one before it went live, in seconds. */
export const maxDelaySeconds = 86_400;
/** The largest CSV payload accepted by bulk import, in UTF-16 characters. */
export const maxImportLength = 1_000_000;

const text = Schema.String.check(Schema.isMaxLength(maxTextLength));
const mediaIds = Schema.Array(Schema.String).check(Schema.isMaxLength(maxMediaPerPart));

export const InlineMediaUrlSchema = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(2048)).annotate({
    description: "Public HTTPS address to import into the workspace and attach to the post part.",
  }),
  fileName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
  altText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
}).annotate({ identifier: "InlineMediaUrl" });

const mediaUrls = Schema.Array(InlineMediaUrlSchema).check(Schema.isMaxLength(maxMediaPerPart));

export const PartSchema = Schema.Struct({
  text,
  media: Schema.optionalKey(
    mediaIds.annotate({
      description:
        "The files the part shows, by id (or public `https://` URLs when creating a post), in order.",
    }),
  ),
  mediaUrls: Schema.optionalKey(
    mediaUrls.annotate({
      description:
        "Public HTTPS media URLs to import transparently and attach after `media` when creating a post.",
    }),
  ),
  delaySeconds: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxDelaySeconds })).annotate({
      description:
        "How long after the part before it went live this one goes, in seconds; 0 by default.",
    }),
  ),
  overrides: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ socialAccountId: Schema.String, text, media: Schema.optionalKey(mediaIds) }),
    )
      .check(Schema.isMaxLength(maxTargets))
      .annotate({ description: "A text, and files, of its own on some social accounts." }),
  ),
  altTexts: Schema.Struct({
    mediaId: Schema.String,
    text: Schema.String.check(Schema.isMaxLength(5000)),
  }).pipe(
    Schema.Array,
    Schema.annotate({
      description: "What each file shows, for people who cannot see it, for this post only.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "PostPart" });

export const PollSchema = Schema.Struct({
  choices: Schema.Array(Schema.String.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(4)),
  durationMinutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 43_829 })),
  multipleChoice: Schema.Boolean,
}).annotate({ identifier: "Poll" });

export const ContentSchema = Schema.Struct({
  parts: Schema.Array(PartSchema)
    .check(Schema.isMinLength(1), Schema.isMaxLength(maxParts))
    .annotate({
      description:
        "The post first, then each part that follows it on the platform (a thread, a first comment).",
    }),
  /** A poll the first part asks, on the platforms that take one. */
  poll: Schema.optionalKey(PollSchema),
}).annotate({ identifier: "PostContent" });

const timeZone = Schema.String.annotate({
  description: "An IANA time zone, such as `Europe/Paris`.",
});

/**
 * Optional per-target schedule override: publish this social account at a
 * different instant or wall-clock time than the post-level schedule.
 */
export const TargetScheduleSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("at"),
    at: Schema.DateTimeUtc,
    timeZone: Schema.optionalKey(timeZone),
  }),
  Schema.Struct({
    type: Schema.Literal("wallClock"),
    date: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
      description: "`2026-12-24`",
    }),
    time: Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/u)).annotate({
      description: "`09:30`",
    }),
    timeZone,
  }),
]).annotate({
  identifier: "TargetSchedule",
  description:
    "Optional per-target publish time override (`at` an instant, or `wallClock` in a time zone with DST-safe resolution). Defaults to the post-level schedule when omitted.",
});

export const NewTargetSchema = Schema.Struct({
  socialAccountId: Schema.String,
  options: Schema.optionalKey(TargetOptionsSchema),
  /** Optional schedule override for this social account; defaults to the post-level schedule when omitted. */
  schedule: Schema.optionalKey(TargetScheduleSchema),
}).annotate({ identifier: "NewPostTarget" });

const targets = Schema.Array(NewTargetSchema).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxTargets),
);

/**
 * When a post goes out: now, at an instant, at a date and time on a zone's
 * wall clock, or at the next free time of a queue.
 */
export const ScheduleSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("now"), timeZone: Schema.optionalKey(timeZone) }),
  Schema.Struct({
    type: Schema.Literal("at"),
    at: Schema.DateTimeUtc,
    timeZone: Schema.optionalKey(timeZone),
    queueId: Schema.String.pipe(
      Schema.NullOr,
      Schema.annotate({
        description:
          "A queue whose time this is, which the post then holds; pass `null` to detach from a queue.",
      }),
      Schema.optionalKey,
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("wallClock"),
    date: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).annotate({
      description: "`2026-12-24`",
    }),
    time: Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/u)).annotate({
      description: "`09:30`",
    }),
    timeZone,
    queueId: Schema.String.pipe(
      Schema.NullOr,
      Schema.annotate({
        description:
          "A queue whose time this is, which the post then holds; pass `null` to detach from a queue.",
      }),
      Schema.optionalKey,
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("nextSlot"),
    queueId: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "The queue whose next free time to take; omit to use the workspace's default queue.",
      }),
    ),
  }),
]).annotate({
  identifier: "Schedule",
  description:
    "`now`; `at` an instant; `wallClock`, a date and time on a zone's wall clock (a time the clocks skip moves to the jump, a time they repeat is the first); or `nextSlot`, the named queue's (or workspace default queue's) next free time. A time up to a minute ago means now.",
});

export const NewPostSchema = Schema.Struct({
  content: ContentSchema,
  targets,
  /** When it goes out; without one the post is a draft. */
  schedule: Schema.optionalKey(ScheduleSchema),
  allowDuplicate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Send it even if another post sends the same content to one of its social accounts within 23 hours.",
    }),
  ),
  /** Optional evergreen recycling rule to start immediately for this scheduled post. */
  recycling: InlineRecyclingSchema.pipe(Schema.optionalKey),
}).annotate({ identifier: "NewPost" });

export const EditPostSchema = Schema.Struct({
  content: ContentSchema,
  targets,
  schedule: ScheduleSchema.pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Optional schedule update: provide a `Schedule` to move or schedule the post atomically (pass `queueId: null` on `at`/`wallClock` to detach from a queue), pass `null` to unschedule back to draft while editing, or omit to keep the post's current schedule (or draft status).",
    }),
    Schema.optionalKey,
  ),
  allowDuplicate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Send it even if another post sends the same content to one of its social accounts within 23 hours.",
    }),
  ),
}).annotate({
  identifier: "EditPost",
});

export const PostStatusSchema = Schema.Literals([
  "draft",
  "pendingApproval",
  "scheduled",
  "publishing",
  "finished",
  "cancelled",
]).annotate({ identifier: "PostStatus" });

export const PostResultSchema = Schema.Literals([
  "published",
  "partiallyPublished",
  "unconfirmed",
  "failed",
  "cancelled",
]).annotate({
  identifier: "PostResult",
  description: "How a finished post ended across its social accounts.",
});

export const TargetStatusSchema = Schema.Literals([
  "pending",
  "publishing",
  "published",
  "failed",
  "unconfirmed",
  "cancelled",
]).annotate({
  identifier: "TargetStatus",
  description:
    "`unconfirmed`: a call reached the platform and no answer came back, so the post may be live. Peal never sends it again by itself: check the platform, then confirm or retry.",
});

export const LivePartSchema = Schema.Struct({
  part: Schema.Int,
  platformPostId: Schema.NullOr(Schema.String),
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
}).annotate({ identifier: "LivePart" });

export const TargetSchema = Schema.Struct({
  id: Schema.String,
  socialAccountId: Schema.String,
  options: Schema.NullOr(TargetOptionsSchema),
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "Effective UTC instant when this target publishes (its override when set, else the post's `scheduledAt`); `null` on a draft without a target override.",
  }),
  timeZone: Schema.NullOr(Schema.String).annotate({
    description:
      "Effective IANA time zone for this target's schedule; `null` on a draft without a target override.",
  }),
  status: TargetStatusSchema,
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  platformPostId: Schema.NullOr(Schema.String),
  permalink: Schema.NullOr(Schema.String),
  failureReason: Schema.NullOr(Schema.String).annotate({
    description: "Why it did not go out, when it failed (`tokenExpired`, `contentRejected`…).",
  }),
  failureCode: Schema.NullOr(Schema.String).annotate({
    description: "The platform's own code for a failure, when it gave one.",
  }),
  unconfirmedReason: Schema.NullOr(Schema.String).annotate({
    description: "Why its outcome is not known, while unconfirmed (`noResponse`…).",
  }),
  liveParts: Schema.Array(LivePartSchema).annotate({
    description: "The parts live on the platform.",
  }),
  retryable: Schema.Boolean.annotate({ description: "Whether it may be sent again." }),
  removedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When it was deleted from the platform, or last edited there.",
  }),
  editedAt: Schema.NullOr(Schema.DateTimeUtc),
  pinned: Schema.NullOr(Schema.Boolean).annotate({
    description: "Whether the post is pinned on its platform (`null` when never changed via Peal).",
  }),
  commentsEnabled: Schema.NullOr(Schema.Boolean).annotate({
    description:
      "Whether comments are enabled on its platform (`null` when never changed via Peal).",
  }),
}).annotate({ identifier: "PostTarget" });

export const ApprovalRequestSchema = Schema.Struct({
  requestId: Schema.String.annotate({
    description: "Name it, with `subjectHash`, to approve or reject what the reviewer was shown.",
  }),
  subjectHash: Schema.String,
  requestedBy: Schema.String,
}).annotate({ identifier: "ApprovalRequest" });

export const PostSchema = Schema.Struct({
  id: Schema.String,
  status: PostStatusSchema,
  result: Schema.NullOr(PostResultSchema),
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When it goes or went out; null for a draft.",
  }),
  timeZone: Schema.NullOr(Schema.String),
  content: ContentSchema,
  targets: Schema.Array(TargetSchema),
  approval: Schema.NullOr(ApprovalRequestSchema).annotate({
    description: "The approval it waits for; null unless `pendingApproval`.",
  }),
  authorId: Schema.NullOr(Schema.String),
  revision: Schema.Int.annotate({
    description: "Raised each time the post gets a time or loses one.",
  }),
}).annotate({ identifier: "Post" });

export const CreatedPostSchema = Schema.Struct({
  ...PostSchema.fields,
  recyclingRuleId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Recycling rule id created inline with this post, when `recycling` was requested on creation.",
    }),
  ),
}).annotate({ identifier: "CreatedPost" });

export const PostItemSchema = Schema.Struct({
  id: Schema.String,
  status: PostStatusSchema,
  result: Schema.NullOr(PostResultSchema),
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
}).annotate({ identifier: "PostItem" });

export const PostPageSchema = pageOf(PostItemSchema, "PostPage");

export const ScheduleRequestSchema = Schema.Struct({ schedule: ScheduleSchema }).annotate({
  identifier: "SchedulePost",
});

export const DecisionSchema = Schema.Struct({
  requestId: Schema.String,
  subjectHash: Schema.String,
}).annotate({ identifier: "ApprovalDecision" });

export const ConfirmSchema = Schema.Struct({
  found: Schema.Boolean.annotate({ description: "Whether the post is live on the platform." }),
  platformPostId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  permalink: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
}).annotate({ identifier: "ConfirmTarget" });

export const LiveEditSchema = Schema.Struct({
  part: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
    description: "The part's place in the post, from 0.",
  }),
  text,
}).annotate({ identifier: "LiveEdit" });

export const CommentsEnabledSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description: "Whether comments are allowed on the published post.",
  }),
}).annotate({ identifier: "CommentsEnabled" });

export const TargetMetadataSchema = Schema.Struct({
  title: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: "New title (e.g. YouTube video title or Pinterest Pin title).",
    }),
  ),
  description: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(5000)).annotate({
      description: "New description (e.g. YouTube video description or Pinterest Pin description).",
    }),
  ),
  tags: Schema.Array(Schema.String.check(Schema.isMaxLength(100)))
    .check(Schema.isMaxLength(50))
    .annotate({ description: "Replacement tag list (YouTube)." })
    .pipe(Schema.optionalKey),
  categoryId: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(32)).annotate({
      description: "YouTube video category id (from `youtubeVideoCategories` lookup).",
    }),
  ),
  privacy: Schema.optionalKey(
    Schema.Literals(["public", "unlisted", "private"]).annotate({
      description: "Video visibility (YouTube).",
    }),
  ),
  playlistId: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(128)).annotate({
      description: "Playlist id to add the video to (YouTube).",
    }),
  ),
  madeForKids: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "Self-declared made-for-kids flag (YouTube)." }),
  ),
  embeddable: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Whether the video may be embedded on external sites (YouTube).",
    }),
  ),
  defaultLanguage: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(32)).annotate({
      description: "Default metadata language tag (YouTube).",
    }),
  ),
  boardId: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(64)).annotate({
      description: "Destination Pinterest board id.",
    }),
  ),
  boardSectionId: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(64)).annotate({
      description: "Destination Pinterest board section id.",
    }),
  ),
  link: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(2048)).annotate({
      description: "Destination URL on a Pinterest Pin.",
    }),
  ),
}).annotate({ identifier: "TargetMetadataUpdate" });

export const PostTagsSchema = Schema.Struct({
  tagIds: Schema.Array(Schema.String).check(Schema.isMaxLength(10)),
}).annotate({ identifier: "PostTags" });

export const ApprovalsSchema = Schema.Struct({
  approvals: Schema.Literals(["never", "contributorsAndApplications", "always"]).annotate({
    description: "Which posts wait for an approval before they get their time.",
  }),
}).annotate({ identifier: "ApprovalSettings" });

export const BulkImportSchema = Schema.Struct({
  csv: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maxImportLength)).annotate({
    description:
      "Full CSV text with columns `text`, `social_accounts`, `at`, and optional `media`, `time_zone`, `allow_duplicate`, `idempotency_key`. Up to 100 rows.",
  }),
  dryRun: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "When true, checks every row without creating posts or recording an import.",
    }),
  ),
  importKey: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)).annotate({
      description:
        "Optional explicit import idempotency key (defaults to `Idempotency-Key` header or a fresh key).",
    }),
  ),
}).annotate({ identifier: "BulkImport" });

export const CheckedImportRowSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("unreadable"),
    row: Schema.Int,
    problems: Schema.Array(
      Schema.Struct({ column: Schema.String, problem: Schema.Literals(["invalid", "missing"]) }),
    ),
    cellCount: Schema.NullOr(Schema.Struct({ expected: Schema.Int, found: Schema.Int })),
  }),
  Schema.Struct({
    status: Schema.Literal("checked"),
    row: Schema.Int,
    postId: Schema.String,
    sendable: Schema.Boolean,
    emptyParts: Schema.Array(Schema.Int),
    unknownSocialAccounts: Schema.Array(Schema.String),
    unknownMedia: Schema.Array(Schema.String),
    violations: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
    duplicates: Schema.Array(
      Schema.Struct({ socialAccountId: Schema.String, postId: Schema.String }),
    ),
    awaitsApproval: Schema.Boolean,
    repeats: Schema.NullOr(
      Schema.Struct({ earlier: Schema.Int, socialAccountIds: Schema.Array(Schema.String) }),
    ),
  }),
]).annotate({ identifier: "CheckedImportRow" });

export const BulkImportResultSchema = Schema.Union([
  Schema.Struct({
    dryRun: Schema.Literal(true),
    importId: Schema.String,
    rows: Schema.Array(CheckedImportRowSchema),
  }),
  Schema.Struct({
    dryRun: Schema.Literal(false),
    importId: Schema.String,
    rows: Schema.Int,
  }),
]).annotate({ identifier: "BulkImportResult" });

export const BulkImportRowOutcomeSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("sent"),
    row: Schema.Int,
    postId: Schema.String,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    row: Schema.Int,
    postId: Schema.String,
    rejection: Schema.Record(Schema.String, Schema.Unknown),
  }),
]).annotate({ identifier: "BulkImportRowOutcome" });

export const BulkImportProgressSchema = Schema.Struct({
  id: Schema.String,
  importKey: Schema.String,
  importedBy: Schema.String,
  acceptedAt: Schema.DateTimeUtc,
  rows: Schema.Int,
  done: Schema.Boolean,
  outcomes: Schema.Array(BulkImportRowOutcomeSchema),
}).annotate({ identifier: "BulkImportProgress" });

const postId = { postId: Schema.String };
const targetPath = { postId: Schema.String, targetId: Schema.String };
const found = [...workspaceErrors, PostNotFound];
const scheduling = [
  ScheduleInPast,
  SlotTaken,
  SlotNeedsTime,
  QueueNotFound,
  QueueHasNoRoom,
  PlanLimitReached,
  EmptyPart,
  UnknownSocialAccounts,
  UnknownMedia,
  ContentRejected,
];

const postsDocs = OpenApi.annotations({
  description:
    "Draft, schedule, publish, edit, unpublish and bulk-import posts across connected social accounts.",
  externalDocs: docsLink("/peal-api/posting", "Posting through the API"),
  override: tagLabel("Posts"),
});
const doc = (summary: string, description: string, page?: string) =>
  OpenApi.annotations({
    summary,
    description,
    ...(page === undefined ? {} : { externalDocs: docsLink(page, summary) }),
  });

export class PostsGroup extends HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: { ...pageQuery(maxPostPageSize), status: Schema.optionalKey(PostStatusSchema) },
      success: PostPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      doc(
        "List the posts",
        `Lists the workspace's posts, newest first, ${defaultPostPageSize} a page unless \`limit\` says otherwise, of one \`status\` or all. Read a post for its content and targets. Needs post:read.`,
        "/peal-api/posting#list",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: NewPostSchema,
      success: CreatedPostSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        DuplicateSocialAccount,
        DuplicatePost,
        ImportFailed,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        StorageFull,
        MediaRejected,
        PostNotRecyclable,
        RecyclingPlatformNotSupported,
        RecyclingEndsTooSoon,
        TooManyRecyclingRules,
        ...scheduling,
      ],
    }).annotateMerge(
      doc(
        "Create a post",
        "Writes a post for some of the workspace's social accounts, one target each. Parts may reference uploaded `media` ids or inline public HTTPS URLs (in `media` or `mediaUrls`), which Peal imports and probes transparently. With a `schedule` it gets its time at once (`now` sends it), or waits for an approval where the workspace holds posts; without, it is a draft. Pass `recycling` alongside `schedule` to start an evergreen recycling rule in the same request. Send an `Idempotency-Key`: a retry then makes one post. Needs post:create, post:schedule to give it a time or recycle, and media:upload when importing inline URLs.",
        "/peal-api/posting",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("bulkImport", "/bulk-import", {
      headers: commandHeaders,
      payload: BulkImportSchema,
      success: BulkImportResultSchema,
      error: [...workspaceErrors, ImportUnreadable, RowsUnreadable, RowsRepeat, ImportKeyReused],
    })
      .annotateMerge(
        doc(
          "Bulk import posts from CSV",
          "Imports up to 100 posts from a CSV file under an idempotency key (from `importKey` or `Idempotency-Key`). Set `dryRun: true` to validate every row and detect intra-file duplicates without creating anything. Otherwise, every row is scheduled in order and its outcome is reported at `GET /api/v1/posts/bulk-import/{importId}`. Needs post:create.",
        ),
      )
      .annotateMerge(
        notReplayed(
          "unguarded",
          "The import is known by its `importKey`, which the `Idempotency-Key` gives when the body has none.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("getBulkImport", "/bulk-import/:importId", {
      headers: workspaceHeaders,
      params: { importId: Schema.String },
      success: BulkImportProgressSchema,
      error: [...workspaceErrors, ImportNotFound],
    }).annotateMerge(
      doc(
        "Get bulk import progress",
        "Returns the status of a CSV bulk import and the per-row outcomes recorded so far (`sent` with `postId`, or `refused` with structured rejection details). `done` is true once every row has settled. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:postId", {
      headers: workspaceHeaders,
      params: postId,
      success: PostSchema,
      error: found,
    }).annotateMerge(
      doc(
        "Get a post",
        "Answers a post: what it says, its time, where it stands on each social account and what went live, and the approval it waits for. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("edit", "/:postId", {
      headers: commandHeaders,
      params: postId,
      payload: EditPostSchema,
      success: PostSchema,
      error: [
        ...found,
        IdempotencyKeyReused,
        InvalidTransition,
        DuplicateSocialAccount,
        DuplicatePost,
        ImportFailed,
        UnsupportedMediaType,
        MediaTooLarge,
        AltTextTooLong,
        StorageFull,
        MediaRejected,
        ...scheduling,
      ],
    }).annotateMerge(
      doc(
        "Edit a post",
        "Replaces what a draft, scheduled, or pending-approval post says and the social accounts (and optional per-target schedules) it goes to. Provide `schedule` to reschedule atomically (pass `queueId: null` to detach from a queue), `schedule: null` to unschedule back to draft, or omit `schedule` to keep the current schedule. Posts already publishing, finished, or cancelled are refused. Needs post:update, plus post:schedule when changing or keeping a schedule, and media:upload when importing inline URLs.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:postId", {
      headers: commandHeaders,
      params: postId,
      success: HttpApiSchema.NoContent,
      error: [...found, InvalidTransition, CallInFlight],
    }).annotateMerge(
      doc(
        "Delete a post",
        "Deletes a post from Peal only: what is live stays on the platforms. A post with a time is cancelled first. Needs post:delete.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("copy", "/:postId/copy", {
      headers: commandHeaders,
      params: postId,
      success: PostSchema,
      error: [...found, IdempotencyKeyReused],
    }).annotateMerge(
      doc(
        "Copy a post",
        "Makes a new draft from an existing post of the workspace, keeping its content, overrides, poll, and non-dropped social accounts with their options, without its schedule, approval, or tags. Send an `Idempotency-Key` so a retry makes one copy. Needs post:read and post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("schedule", "/:postId/schedule", {
      headers: commandHeaders,
      params: postId,
      payload: ScheduleRequestSchema,
      success: PostSchema,
      error: [...found, InvalidTransition, ...scheduling],
    }).annotateMerge(
      doc(
        "Schedule a post",
        "Gives a draft its time, or moves a post waiting for its time or for an approval: an instant, a wall-clock time, or a queue's next free time. Where the workspace holds posts, it waits for an approval instead. Needs post:schedule.",
        "/peal-api/posting/queues",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("send", "/:postId/send", {
      headers: commandHeaders,
      params: postId,
      success: PostSchema,
      error: [...found, InvalidTransition, ...scheduling],
    }).annotateMerge(
      doc(
        "Send a post now",
        "Sends a draft, or a post waiting for its time, now. Needs post:schedule.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("unschedule", "/:postId/unschedule", {
      headers: commandHeaders,
      params: postId,
      success: PostSchema,
      error: [...found, InvalidTransition],
    }).annotateMerge(
      doc(
        "Unschedule a post",
        "Takes a post that waits for its time, or for an approval, back to draft: nothing sends it. Needs post:schedule.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("cancel", "/:postId/cancel", {
      headers: commandHeaders,
      params: postId,
      success: PostSchema,
      error: [...found, InvalidTransition],
    }).annotateMerge(
      doc(
        "Cancel a post",
        "Cancels a draft, a post waiting for its time or an approval, or what of a publishing post has not gone out. A call already made to a platform still ends. Needs post:schedule.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("tag", "/:postId/tags", {
      headers: commandHeaders,
      params: postId,
      payload: PostTagsSchema,
      success: PostTagsSchema,
      error: [...found, TagNotFound, TooManyTags],
    }).annotateMerge(
      doc(
        "Tag a post",
        "Gives a post its tags, in place of those it had: 10 at most. An empty list takes them all off. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("tags", "/:postId/tags", {
      headers: workspaceHeaders,
      params: postId,
      success: PostTagsSchema,
      error: found,
    }).annotateMerge(doc("Get a post's tags", "Answers a post's tags, by id. Needs post:read.")),
  )
  .add(
    HttpApiEndpoint.post("retry", "/:postId/retry", {
      headers: commandHeaders,
      params: postId,
      success: PostSchema,
      error: [...found, InvalidTransition],
    }).annotateMerge(
      doc(
        "Retry all retryable failed targets",
        "Sends every retryable failed target of a post again in one call, each in a new round from the part after its last live part. Unconfirmed targets are never retried blindly: inspect them on the platform and confirm or retry each target individually. Refuses with InvalidTransition when no target is a retryable failure. Needs post:schedule.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("retryTarget", "/:postId/targets/:targetId/retry", {
      headers: commandHeaders,
      params: targetPath,
      success: PostSchema,
      error: [...found, TargetNotFound, InvalidTransition],
    }).annotateMerge(
      doc(
        "Retry a target",
        "Sends a failed or unconfirmed target again, now, from the part after the last one live. Check an unconfirmed one on the platform first: it may be live. Needs post:schedule.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("confirmTarget", "/:postId/targets/:targetId/confirm", {
      headers: commandHeaders,
      params: targetPath,
      payload: ConfirmSchema,
      success: PostSchema,
      error: [...found, TargetNotFound, InvalidTransition],
    }).annotateMerge(
      doc(
        "Confirm a target",
        "Records what you found on the platform for an unconfirmed target: live, or not there. The post's result is revised. Needs post:schedule.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("dropTarget", "/:postId/targets/:targetId", {
      headers: commandHeaders,
      params: targetPath,
      success: PostSchema,
      error: [...found, TargetNotFound, InvalidTransition, LastTargetLeft],
    }).annotateMerge(
      doc(
        "Take a social account off a post",
        "Takes one target off a post that waits for its time or an approval: it goes out on the others. The last one is refused: cancel the post instead. Needs post:schedule.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("editLive", "/:postId/targets/:targetId/edit", {
      headers: commandHeaders,
      params: targetPath,
      payload: LiveEditSchema,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable, ContentRejected],
    }).annotateMerge(
      doc(
        "Edit a live post",
        "Replaces the text of one part of a published post on one social account's platform, checked as scheduling checks it. The change goes out in the background: read the post to follow it. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("unpublish", "/:postId/targets/:targetId/unpublish", {
      headers: commandHeaders,
      params: targetPath,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable],
    }).annotateMerge(
      doc(
        "Delete a live post from a platform",
        "Deletes a published post from one social account's platform, every part of it, the last first. A failed removal may be asked again. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("pinTarget", "/:postId/targets/:targetId/pin", {
      headers: commandHeaders,
      params: targetPath,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable],
    }).annotateMerge(
      doc(
        "Pin a live post",
        "Pins a published post on one social account's platform where supported (Mastodon, Bluesky, Telegram, Slack). Runs through the durable change journal in the background: read the post to follow it. Platforms without pinning end the change with `notSupported`. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unpinTarget", "/:postId/targets/:targetId/pin", {
      headers: commandHeaders,
      params: targetPath,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable],
    }).annotateMerge(
      doc(
        "Unpin a live post",
        "Unpins a published post on one social account's platform where supported (Mastodon, Bluesky, Telegram, Slack). Runs through the durable change journal in the background: read the post to follow it. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("setCommentsEnabled", "/:postId/targets/:targetId/comments-enabled", {
      headers: commandHeaders,
      params: targetPath,
      payload: CommentsEnabledSchema,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable],
    }).annotateMerge(
      doc(
        "Toggle comments on a live post",
        "Enables or disables comments on a published post where supported (Instagram, Bluesky). Runs through the durable change journal in the background: read the post to follow it. Platforms without comment toggling end the change with `notSupported`. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.patch("updateTargetMetadata", "/:postId/targets/:targetId/metadata", {
      headers: commandHeaders,
      params: targetPath,
      payload: TargetMetadataSchema,
      success: PostSchema,
      error: [...found, TargetNotFound, NotChangeable],
    }).annotateMerge(
      doc(
        "Update live post metadata",
        "Updates platform metadata on a published post where supported (YouTube title, description, tags, category, visibility, playlist, made-for-kids, embeddable, language; Pinterest title, description, board, board section, link). Runs through the durable change journal in the background. Needs post:publish.",
        "/peal-api/posting#published",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("approve", "/:postId/approve", {
      headers: commandHeaders,
      params: postId,
      payload: DecisionSchema,
      success: PostSchema,
      error: [...found, ApprovalChanged, PlanLimitReached],
    }).annotateMerge(
      doc(
        "Approve a post",
        "Approves a post that waits for an approval, naming the request and the subject hash its `approval` gave. It gets its time, or goes back to draft if its time passed meanwhile. An API key approves only what a member asked for in person. Needs post:approve.",
        "/peal-creative/posts/review",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("reject", "/:postId/reject", {
      headers: commandHeaders,
      params: postId,
      payload: DecisionSchema,
      success: PostSchema,
      error: [...found, ApprovalChanged],
    }).annotateMerge(
      doc(
        "Send a post back for changes",
        "Sends a post that waits for an approval back to draft, naming the request and the subject hash its `approval` gave. Needs post:approve.",
        "/peal-creative/posts/review",
      ),
    ),
  )
  .annotateMerge(postsDocs)
  .prefix("/api/v1/posts") {}

export class ApprovalsGroup extends HttpApiGroup.make("approvals")
  .add(
    HttpApiEndpoint.get("get", "/", {
      headers: workspaceHeaders,
      success: ApprovalsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "Get the approval settings",
        "Answers which of the workspace's posts wait for an approval. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("set", "/", {
      headers: commandHeaders,
      payload: ApprovalsSchema,
      success: ApprovalsSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "Set the approval settings",
        "Sets which of the workspace's posts wait for an approval before they get their time: `never`, those of contributors and applications, or `always`. Posts already waiting keep waiting. Needs organization:update.",
      ),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description: "Workspace approval policy: which posts wait for review before publishing.",
      externalDocs: docsLink("/peal-creative/posts/review", "Approvals"),
      override: tagLabel("Approvals"),
    }),
  )
  .prefix("/api/v1/approval-settings") {}

/** The posts waiting for an approval, `/api/v1/approvals`. */
export class PendingApprovalsGroup extends HttpApiGroup.make("pendingApprovals")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: pageQuery(maxPostPageSize),
      success: PostPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      doc(
        "List the posts waiting for an approval",
        `Lists the workspace's posts waiting for an approval, newest first, ${defaultPostPageSize} a page unless \`limit\` says otherwise: the same as listing the posts with \`status=pendingApproval\`. Approve or reject each. Needs post:read.`,
        "/peal-creative/posts/review",
      ),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Posts currently waiting for an approval decision. Approve or reject each through the Posts endpoints.",
      externalDocs: docsLink("/peal-creative/posts/review", "Approvals"),
      override: tagLabel("Pending approvals"),
    }),
  )
  .prefix("/api/v1/approvals") {}
