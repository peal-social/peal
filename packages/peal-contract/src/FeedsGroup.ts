import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { TargetOptionsSchema } from "peal-domain-shared/TargetOptions";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  FeedAddressRefused,
  FeedNotFound,
  FeedReadsLimited,
  FeedTemplateInvalid,
  IdempotencyKeyReused,
  TooManyFeeds,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

// Automated web feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1) under `/api/v1/feeds`:
// poll feeds hourly and turn newly appearing items into drafts or queued posts.

export const FeedModeInputSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("draft") }),
  Schema.Struct({
    type: Schema.Literal("queue"),
    queueId: Schema.String.pipe(
      Schema.NullOr,
      Schema.annotate({
        description:
          "Queue id whose next free slot is used; omit or pass `null` to use the workspace's default queue.",
      }),
      Schema.optionalKey,
    ),
  }),
]).annotate({ identifier: "FeedModeInput" });

export const FeedModeSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("draft") }),
  Schema.Struct({
    type: Schema.Literal("queue"),
    queueId: Schema.NullOr(Schema.String),
  }),
]).annotate({ identifier: "FeedMode" });

export const FeedSocialAccountSchema = Schema.Struct({
  socialAccountId: Schema.String,
  /** Platform-specific options applied to every post created from this feed on this social account. */
  options: Schema.optionalKey(TargetOptionsSchema),
}).annotate({ identifier: "FeedSocialAccount" });

export const FeedStatusSchema = Schema.Literals(["active", "paused", "stopped"]).annotate({
  identifier: "FeedStatus",
});

export const FeedStopReasonSchema = Schema.Literals([
  "unreachable",
  "notAFeed",
  "gone",
  "starterGone",
  "queueGone",
]).annotate({ identifier: "FeedStopReason" });

export const FeedReadFailureSchema = Schema.Literals([
  "timeout",
  "rateLimited",
  "serverError",
  "notFound",
  "gone",
  "notAFeed",
  "tooLarge",
  "refused",
  "unreachable",
]).annotate({ identifier: "FeedReadFailure" });

export const FeedSchema = Schema.Struct({
  id: Schema.String,
  address: Schema.String.annotate({ description: "HTTPS address of the RSS, Atom, or JSON Feed." }),
  title: Schema.NullOr(Schema.String).annotate({
    description: "Feed title reported by the most recent read; `null` until read.",
  }),
  mode: FeedModeSchema,
  socialAccounts: Schema.Array(FeedSocialAccountSchema),
  template: Schema.String.annotate({
    description: "Post template using `{title}`, `{link}`, and `{summary}` placeholders.",
  }),
  status: FeedStatusSchema,
  stopReason: Schema.NullOr(FeedStopReasonSchema).annotate({
    description: "Why the feed stopped; `null` unless `status` is `stopped`.",
  }),
  pausedAt: Schema.NullOr(Schema.DateTimeUtc),
  stoppedAt: Schema.NullOr(Schema.DateTimeUtc),
  since: Schema.DateTimeUtc.annotate({
    description: "Only items published on or after this instant become posts.",
  }),
  baseline: Schema.Boolean.annotate({
    description:
      "True until the first baseline read finishes (existing items are recorded without creating posts).",
  }),
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "Next scheduled poll instant; `null` while paused or stopped.",
  }),
  reads: Schema.Int,
  failingSince: Schema.NullOr(Schema.DateTimeUtc),
  lastFailure: Schema.NullOr(FeedReadFailureSchema),
  madeToday: Schema.Int.annotate({
    description: "Posts created from this feed on the current UTC day (capped at 12/day, 3/read).",
  }),
}).annotate({ identifier: "Feed" });

export const FeedListSchema = Schema.Struct({
  items: Schema.Array(FeedSchema),
}).annotate({ identifier: "FeedList" });

export const FeedItemOutcomeSchema = Schema.Literals([
  "made",
  "heldBack",
  "skipped",
  "claimed",
  "abandoned",
]).annotate({ identifier: "FeedItemOutcome" });

export const FeedItemReasonSchema = Schema.Literals([
  "existing",
  "tooMany",
  "empty",
  "contentRejected",
  "planLimit",
  "queueFull",
  "noSocialAccounts",
  "duplicate",
  "queueGone",
  "starterGone",
]).annotate({ identifier: "FeedItemReason" });

export const FeedItemSchema = Schema.Struct({
  digest: Schema.String,
  title: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  outcome: Schema.NullOr(FeedItemOutcomeSchema),
  reason: Schema.NullOr(FeedItemReasonSchema),
  postId: Schema.NullOr(Schema.String),
}).annotate({ identifier: "FeedItem" });

export const FeedItemsSchema = Schema.Struct({
  items: Schema.Array(FeedItemSchema),
}).annotate({ identifier: "FeedItems" });

export const PreviewFeedRequestSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: "Public HTTPS URL of the RSS, Atom, or JSON Feed to inspect.",
  }),
  template: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description: "Optional template to render items with; defaults to `{title}\\n\\n{link}`.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "PreviewFeedRequest" });

export const PreviewFeedItemSchema = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  link: Schema.NullOr(Schema.String),
  publishedAt: Schema.NullOr(Schema.DateTimeUtc),
  text: Schema.NullOr(Schema.String).annotate({
    description:
      "Rendered post text from the template, or `null` if the template produced empty or oversized text.",
  }),
}).annotate({ identifier: "PreviewFeedItem" });

export const PreviewFeedResponseSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    title: Schema.NullOr(Schema.String),
    items: Schema.Array(PreviewFeedItemSchema),
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    failure: FeedReadFailureSchema,
  }),
]).annotate({ identifier: "PreviewFeedResponse" });

export const CreateFeedSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: "Public HTTPS URL of the RSS 2.0, Atom 1.0, or JSON Feed 1.1 document.",
  }),
  mode: FeedModeInputSchema,
  socialAccounts: Schema.Array(FeedSocialAccountSchema).annotate({
    description: "One to 50 distinct social accounts that receive posts made from this feed.",
  }),
  template: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Optional template using `{title}`, `{link}`, and `{summary}`; defaults to `{title}\\n\\n{link}`.",
    }),
  ),
}).annotate({ identifier: "CreateFeed" });

export const UpdateFeedSchema = Schema.Struct({
  mode: FeedModeInputSchema,
  socialAccounts: Schema.Array(FeedSocialAccountSchema),
  template: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "UpdateFeed" });

export const MoveFeedSchema = Schema.Struct({
  address: Schema.String.annotate({
    description: "New public HTTPS URL to read this feed from (triggers a fresh baseline read).",
  }),
}).annotate({ identifier: "MoveFeed" });

const feedId = { feedId: Schema.String };

const doc = (summary: string, description: string) => OpenApi.annotations({ summary, description });

export class FeedsGroup extends HttpApiGroup.make("feeds")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      success: FeedListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List feeds",
        "Lists all automated RSS, Atom, and JSON feeds followed by the workspace. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateFeedSchema,
      success: FeedSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        FeedAddressRefused,
        FeedTemplateInvalid,
        TooManyFeeds,
        FeedReadsLimited,
      ],
    }).annotateMerge(
      doc(
        "Follow a feed",
        "Follows an RSS 2.0, Atom 1.0, or JSON Feed 1.1 at a public HTTPS address. The first read establishes a baseline without creating posts; subsequent hourly reads turn newly appearing items into drafts or queued posts (up to 3 per read and 12 per UTC day). Needs post:create, and post:schedule when mode is `queue`.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("preview", "/preview", {
      headers: commandHeaders,
      payload: PreviewFeedRequestSchema,
      success: PreviewFeedResponseSchema,
      error: [...workspaceErrors, FeedAddressRefused, FeedTemplateInvalid],
    }).annotateMerge(
      doc(
        "Preview a feed",
        "Fetches a feed address once and renders its 5 newest items using the given template (or the default `{title}\\n\\n{link}` template) without following the feed or creating posts. Needs post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:feedId", {
      headers: workspaceHeaders,
      params: feedId,
      success: FeedSchema,
      error: [...workspaceErrors, FeedNotFound],
    }).annotateMerge(
      doc(
        "Get a feed",
        "Reads one feed's configuration, polling status, failure state, and next scheduled read time. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("update", "/:feedId", {
      headers: commandHeaders,
      params: feedId,
      payload: UpdateFeedSchema,
      success: FeedSchema,
      error: [...workspaceErrors, FeedNotFound, FeedTemplateInvalid],
    }).annotateMerge(
      doc(
        "Update a feed",
        "Updates a feed's mode (`draft` or `queue`), target social accounts, and template from the next read onward. Already created posts are unchanged. Needs post:create, and post:schedule when mode is `queue`.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("move", "/:feedId/move", {
      headers: commandHeaders,
      params: feedId,
      payload: MoveFeedSchema,
      success: FeedSchema,
      error: [...workspaceErrors, FeedNotFound, FeedAddressRefused, FeedReadsLimited],
    }).annotateMerge(
      doc(
        "Move a feed to a new address",
        "Changes the HTTPS address a feed is polled from and runs a fresh baseline read so existing items at the new address are not turned into posts. Needs post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:feedId/pause", {
      headers: commandHeaders,
      params: feedId,
      success: FeedSchema,
      error: [...workspaceErrors, FeedNotFound],
    }).annotateMerge(
      doc("Pause a feed", "Pauses polling for a feed until resumed. Needs post:create."),
    ),
  )
  .add(
    HttpApiEndpoint.post("resume", "/:feedId/resume", {
      headers: commandHeaders,
      params: feedId,
      success: FeedSchema,
      error: [...workspaceErrors, FeedNotFound, FeedReadsLimited],
    }).annotateMerge(
      doc(
        "Resume a feed",
        "Resumes a paused or stopped feed with a fresh baseline read. If the original starter left the workspace, the caller takes over as starter. Needs post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:feedId", {
      headers: commandHeaders,
      params: feedId,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, FeedNotFound],
    }).annotateMerge(
      doc(
        "Remove a feed",
        "Stops following a feed and removes it from the workspace. Posts already created from it stay intact. Needs post:create.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("items", "/:feedId/items", {
      headers: workspaceHeaders,
      params: feedId,
      success: FeedItemsSchema,
      error: [...workspaceErrors, FeedNotFound],
    }).annotateMerge(
      doc(
        "List a feed's recent items",
        "Returns up to 50 newest items encountered by the feed and what became of each (`made`, `heldBack`, `skipped`, `claimed`, or `abandoned`), with reason and created `postId`. Needs post:read.",
      ),
    ),
  )
  .prefix("/api/v1/feeds")
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Automated RSS, Atom, and JSON feeds that poll public HTTPS URLs and turn newly appearing items into drafts or queued posts.",
      externalDocs: docsLink("/peal-creative/posts", "Automated feeds"),
      override: tagLabel("Feeds"),
    }),
  ) {}
