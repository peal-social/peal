import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink } from "./docs-link.ts";
import {
  commandHeaders,
  ContentRejected,
  IdempotencyKeyReused,
  LimitReached,
  NameInUse,
  OptionsWithoutSocialAccount,
  QueueNotFound,
  SignatureNotFound,
  SocialAccountSetNotFound,
  TagNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { TargetOptionsSchema } from "./PostsGroup.ts";

// What a workspace saves to write and file its posts: queues, tags,
// signatures and social account sets. Each is listed, read, created,
// replaced and removed by id. A workspace keeps at most 20 queues, 100
// tags, 50 signatures and 50 sets, so a list is one page.

const name = (maximum: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum)).annotate({
    description: `1 to ${maximum} characters, without spaces around them; the workspace's only one of this name, whatever its case.`,
  });

const doc = (summary: string, description: string) => OpenApi.annotations({ summary, description });
const organiseDocs = OpenApi.annotations({
  externalDocs: docsLink("/guides/posts/organise", "Organising posts"),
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
  /** `09:30`, on the queue's time zone's wall clock. */
  time: Schema.String.check(Schema.isPattern(/^\d{2}:\d{2}$/u)),
}).annotate({ identifier: "QueueTime" });

export const WriteQueueSchema = Schema.Struct({
  name: name(60),
  /** The times of the week its posts go out at, each once, 100 at most. */
  week: Schema.Array(QueueTimeSchema).check(Schema.isMaxLength(100)),
  timeZone: Schema.String,
  /** The social accounts it is for, each once, 50 at most. */
  socialAccountIds: Schema.Array(Schema.String).check(Schema.isMaxLength(50)),
  /** Make it the queue a post added to no queue in particular takes; the first queue is. */
  isDefault: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "WriteQueue" });

export const QueueSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  week: Schema.Array(QueueTimeSchema),
  timeZone: Schema.String,
  socialAccountIds: Schema.Array(Schema.String),
  /** The times posts hold from now on, one post a time. */
  held: Schema.Array(Schema.Struct({ at: Schema.DateTimeUtc, postId: Schema.String })),
}).annotate({ identifier: "Queue" });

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
  .annotateMerge(
    OpenApi.annotations({ externalDocs: docsLink("/developers/posting/queues", "Queues") }),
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
  .annotateMerge(organiseDocs)
  .prefix("/api/v1/tags") {}

export const SignatureScopeSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("workspace") }),
  Schema.Struct({ type: Schema.Literal("platform"), platform: Schema.String }),
  Schema.Struct({ type: Schema.Literal("socialAccount"), socialAccountId: Schema.String }),
]).annotate({ identifier: "SignatureScope", description: "What a signature is meant for." });

export const WriteSignatureSchema = Schema.Struct({
  name: name(60),
  /** 1 to 2,000 characters, without spaces around them. */
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  scope: SignatureScopeSchema,
  /** Make it its scope's default, added to new posts that ask for defaults. */
  isDefault: Schema.optionalKey(Schema.Boolean),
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
  .annotateMerge(organiseDocs)
  .prefix("/api/v1/signatures") {}

export const WriteSocialAccountSetSchema = Schema.Struct({
  name: name(60),
  /** 1 to 50 of the workspace's social accounts, each once. */
  socialAccountIds: Schema.Array(Schema.String).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(50),
  ),
  /** The options posts take on some of them; they may name no file. */
  options: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ socialAccountId: Schema.String, options: TargetOptionsSchema }),
    ).check(Schema.isMaxLength(50)),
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
  .annotateMerge(organiseDocs)
  .prefix("/api/v1/social-account-sets") {}
