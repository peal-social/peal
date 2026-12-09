import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  IdempotencyKeyReused,
  PostNotFound,
  PostNotRecyclable,
  QueueNotFound,
  RecyclingEndsTooSoon,
  RecyclingPlatformNotSupported,
  RecyclingRuleEnded,
  RecyclingRuleNotFound,
  TooManyRecyclingRules,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

// Evergreen recycling rules: repeating a scheduled or published post on a
// DST-safe wall-clock cadence (days, weeks, or months) with optional text
// variants and optional queue placement.

export const RecyclingUnitSchema = Schema.Literals(["days", "weeks", "months"]).annotate({
  identifier: "RecyclingUnit",
});

export const RecyclingIntervalSchema = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
    description: "How many units between occurrences (1–365 days, 1–52 weeks, or 1–12 months).",
  }),
  unit: RecyclingUnitSchema,
}).annotate({ identifier: "RecyclingInterval" });

export const RecyclingEndingInputSchema = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 100 })).pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Stop after this many total occurrences (counting the source post as 1; 2–100), or `null` for no count limit (capped at 100).",
    }),
    Schema.optionalKey,
  ),
  until: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Stop after this calendar day (`YYYY-MM-DD`, inclusive) in the source post's time zone, or `null` for no date limit.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "RecyclingEndingInput" });

export const RecyclingEndingSchema = Schema.Struct({
  count: Schema.NullOr(Schema.Int),
  until: Schema.NullOr(Schema.String),
}).annotate({ identifier: "RecyclingEnding" });

export const RecyclingVariantOverrideSchema = Schema.Struct({
  socialAccountId: Schema.String,
  text: Schema.String,
}).annotate({ identifier: "RecyclingVariantOverride" });

export const RecyclingVariantInputSchema = Schema.Struct({
  text: Schema.String.annotate({
    description: "Alternate text for the post's first part on this variant's turn.",
  }),
  overrides: RecyclingVariantOverrideSchema.pipe(
    Schema.Array,
    Schema.annotate({ description: "Optional per-account text overrides for this variant." }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "RecyclingVariantInput" });

export const RecyclingVariantSchema = Schema.Struct({
  text: Schema.String,
  overrides: Schema.Array(RecyclingVariantOverrideSchema),
}).annotate({ identifier: "RecyclingVariant" });

export const RecyclingStatusSchema = Schema.Literals(["active", "paused", "ended"]).annotate({
  identifier: "RecyclingStatus",
});

export const RecyclingEndReasonSchema = Schema.Literals([
  "completed",
  "stopped",
  "sourceGone",
  "starterGone",
  "noSocialAccounts",
  "contentRejected",
  "planLimit",
  "queueGone",
  "queueFull",
  "sourceWithdrawn",
]).annotate({ identifier: "RecyclingEndReason" });

export const RecyclingRuleSchema = Schema.Struct({
  id: Schema.String,
  sourcePostId: Schema.String,
  status: RecyclingStatusSchema,
  endReason: Schema.NullOr(RecyclingEndReasonSchema).annotate({
    description: "Why the rule ended; `null` while active or paused.",
  }),
  anchorAt: Schema.DateTimeUtc.annotate({
    description:
      "Anchor instant from the source post; every occurrence is counted from this instant in `timeZone`.",
  }),
  timeZone: Schema.String.annotate({
    description: "IANA time zone preserving the wall-clock time across DST transitions.",
  }),
  interval: RecyclingIntervalSchema,
  ending: RecyclingEndingSchema,
  variants: Schema.Array(RecyclingVariantSchema),
  queueId: Schema.NullOr(Schema.String).annotate({
    description:
      "Queue whose first free slot at or after each due time is used, or `null` to publish at the exact due time.",
  }),
  made: Schema.Int.annotate({
    description: "Total occurrences created so far, counting the source post as 1.",
  }),
  lastDueAt: Schema.DateTimeUtc.annotate({
    description: "Scheduled time of the most recent occurrence.",
  }),
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "Next due UTC instant; `null` once ended.",
  }),
  pausedAt: Schema.NullOr(Schema.DateTimeUtc),
  endedAt: Schema.NullOr(Schema.DateTimeUtc),
  resumptions: Schema.Int,
}).annotate({ identifier: "RecyclingRule" });

export const RecyclingRuleListSchema = Schema.Struct({
  items: Schema.Array(RecyclingRuleSchema),
}).annotate({ identifier: "RecyclingRuleList" });

export const InlineRecyclingSchema = Schema.Struct({
  interval: RecyclingIntervalSchema,
  ending: RecyclingEndingInputSchema.pipe(Schema.optionalKey),
  variants: RecyclingVariantInputSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Up to 10 text variants cycled with the source post's own text.",
    }),
    Schema.optionalKey,
  ),
  queueId: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Queue id whose next free slot from each due time is used; omit or pass `null` for the due time itself.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "InlineRecycling" });

export const CreateRecyclingRuleSchema = Schema.Struct({
  postId: Schema.String.annotate({
    description: "Scheduled, publishing, or published source post to repeat.",
  }),
  interval: RecyclingIntervalSchema,
  ending: RecyclingEndingInputSchema.pipe(Schema.optionalKey),
  variants: RecyclingVariantInputSchema.pipe(
    Schema.Array,
    Schema.annotate({
      description: "Up to 10 text variants cycled with the source post's own text.",
    }),
    Schema.optionalKey,
  ),
  queueId: Schema.String.pipe(
    Schema.NullOr,
    Schema.annotate({
      description:
        "Queue id whose next free slot from each due time is used; omit or pass `null` for the due time itself.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "CreateRecyclingRule" });

export const UpdateRecyclingRuleSchema = Schema.Struct({
  ending: RecyclingEndingInputSchema.pipe(Schema.optionalKey),
  variants: RecyclingVariantInputSchema.pipe(Schema.Array, Schema.optionalKey),
}).annotate({ identifier: "UpdateRecyclingRule" });

export const ResumeRecyclingRuleSchema = Schema.Struct({
  variants: RecyclingVariantInputSchema.pipe(
    Schema.Array,
    Schema.NullOr,
    Schema.annotate({
      description:
        "Optional replacement text variants when resuming; omit or pass `null` to keep existing variants.",
    }),
    Schema.optionalKey,
  ),
}).annotate({ identifier: "ResumeRecyclingRule" });

const ruleId = { ruleId: Schema.String };

const doc = (summary: string, description: string) => OpenApi.annotations({ summary, description });

export class RecyclingGroup extends HttpApiGroup.make("recycling")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        status: Schema.optionalKey(Schema.Literals(["active", "paused", "ended", "all"])),
      },
      success: RecyclingRuleListSchema,
      error: workspaceErrors,
    }).annotateMerge(
      doc(
        "List recycling rules",
        "Lists the workspace's evergreen recycling rules. Omit `status` to list active and paused rules; pass `status=ended` or `status=all` to include ended rules. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("create", "/", {
      headers: commandHeaders,
      payload: CreateRecyclingRuleSchema,
      success: RecyclingRuleSchema,
      error: [
        ...workspaceErrors,
        IdempotencyKeyReused,
        PostNotFound,
        PostNotRecyclable,
        RecyclingPlatformNotSupported,
        QueueNotFound,
        RecyclingEndsTooSoon,
        TooManyRecyclingRules,
      ],
    }).annotateMerge(
      doc(
        "Start evergreen recycling",
        "Starts an evergreen recycling rule for a scheduled, publishing, or published post. Each occurrence repeats at the same wall-clock time in the post's time zone (DST-safe), optionally routed through a queue and rotating through up to 10 text variants. Posts targeting excluded platforms (YouTube, TikTok) are rejected with `recycling_platform_not_supported`. Needs post:schedule.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:ruleId", {
      headers: workspaceHeaders,
      params: ruleId,
      success: RecyclingRuleSchema,
      error: [...workspaceErrors, RecyclingRuleNotFound],
    }).annotateMerge(
      doc(
        "Get a recycling rule",
        "Reads one evergreen recycling rule, including its cadence, variants, occurrence count, next due instant, and current status. Needs post:read.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.put("update", "/:ruleId", {
      headers: commandHeaders,
      params: ruleId,
      payload: UpdateRecyclingRuleSchema,
      success: RecyclingRuleSchema,
      error: [...workspaceErrors, RecyclingRuleNotFound, RecyclingRuleEnded, RecyclingEndsTooSoon],
    }).annotateMerge(
      doc(
        "Update a recycling rule",
        "Replaces a recycling rule's ending and/or text variants. Refused if the rule has ended or if the new ending excludes the next planned occurrence. Needs post:schedule, or to be the rule's starter.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("pause", "/:ruleId/pause", {
      headers: commandHeaders,
      params: ruleId,
      success: RecyclingRuleSchema,
      error: [...workspaceErrors, RecyclingRuleNotFound, RecyclingRuleEnded],
    }).annotateMerge(
      doc(
        "Pause a recycling rule",
        "Pauses an active recycling rule so no further occurrences are generated until resumed. Needs post:schedule, or to be the rule's starter.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("resume", "/:ruleId/resume", {
      headers: commandHeaders,
      params: ruleId,
      payload: ResumeRecyclingRuleSchema,
      success: RecyclingRuleSchema,
      error: [
        ...workspaceErrors,
        RecyclingRuleNotFound,
        RecyclingRuleEnded,
        RecyclingEndsTooSoon,
        PostNotRecyclable,
        RecyclingPlatformNotSupported,
        TooManyRecyclingRules,
      ],
    }).annotateMerge(
      doc(
        "Resume a recycling rule",
        "Resumes a paused recycling rule, or one that ended for a recoverable reason (`contentRejected`, `noSocialAccounts`, `planLimit`, `queueFull`, `sourceWithdrawn`), optionally replacing its text variants. Needs post:schedule, or to be the rule's starter.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("stop", "/:ruleId/stop", {
      headers: commandHeaders,
      params: ruleId,
      success: RecyclingRuleSchema,
      error: [...workspaceErrors, RecyclingRuleNotFound],
    }).annotateMerge(
      doc(
        "Stop a recycling rule",
        "Permanently stops a recycling rule (`status: ended`, `endReason: stopped`). Occurrences already created keep their scheduled times. Needs post:schedule, or to be the rule's starter.",
      ),
    ),
  )
  .prefix("/api/v1/recycling")
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Evergreen recycling rules that repeat scheduled or published posts on a DST-safe wall-clock cadence with optional text variants and queue placement.",
      externalDocs: docsLink("/peal-creative/posts", "Evergreen recycling"),
      override: tagLabel("Recycling"),
    }),
  ) {}
