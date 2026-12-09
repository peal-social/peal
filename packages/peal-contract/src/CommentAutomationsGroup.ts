import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AutomationExists,
  AutomationNotFound,
  AutomationNotPossible,
  AutomationOver,
  commandHeaders,
  DmNotSupported,
  IdempotencyKeyReused,
  InvalidAutomationAction,
  InvalidKeywords,
  ReplyEmpty,
  ReplyTooLong,
  SocialAccountNotFound,
  TooManyAutomations,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

// Comment automations API, `/api/v1/comment-automations`: create, list, inspect,
// update, pause, resume, delete, and read execution & miss logs for keyword
// rules that send automated DMs and/or public comment replies.

export const CommentAutomationMatchModeSchema = Schema.Literals([
  "contains",
  "word",
  "exact",
]).annotate({
  identifier: "CommentAutomationMatchMode",
  description:
    "How keywords match comment text: `word` (whole word/phrase boundaries, default), `contains` (substring), or `exact` (entire trimmed comment).",
});

export const CommentAutomationPublicReplyPolicySchema = Schema.Literals([
  "after_dm",
  "always",
  "never",
]).annotate({
  identifier: "CommentAutomationPublicReplyPolicy",
  description:
    "When to post a public comment reply alongside an automated DM: `after_dm` (only after the DM succeeds), `always` (immediately), or `never` (DM only).",
});

export const CommentAutomationRepeatPolicySchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("once"),
  }),
  Schema.Struct({
    type: Schema.Literal("cooldown"),
    hours: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8760 })).annotate({
      description: "Minimum hours before answering the same commenter again (1 to 8760).",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("always"),
  }),
]).annotate({
  identifier: "CommentAutomationRepeatPolicy",
  description:
    "How often one commenter may trigger this rule: `once` (default), `cooldown` (with `hours`), or `always`.",
});

export const CommentAutomationAudienceSchema = Schema.Literals(["all", "followers_only"]).annotate({
  identifier: "CommentAutomationAudience",
  description:
    "Audience filter: `all` (everyone, default) or `followers_only` (Instagram live follower gate).",
});

export const CommentAutomationSideEffectSchema = Schema.Literals(["like", "hide"]).annotate({
  identifier: "CommentAutomationSideEffect",
  description:
    "Optional side-effect action performed on the triggering comment (`like` or `hide`).",
});

export const CommentAutomationTriggerSchema = Schema.Literals([
  "comment",
  "story_reply",
  "story_mention",
  "live_comment",
]).annotate({
  identifier: "CommentAutomationTrigger",
  description:
    "Trigger event that fires the automation: `comment` (default, all supported platforms), `story_reply` (Instagram only), `story_mention` (Instagram only), or `live_comment` (Instagram only).",
});

export const CommentAutomationDmButtonSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("url"),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20)).annotate({
      description: "Button label (1 to 20 characters).",
    }),
    url: Schema.String.check(Schema.isMinLength(1)).annotate({
      description: "Destination HTTP(S) URL opened when tapped.",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("postback"),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20)).annotate({
      description: "Button label (1 to 20 characters).",
    }),
    payload: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000)).annotate({
      description: "Postback payload string (1 to 1000 characters).",
    }),
  }),
]).annotate({
  identifier: "CommentAutomationDmButton",
  description: "Interactive URL or postback button attached to an automated DM (up to 3).",
});

export const CommentAutomationDmQuickReplySchema = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20)).annotate({
    description: "Quick-reply chip label (1 to 20 characters).",
  }),
  payload: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000)).annotate({
    description: "Quick-reply payload string (1 to 1000 characters).",
  }),
}).annotate({
  identifier: "CommentAutomationDmQuickReply",
  description: "Quick-reply chip attached to an automated DM (up to 13).",
});

export const CommentAutomationDmCardSchema = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
    description: "Card title (1 to 80 characters); supports template interpolation.",
  }),
  subtitle: Schema.NullOr(Schema.String.check(Schema.isMaxLength(80)))
    .annotate({
      description: "Optional card subtitle (up to 80 characters); supports template interpolation.",
    })
    .pipe(Schema.optionalKey),
  imageUrl: Schema.NullOr(Schema.String)
    .annotate({ description: "Optional card image HTTP(S) URL." })
    .pipe(Schema.optionalKey),
  defaultUrl: Schema.NullOr(Schema.String)
    .annotate({ description: "Optional default tap HTTP(S) URL for the card." })
    .pipe(Schema.optionalKey),
  buttons: CommentAutomationDmButtonSchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMaxLength(3)),
    Schema.annotate({ description: "Optional card buttons (up to 3)." }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CommentAutomationDmCard",
  description: "Generic template card element attached to an automated DM (up to 10).",
});

export const CommentAutomationDmActionSchema = Schema.Struct({
  message: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)).annotate({
    description:
      "Direct message template sent via Meta private reply; supports `{{first_name}}`, `{{name}}`, `{{username}}`.",
  }),
  buttons: CommentAutomationDmButtonSchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMaxLength(3)),
    Schema.annotate({
      description: "Optional interactive buttons (up to 3; mutually exclusive with `cards`).",
    }),
    Schema.optionalKey,
  ),
  quickReplies: CommentAutomationDmQuickReplySchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMaxLength(13)),
    Schema.annotate({ description: "Optional quick-reply chips (up to 13)." }),
    Schema.optionalKey,
  ),
  cards: CommentAutomationDmCardSchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMaxLength(10)),
    Schema.annotate({
      description:
        "Optional generic template carousel cards (up to 10; mutually exclusive with `buttons`).",
    }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CommentAutomationDmAction",
  description:
    "Automated DM payload with optional rich buttons, quick replies, or cards (Instagram and Facebook only).",
});

export const CommentAutomationReplyActionSchema = Schema.Struct({
  variations: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(5000)))
    .check(Schema.isMinLength(1), Schema.isMaxLength(20))
    .annotate({
      description:
        "One to twenty reply variations chosen deterministically per comment; supports `{{first_name}}`, `{{name}}`, `{{username}}`.",
    }),
}).annotate({
  identifier: "CommentAutomationReplyAction",
  description: "Public comment reply variations to post under matching comments.",
});

export const CommentAutomationScopeSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("post"),
    postId: Schema.String.annotate({ description: "Peal post id covered by this automation." }),
  }),
  Schema.Struct({
    type: Schema.Literal("platform_post"),
    socialAccountId: Schema.String.annotate({
      description: "Connected social account id owning the external post.",
    }),
    platformPostId: Schema.String.annotate({
      description:
        "Platform-native post/media identifier (e.g. Instagram media ID or Facebook post ID).",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("social_account"),
    socialAccountId: Schema.String.annotate({
      description: "Connected social account id covered across all of its posts.",
    }),
  }),
]).annotate({
  identifier: "CommentAutomationScope",
  description:
    "Where this automation listens for comments: one Peal post, one external platform post (takes precedence over account-wide rules), or every post on a social account.",
});

export const CommentAutomationStatusSchema = Schema.Literals([
  "active",
  "paused",
  "ended",
]).annotate({
  identifier: "CommentAutomationStatus",
  description: "Lifecycle status of a comment automation: `active`, `paused`, or `ended`.",
});

export const AutomationLinkClicksSchema = Schema.Struct({
  code: Schema.String.annotate({
    description: "Short link code detected inside the automation's DM or reply templates.",
  }),
  shortUrl: Schema.NullOr(Schema.String).annotate({
    description:
      "Full short link URL when the server has a short-link domain configured; null otherwise.",
  }),
  clicks: Schema.Int.annotate({
    description: "Cumulative clicks recorded on this short link across all days.",
  }),
}).annotate({
  identifier: "AutomationLinkClicks",
  description: "Click-tracking summary for a Peal short link referenced by a comment automation.",
});

export const CommentAutomationSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Unique identifier of the comment automation." }),
  status: CommentAutomationStatusSchema.annotateKey({
    description: "Whether this automation is `active`, `paused`, or `ended`.",
  }),
  scope: CommentAutomationScopeSchema.annotateKey({
    description: "The post or social account covered by this automation.",
  }),
  keywords: Schema.Array(Schema.String).annotate({
    description:
      "Normalized keywords that trigger this automation; empty array means catch-all (matches every comment).",
  }),
  matchMode: CommentAutomationMatchModeSchema.annotateKey({
    description: "Keyword matching mode (`contains`, `word`, or `exact`).",
  }),
  dm: Schema.NullOr(CommentAutomationDmActionSchema).annotate({
    description: "Automated DM action when configured; null for public-reply-only rules.",
  }),
  commentReply: Schema.NullOr(CommentAutomationReplyActionSchema).annotate({
    description: "Public comment reply variations when configured; null for DM-only rules.",
  }),
  publicReplyPolicy: CommentAutomationPublicReplyPolicySchema.annotateKey({
    description: "Ordering policy for public replies (`after_dm`, `always`, or `never`).",
  }),
  repeatPolicy: CommentAutomationRepeatPolicySchema.annotateKey({
    description: "Per-commenter repeat guardrail (`once`, `cooldown`, or `always`).",
  }),
  audience: CommentAutomationAudienceSchema.annotateKey({
    description: "Audience filter (`all` or Instagram `followers_only`).",
  }),
  actions: Schema.Array(CommentAutomationSideEffectSchema).annotate({
    description: "Optional side-effect actions executed on matching comments (`like`, `hide`).",
  }),
  alsoMatchInDms: Schema.Boolean.annotate({
    description: "Whether this automation also matches keywords sent in incoming direct messages.",
  }),
  triggers: Schema.Array(CommentAutomationTriggerSchema).annotate({
    description:
      "Trigger event types enabled on this rule (`comment`, plus Instagram `story_reply`, `story_mention`, `live_comment`).",
  }),
  answersFrom: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "Only comments written at or after this timestamp may fire (set on creation and updated on resume).",
  }),
  repliesToday: Schema.Int.annotate({
    description:
      "Automated answers sent so far during the current UTC day (capped at 25/day per automation, 100/day per account).",
  }),
  endedReason: Schema.NullOr(Schema.String).annotate({
    description:
      "Reason the automation ended when `status` is `ended`; null while active or paused.",
  }),
  endedAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the automation ended; null while active or paused.",
  }),
  linkClicks: Schema.Array(AutomationLinkClicksSchema).annotate({
    description:
      "Click totals for any Peal short links referenced in the automation's DM or reply templates.",
  }),
}).annotate({
  identifier: "CommentAutomation",
  description: "A keyword-driven comment automation rule and its current runtime state.",
});

export const CommentAutomationListSchema = Schema.Struct({
  items: Schema.Array(CommentAutomationSchema).annotate({
    description: "Active and paused comment automations in this workspace, oldest first.",
  }),
}).annotate({
  identifier: "CommentAutomationList",
  description: "The workspace's active and paused comment automations.",
});

export const CreateCommentAutomationSchema = Schema.Struct({
  socialAccountId: Schema.String.check(Schema.isMinLength(1))
    .annotate({
      description:
        "Connected social account id (account-wide scope, or paired with `platformPostId` for an external post).",
    })
    .pipe(Schema.optionalKey),
  platformPostId: Schema.String.check(Schema.isMinLength(1))
    .annotate({
      description:
        "External platform post/media identifier (must be paired with `socialAccountId`; automatically attaches the post and takes precedence over account-wide rules).",
    })
    .pipe(Schema.optionalKey),
  postId: Schema.String.check(Schema.isMinLength(1))
    .annotate({
      description:
        "Peal post id (sets single-post scope across every social account the post published to; mutually exclusive with `socialAccountId` / `platformPostId`).",
    })
    .pipe(Schema.optionalKey),
  keywords: Schema.Array(Schema.String).annotate({
    description:
      "Keywords to listen for; pass `[]` for a catch-all trigger matching every comment.",
  }),
  /** Keyword matching mode; defaults to `word`. */
  matchMode: Schema.optionalKey(CommentAutomationMatchModeSchema),
  /** Automated DM action (Instagram and Facebook only; rejected with `400` on reply-only platforms). */
  dm: Schema.optionalKey(CommentAutomationDmActionSchema),
  /** Public comment reply variations; supports `{{first_name}}`, `{{name}}`, `{{username}}`. */
  commentReply: Schema.optionalKey(CommentAutomationReplyActionSchema),
  /** Public reply ordering policy; defaults to `after_dm` when both `dm` and `commentReply` are given, `never` for DM-only, `always` for reply-only. */
  publicReplyPolicy: Schema.optionalKey(CommentAutomationPublicReplyPolicySchema),
  /** Per-commenter repeat guardrail; defaults to `{ type: "once" }`. */
  repeatPolicy: Schema.optionalKey(CommentAutomationRepeatPolicySchema),
  /** Audience filter; `followers_only` enables Instagram's live follower gate (defaults to `all`). */
  audience: Schema.optionalKey(CommentAutomationAudienceSchema),
  actions: CommentAutomationSideEffectSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Optional side-effect actions executed on matching comments (`like`, `hide`).",
    }),
    Schema.optionalKey,
  ),
  alsoMatchInDms: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Also trigger this rule's DM response on matching incoming direct messages (Instagram and Facebook only; defaults to `false`).",
    }),
  ),
  triggers: CommentAutomationTriggerSchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMinLength(1)),
    Schema.annotate({
      description:
        'Trigger event types (`comment`, plus Instagram-only `story_reply`, `story_mention`, `live_comment`; defaults to `["comment"]`).',
    }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "CreateCommentAutomation",
  description:
    "Configuration for a new comment automation. Provide one scope (`socialAccountId`, `{ socialAccountId, platformPostId }`, or `postId`) and at least one action (`dm` and/or `commentReply`).",
});

export const UpdateCommentAutomationSchema = Schema.Struct({
  keywords: Schema.Array(Schema.String)
    .annotate({
      description: "Replacement keywords (pass `[]` for catch-all). Omit to keep unchanged.",
    })
    .pipe(Schema.optionalKey),
  /** Replacement keyword matching mode. Omit to keep unchanged. */
  matchMode: Schema.optionalKey(CommentAutomationMatchModeSchema),
  dm: Schema.NullOr(CommentAutomationDmActionSchema)
    .annotate({
      description:
        "Replacement DM action, or `null` to remove DM delivery. Omit to keep unchanged.",
    })
    .pipe(Schema.optionalKey),
  commentReply: Schema.NullOr(CommentAutomationReplyActionSchema)
    .annotate({
      description:
        "Replacement public comment reply variations, or `null` to remove public replies. Omit to keep unchanged.",
    })
    .pipe(Schema.optionalKey),
  /** Replacement public reply policy. Omit to keep unchanged. */
  publicReplyPolicy: Schema.optionalKey(CommentAutomationPublicReplyPolicySchema),
  /** Replacement repeat policy. Omit to keep unchanged. */
  repeatPolicy: Schema.optionalKey(CommentAutomationRepeatPolicySchema),
  /** Replacement audience filter (`all` or Instagram `followers_only`). Omit to keep unchanged. */
  audience: Schema.optionalKey(CommentAutomationAudienceSchema),
  actions: CommentAutomationSideEffectSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Replacement side-effect actions (`like`, `hide`). Omit to keep unchanged.",
    }),
    Schema.optionalKey,
  ),
  alsoMatchInDms: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Whether to also match keywords in incoming direct messages. Omit to keep unchanged.",
    }),
  ),
  triggers: CommentAutomationTriggerSchema.pipe(
    Schema.Array,
    Schema.check(Schema.isMinLength(1)),
    Schema.annotate({
      description:
        "Replacement trigger event types (`comment`, plus Instagram-only `story_reply`, `story_mention`, `live_comment`). Omit to keep unchanged.",
    }),
    Schema.optionalKey,
  ),
}).annotate({
  identifier: "UpdateCommentAutomation",
  description:
    "Partial update for a live or paused comment automation. Omitted fields stay unchanged.",
});

export const CommentAutomationExecutionStatusSchema = Schema.Literals([
  "pending",
  "sent",
  "failed",
  "skipped",
  "gated",
]).annotate({
  identifier: "CommentAutomationExecutionStatus",
  description:
    "Execution outcome of a matched comment: `pending`, `sent`, `failed`, `skipped`, or `gated`.",
});

export const CommentAutomationDeliveryStatusSchema = Schema.Literals([
  "pending",
  "sent",
  "failed",
  "unconfirmed",
]).annotate({
  identifier: "CommentAutomationDeliveryStatus",
  description: "Delivery state of an individual DM or public reply attempt.",
});

export const CommentAutomationLogEntrySchema = Schema.Struct({
  commentId: Schema.String.annotate({
    description: "Comment identifier that matched this automation.",
  }),
  status: CommentAutomationExecutionStatusSchema.annotateKey({
    description: "Overall execution status (`pending`, `sent`, `failed`, `skipped`, or `gated`).",
  }),
  dmStatus: Schema.NullOr(CommentAutomationDeliveryStatusSchema).annotate({
    description: "DM delivery status when this automation sends a DM; null otherwise.",
  }),
  publicReplyStatus: Schema.NullOr(CommentAutomationDeliveryStatusSchema).annotate({
    description:
      "Public comment reply delivery status when this automation posts a public reply; null otherwise.",
  }),
  dmReplyId: Schema.NullOr(Schema.String).annotate({
    description: "Internal reply id of the automated DM when one was queued; null otherwise.",
  }),
  publicReplyId: Schema.NullOr(Schema.String).annotate({
    description:
      "Internal reply id of the public comment reply when one was queued; null otherwise.",
  }),
  failureCode: Schema.NullOr(Schema.String).annotate({
    description:
      "Machine-readable skip, gate, or delivery failure code; null when pending or sent.",
  }),
  at: Schema.DateTimeUtc.annotate({
    description: "When the automation matched and evaluated this comment.",
  }),
  updatedAt: Schema.DateTimeUtc.annotate({
    description: "When this execution entry last transitioned status.",
  }),
}).annotate({
  identifier: "CommentAutomationLogEntry",
  description: "Execution log entry for one comment that matched a comment automation.",
});

export const CommentAutomationMissSchema = Schema.Struct({
  commentId: Schema.String.annotate({
    description: "Comment identifier that did not match this automation's keywords.",
  }),
  textSnippet: Schema.String.annotate({
    description:
      "Truncated comment text snippet (up to 200 characters, zero author PII) for debugging keywords.",
  }),
  writtenAt: Schema.DateTimeUtc.annotate({
    description: "When the comment was written on its platform.",
  }),
  at: Schema.DateTimeUtc.annotate({
    description: "When Peal evaluated and logged this non-matching comment.",
  }),
}).annotate({
  identifier: "CommentAutomationMiss",
  description: "Recent non-matching comment sample kept for keyword debugging without author PII.",
});

export const CommentAutomationLogsSchema = Schema.Struct({
  items: Schema.Array(CommentAutomationLogEntrySchema).annotate({
    description: "Matched comment execution entries, newest first.",
  }),
  misses: Schema.Array(CommentAutomationMissSchema).annotate({
    description:
      "Recent non-matching comment samples evaluated while the automation was active, newest first.",
  }),
  linkClicks: Schema.Array(AutomationLinkClicksSchema).annotate({
    description: "Click totals for Peal short links referenced in the automation's templates.",
  }),
}).annotate({
  identifier: "CommentAutomationLogs",
  description:
    "Execution logs, non-matching keyword debug samples, and short-link click totals for a comment automation.",
});

const automationParams = {
  automationId: Schema.String.annotate({
    description: "The comment automation's identifier.",
  }),
};

const listQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Limit to automations scoped to this social account (account-wide or external platform posts).",
    }),
  ),
  platformPostId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Limit to automations scoped to this external platform post identifier.",
    }),
  ),
  postId: Schema.optionalKey(
    Schema.String.annotate({ description: "Limit to automations scoped to this Peal post." }),
  ),
  status: Schema.optionalKey(
    Schema.Literals(["active", "paused"]).annotate({
      description: "Filter by current status: `active` or `paused`.",
    }),
  ),
};

const logsQuery = {
  status: Schema.optionalKey(
    CommentAutomationExecutionStatusSchema.annotate({
      description:
        "Filter execution entries by status (`pending`, `sent`, `failed`, `skipped`, or `gated`).",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: 100 }),
    ).annotate({
      description: "Maximum execution entries to return (1 to 100, default 50).",
    }),
  ),
  missesLimit: Schema.optionalKey(
    Schema.FiniteFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 0, maximum: 50 }),
    ).annotate({
      description: "Maximum recent non-matching comment samples to include (0 to 50, default 20).",
    }),
  ),
};

export class CommentAutomationsGroup extends HttpApiGroup.make("commentAutomations")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: listQuery,
      success: CommentAutomationListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List comment automations",
        description:
          "Lists active and paused comment automations in the workspace, oldest first, with optional filters by `socialAccountId`, `postId`, or `status`. Needs inbox:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateCommentAutomationSchema,
      success: CommentAutomationSchema.pipe(HttpApiSchema.status(201)),
      error: [
        ...workspaceErrors,
        SocialAccountNotFound,
        AutomationExists,
        AutomationNotPossible,
        InvalidKeywords,
        ReplyEmpty,
        ReplyTooLong,
        DmNotSupported,
        InvalidAutomationAction,
        TooManyAutomations,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Create a comment automation",
        description:
          "Creates and activates a keyword-driven comment automation that sends automated DMs (Instagram and Facebook) and/or public comment replies (Instagram, Facebook, TikTok, Threads, LinkedIn, YouTube, Mastodon). Supports Instagram `comment`, `story_reply`, `story_mention`, and `live_comment` triggers. Only events written after creation may fire. Refuses DM fields on reply-only platforms with `400`. Needs inbox:reply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:automationId", {
      headers: workspaceHeaders,
      params: automationParams,
      success: CommentAutomationSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a comment automation",
        description:
          "Returns one comment automation's configuration, runtime status, daily reply count, and short-link click summary. Needs inbox:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("update", "/:automationId", {
      headers: commandHeaders,
      params: automationParams,
      payload: UpdateCommentAutomationSchema,
      success: CommentAutomationSchema,
      error: [
        ...workspaceErrors,
        AutomationNotFound,
        AutomationOver,
        InvalidKeywords,
        ReplyEmpty,
        ReplyTooLong,
        DmNotSupported,
        InvalidAutomationAction,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Update a comment automation",
        description:
          "Updates a live or paused comment automation's keywords, match mode, DM payload, comment reply variations, `publicReplyPolicy`, or `repeatPolicy`. Omitted fields remain unchanged. Needs inbox:reply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:automationId", {
      headers: commandHeaders,
      params: automationParams,
      success: HttpApiSchema.NoContent,
      error: [...workspaceErrors, AutomationNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a comment automation",
        description:
          "Permanently stops a comment automation and frees its slot toward the workspace limit. Existing execution logs remain readable. Needs inbox:reply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:automationId/pause", {
      headers: commandHeaders,
      params: automationParams,
      success: CommentAutomationSchema,
      error: [...workspaceErrors, AutomationNotFound, AutomationOver, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pause a comment automation",
        description:
          "Pauses a live comment automation. Comments written while paused will never fire, even after the automation is resumed. Needs inbox:reply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("resume", "/:automationId/resume", {
      headers: commandHeaders,
      params: automationParams,
      success: CommentAutomationSchema,
      error: [...workspaceErrors, AutomationNotFound, AutomationOver, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Resume a comment automation",
        description:
          "Resumes a paused comment automation, advancing `answersFrom` to now so comments posted during the pause never trigger. Needs inbox:reply.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("logs", "/:automationId/logs", {
      headers: workspaceHeaders,
      params: automationParams,
      query: logsQuery,
      success: CommentAutomationLogsSchema,
      error: [...workspaceErrors, AutomationNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List comment automation logs and misses",
        description:
          "Returns matched execution entries (filterable by `status`: `pending`, `sent`, `failed`, `skipped`, `gated`) alongside recent non-matching comment samples (`misses`, zero author PII) and short-link click counts. Needs inbox:read.",
      }),
    ),
  )
  .prefix("/api/v1/comment-automations")
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Keyword-driven Comments-to-DM and public auto-reply rules, with execution logs, keyword miss samples, and short-link click tracking.",
      externalDocs: docsLink("/peal-api/inbox#comments", "Comments and automations API"),
      override: tagLabel("Comment automations"),
    }),
  ) {}
