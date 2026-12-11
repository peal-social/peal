import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  ContentRejected,
  IdempotencyKeyReused,
  LimitReached,
  NameInUse,
  OptionsWithoutSocialAccount,
  QueueHasNoRoom,
  QueueNotFound,
  SignatureNotFound,
  SocialAccountSetNotFound,
  TagNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

// What a workspace saves to write and file its posts: queues, tags,
// signatures and social account sets. Each is listed, read, created,
// replaced and removed by id. A workspace keeps at most 20 queues, 100
// tags, 50 signatures and 50 sets, so a list is one page.

const name = (maximum: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum)).annotate({
    description: `1 to ${maximum} characters, without spaces around them; the workspace's only one of this name, whatever its case.`,
  });

const doc = (summary: string, description: string) => OpenApi.annotations({ summary, description });
const organiseDocs = (label: string, description: string) =>
  OpenApi.annotations({
    description,
    externalDocs: docsLink("/peal-creative/posts/organise", "Organising posts"),
    override: tagLabel(label),
  });

export const WeekdaySchema = Schema.Literals([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);

export const QueueTimeSchema = Schema.Struct({
  day: WeekdaySchema,
  time: Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/u)).annotate({
    description: "`09:30`, on the queue's time zone's wall clock.",
  }),
}).annotate({ identifier: "QueueTime" });

export const WriteQueueSchema = Schema.Struct({
  name: name(60),
  week: Schema.Array(QueueTimeSchema).check(Schema.isMaxLength(100)).annotate({
    description: "The times of the week its posts go out at, each once, 100 at most.",
  }),
  timeZone: Schema.String,
  socialAccountIds: Schema.Array(Schema.String)
    .check(Schema.isMaxLength(50))
    .annotate({ description: "The social accounts it is for, each once, 50 at most." }),
  isDefault: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Make it the queue a post added to no queue in particular takes; the first queue is.",
    }),
  ),
}).annotate({ identifier: "WriteQueue" });

export const QueueSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  week: Schema.Array(QueueTimeSchema),
  timeZone: Schema.String,
  socialAccountIds: Schema.Array(Schema.String),
  isDefault: Schema.Boolean.annotate({
    description:
      'Whether this is the workspace\'s default queue, used when `{ type: "nextSlot" }` omits `queueId`.',
  }),
  held: Schema.Array(Schema.Struct({ at: Schema.DateTimeUtc, postId: Schema.String })).annotate({
    description: "The times posts hold from now on, one post a time.",
  }),
}).annotate({ identifier: "Queue" });

export const maxQueuePreviewCount = 100;
export const defaultQueuePreviewCount = 10;

export const QueueNextSlotSchema = Schema.Struct({
  queueId: Schema.String,
  at: Schema.DateTimeUtc.annotate({
    description: "The next available UTC instant; read-only and never locks the slot.",
  }),
  date: Schema.String.annotate({
    description: "The calendar date on the queue's wall clock (`YYYY-MM-DD`).",
  }),
  time: Schema.String.annotate({
    description: "The time of day on the queue's wall clock (`HH:MM`).",
  }),
  /** The weekday on the queue's wall clock. */
  day: WeekdaySchema,
  timeZone: Schema.String.annotate({ description: "The queue's IANA time zone." }),
}).annotate({ identifier: "QueueNextSlot" });

export const QueueSlotSchema = Schema.Struct({
  at: Schema.DateTimeUtc.annotate({ description: "The slot's UTC instant." }),
  date: Schema.String.annotate({
    description: "The calendar date on the queue's wall clock (`YYYY-MM-DD`).",
  }),
  time: Schema.String.annotate({
    description: "The time of day on the queue's wall clock (`HH:MM`).",
  }),
  /** The weekday on the queue's wall clock. */
  day: WeekdaySchema,
  status: Schema.Literals(["free", "occupied"]).annotate({
    description: "Whether a post currently holds this slot (`occupied`) or it is open (`free`).",
  }),
  postId: Schema.NullOr(Schema.String).annotate({
    description: "The post holding this slot when `status` is `occupied`; `null` when `free`.",
  }),
}).annotate({ identifier: "QueueSlot" });

export const QueuePreviewSchema = Schema.Struct({
  queueId: Schema.String,
  timeZone: Schema.String.annotate({ description: "The queue's IANA time zone." }),
  slots: Schema.Array(QueueSlotSchema).annotate({
    description:
      "Chronological timeline combining the next free slots and any occupied slots within that window.",
  }),
  free: Schema.Array(QueueSlotSchema).annotate({
    description: "The next free slots available on this queue, up to `count` within a year.",
  }),
  occupied: Schema.Array(QueueSlotSchema).annotate({
    description: "All currently occupied future slots held on this queue.",
  }),
}).annotate({ identifier: "QueuePreview" });

export const QueueReshuffleResultSchema = Schema.Struct({
  moved: Schema.Int.annotate({
    description: "How many waiting posts moved onto the queue's current weekly slots.",
  }),
  /** The queue after reshuffling. */
  queue: QueueSchema,
}).annotate({ identifier: "QueueReshuffleResult" });

export class QueuesGroup extends HttpApiGroup.make("queues")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(QueueSchema) }).annotate({
        identifier: "QueueList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List the queues",
        "Lists the workspace's queues, oldest first: all of them, in one page. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: WriteQueueSchema,
      success: QueueSchema,
      error: [...workspaceErrors, IdempotencyKeyReused, NameInUse, LimitReached],
    }).annotateMerge(
      doc(
        "Create a queue",
        "Saves a queue: the times of the week its posts go out at, in a time zone, for some social accounts. A post scheduled at its `nextSlot` takes its next free time. A workspace keeps 20. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:queueId", {
      headers: workspaceHeaders,
      params: { queueId: Schema.String },
      success: QueueSchema,
      error: [...workspaceErrors, QueueNotFound],
    }).annotateMerge(doc("Get a queue", "Answers one queue. Needs post:read.")),
  )
  .add(
    HttpApiEndpoint.put("replace", "/:queueId", {
      headers: commandHeaders,
      params: { queueId: Schema.String },
      payload: WriteQueueSchema,
      success: QueueSchema,
      error: [...workspaceErrors, QueueNotFound, NameInUse],
    }).annotateMerge(
      doc(
        "Replace a queue",
        "Replaces what a queue holds. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:queueId", {
      headers: commandHeaders,
      params: { queueId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, QueueNotFound],
    }).annotateMerge(
      doc(
        "Remove a queue",
        "Removes a queue. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("nextSlot", "/:queueId/next-slot", {
      headers: workspaceHeaders,
      params: { queueId: Schema.String },
      success: QueueNextSlotSchema,
      error: [...workspaceErrors, QueueNotFound, QueueHasNoRoom],
    }).annotateMerge(
      doc(
        "Get a queue's next available slot",
        "Answers the next free UTC instant and wall-clock date/time in the queue's time zone without locking the slot. Fails with `queue_has_no_room` if the queue has no weekly times or every slot within a year is held. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("preview", "/:queueId/preview", {
      headers: workspaceHeaders,
      params: { queueId: Schema.String },
      query: {
        count: Schema.optionalKey(
          Schema.FiniteFromString.pipe(
            Schema.decodeTo(
              Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxQueuePreviewCount })),
            ),
          ).annotate({
            description: `How many upcoming free slots to return, 1 to ${maxQueuePreviewCount}; defaults to ${defaultQueuePreviewCount}.`,
          }),
        ),
      },
      success: QueuePreviewSchema,
      error: [...workspaceErrors, QueueNotFound],
    }).annotateMerge(
      doc(
        "Preview upcoming queue slots",
        `Lists the next \`count\` free slots (default ${defaultQueuePreviewCount}, up to ${maxQueuePreviewCount}) and currently occupied future slots from the queue's timetable in its time zone, without locking any slot. Needs post:read.`,
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("reshuffle", "/:queueId/reshuffle", {
      headers: commandHeaders,
      params: { queueId: Schema.String },
      success: QueueReshuffleResultSchema,
      error: [...workspaceErrors, QueueNotFound, QueueHasNoRoom],
    }).annotateMerge(
      doc(
        "Reshuffle a queue",
        "Moves the queue's waiting posts (scheduled or pending approval) onto its current weekly timetable from now on, preserving their order; posts already on their target slot stay put. Answers how many posts moved and the updated queue. Needs post:schedule.",
      ),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Weekly time-slot schedules that automatically pick the next free publishing time for queued posts.",
      externalDocs: docsLink("/peal-api/posting/queues", "Queues"),
      override: tagLabel("Queues"),
    }),
  )
  .prefix("/api/v1/queues") {}

export const TagColourSchema = Schema.Literals([
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
]).annotate({
  identifier: "TagColour",
});

export const WriteTagSchema = Schema.Struct({ name: name(40), colour: TagColourSchema }).annotate({
  identifier: "WriteTag",
});

export const TagSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  colour: TagColourSchema,
}).annotate({
  identifier: "Tag",
});

export class TagsGroup extends HttpApiGroup.make("tags")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(TagSchema) }).annotate({
        identifier: "TagList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List the tags",
        "Lists the workspace's tags, oldest first: all of them, in one page. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: WriteTagSchema,
      success: TagSchema,
      error: [...workspaceErrors, IdempotencyKeyReused, NameInUse, LimitReached],
    }).annotateMerge(
      doc(
        "Create a tag",
        "Saves a tag: a name and a colour to label posts with. A workspace keeps 100. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:tagId", {
      headers: workspaceHeaders,
      params: { tagId: Schema.String },
      success: TagSchema,
      error: [...workspaceErrors, TagNotFound],
    }).annotateMerge(doc("Get a tag", "Answers one tag. Needs post:read.")),
  )
  .add(
    HttpApiEndpoint.put("replace", "/:tagId", {
      headers: commandHeaders,
      params: { tagId: Schema.String },
      payload: WriteTagSchema,
      success: TagSchema,
      error: [...workspaceErrors, TagNotFound, NameInUse],
    }).annotateMerge(
      doc(
        "Replace a tag",
        "Replaces what a tag holds. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:tagId", {
      headers: commandHeaders,
      params: { tagId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, TagNotFound],
    }).annotateMerge(
      doc(
        "Remove a tag",
        "Removes a tag. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .annotateMerge(
    organiseDocs(
      "Tags",
      "Labels attached to posts to group campaigns, filter the calendar, and break down analytics.",
    ),
  )
  .prefix("/api/v1/tags") {}

export const SignatureScopeSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("workspace") }),
  Schema.Struct({ type: Schema.Literal("platform"), platform: Schema.String }),
  Schema.Struct({ type: Schema.Literal("socialAccount"), socialAccountId: Schema.String }),
]).annotate({ identifier: "SignatureScope", description: "What a signature is meant for." });

export const WriteSignatureSchema = Schema.Struct({
  name: name(60),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
    description: "1 to 2,000 characters, without spaces around them.",
  }),
  scope: SignatureScopeSchema,
  isDefault: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Make it its scope's default, added to new posts that ask for defaults.",
    }),
  ),
}).annotate({ identifier: "WriteSignature" });

export const SignatureSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  text: Schema.String,
  scope: SignatureScopeSchema,
}).annotate({ identifier: "Signature" });

export class SignaturesGroup extends HttpApiGroup.make("signatures")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(SignatureSchema) }).annotate({
        identifier: "SignatureList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List the signatures",
        "Lists the workspace's signatures, oldest first: all of them, in one page. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: WriteSignatureSchema,
      success: SignatureSchema,
      error: [...workspaceErrors, IdempotencyKeyReused, NameInUse, LimitReached],
    }).annotateMerge(
      doc(
        "Create a signature",
        "Saves a signature: text to end posts with, for the whole workspace, one platform or one social account. A workspace keeps 50. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:signatureId", {
      headers: workspaceHeaders,
      params: { signatureId: Schema.String },
      success: SignatureSchema,
      error: [...workspaceErrors, SignatureNotFound],
    }).annotateMerge(doc("Get a signature", "Answers one signature. Needs post:read.")),
  )
  .add(
    HttpApiEndpoint.put("replace", "/:signatureId", {
      headers: commandHeaders,
      params: { signatureId: Schema.String },
      payload: WriteSignatureSchema,
      success: SignatureSchema,
      error: [...workspaceErrors, SignatureNotFound, NameInUse],
    }).annotateMerge(
      doc(
        "Replace a signature",
        "Replaces what a signature holds. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:signatureId", {
      headers: commandHeaders,
      params: { signatureId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, SignatureNotFound],
    }).annotateMerge(
      doc(
        "Remove a signature",
        "Removes a signature. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .annotateMerge(
    organiseDocs(
      "Signatures",
      "Reusable closing lines, hashtag blocks or disclaimers you can append to posts.",
    ),
  )
  .prefix("/api/v1/signatures") {}

export const WriteSocialAccountSetSchema = Schema.Struct({
  name: name(60),
  socialAccountIds: Schema.Array(Schema.String)
    .check(Schema.isMinLength(1), Schema.isMaxLength(50))
    .annotate({ description: "1 to 50 of the workspace's social accounts, each once." }),
  options: Schema.optionalKey(
    Schema.Array(Schema.Struct({ socialAccountId: Schema.String, options: TargetOptionsSchema }))
      .check(Schema.isMaxLength(50))
      .annotate({ description: "The options posts take on some of them; they may name no file." }),
  ),
}).annotate({ identifier: "WriteSocialAccountSet" });

export const SocialAccountSetSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  socialAccountIds: Schema.Array(Schema.String),
  options: Schema.Array(
    Schema.Struct({ socialAccountId: Schema.String, options: TargetOptionsSchema }),
  ),
}).annotate({ identifier: "SocialAccountSet" });

export class SocialAccountSetsGroup extends HttpApiGroup.make("socialAccountSets")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: Schema.Struct({ items: Schema.Array(SocialAccountSetSchema) }).annotate({
        identifier: "SocialAccountSetList",
      }),
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List the social account sets",
        "Lists the workspace's social account sets, oldest first: all of them, in one page. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: WriteSocialAccountSetSchema,
      success: SocialAccountSetSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        NameInUse,
        LimitReached,
        OptionsWithoutSocialAccount,
        ContentRejected,
      ],
    }).annotateMerge(
      doc(
        "Create a social account set",
        "Saves a social account set: 1 to 50 of the workspace's social accounts under a name, with the options posts take on some of them. A workspace keeps 50. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:socialAccountSetId", {
      headers: workspaceHeaders,
      params: { socialAccountSetId: Schema.String },
      success: SocialAccountSetSchema,
      error: [...workspaceErrors, SocialAccountSetNotFound],
    }).annotateMerge(
      doc("Get a social account set", "Answers one social account set. Needs post:read."),
    ),
  )
  .add(
    HttpApiEndpoint.put("replace", "/:socialAccountSetId", {
      headers: commandHeaders,
      params: { socialAccountSetId: Schema.String },
      payload: WriteSocialAccountSetSchema,
      success: SocialAccountSetSchema,
      error: [
        ...workspaceErrors,
        SocialAccountSetNotFound,
        NameInUse,
        OptionsWithoutSocialAccount,
        ContentRejected,
      ],
    }).annotateMerge(
      doc(
        "Replace a social account set",
        "Replaces what a social account set holds. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:socialAccountSetId", {
      headers: commandHeaders,
      params: { socialAccountSetId: Schema.String },
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, SocialAccountSetNotFound],
    }).annotateMerge(
      doc(
        "Remove a social account set",
        "Removes a social account set. Posts it already served keep what they took. Needs post:update.",
      ),
    ),
  )
  .annotateMerge(
    organiseDocs(
      "Social account sets",
      "Named groups of connected accounts you can target together when scheduling posts.",
    ),
  )
  .prefix("/api/v1/social-account-sets") {}
