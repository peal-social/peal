import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { CalendarDaySchema } from "./analytics.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { PostNotFound } from "./post-not-found.ts";
import { PostNotRecyclable } from "./post-not-recyclable.ts";
import { maxPostTextLength } from "./post-text.ts";
import { PostOriginSchema, TextOverrideSchema } from "./posts.ts";
import { QueueNotFound } from "./queue-not-found.ts";
import { RecyclingEndsTooSoon } from "./recycling-ends-too-soon.ts";
import { RecyclingRuleEnded } from "./recycling-rule-ended.ts";
import { RecyclingRuleNotFound } from "./recycling-rule-not-found.ts";
import { RecyclingVariantsInvalid } from "./recycling-variants-invalid.ts";
import { TooManyRecyclingRules } from "./too-many-recycling-rules.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// The limits below are the server's
// (src/publishing/domain/recycling/recycling-*.ts): a test keeps them equal.

/** The most rules a workspace keeps active or paused. */
export const maxRecyclingRulesPerWorkspace = 100;

/** The most posts a rule makes, its source counted; where one with no ending stops. */
export const maxOccurrences = 100;

/** The fewest posts a `count` asks for: the source and one more. */
export const minOccurrences = 2;

/** The most text variants a rule takes turns with. */
export const maxRecyclingVariants = 10;

/** The longest interval of each unit. */
export const maxRecyclingInterval = {
  days: 365,
  months: 12,
  weeks: 52,
} as const;

/** How many coming posts a rule lists. */
export const recyclingComingShown = 3;

/** How many rules a page holds, unless `limit` says otherwise. */
export const defaultRecyclingPageSize = 50;

/** The most rules a page holds. */
export const maxRecyclingPageSize = 100;

export const RecyclingUnitSchema = Schema.Literals([
  "days",
  "weeks",
  "months",
]).annotate({
  description: "What a recycling interval counts in.",
  identifier: "RecyclingUnit",
});

export type RecyclingUnit = typeof RecyclingUnitSchema.Type;

export const RecyclingIntervalSchema = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotateKey({
    description: `How many units the interval lasts: from 1 to ${String(maxRecyclingInterval.days)} days, ${String(maxRecyclingInterval.weeks)} weeks or ${String(maxRecyclingInterval.months)} months.`,
  }),
  unit: RecyclingUnitSchema.annotateKey({
    description: "What the interval counts in.",
  }),
})
  .annotate({
    description:
      "How long a recycling rule waits from one post to the next. Each post is due at the same wall-clock time as the source, in its time zone; a month shorter than the source's day takes its last day.",
  })
  .check(
    Schema.makeFilter(
      ({
        count,
        unit,
      }: {
        readonly count: number;
        readonly unit: RecyclingUnit;
      }) => count <= maxRecyclingInterval[unit],
      { expected: "at most 365 days, 52 weeks or 12 months" }
    )
  )
  .annotate({ identifier: "RecyclingInterval" });

export type RecyclingInterval = typeof RecyclingIntervalSchema.Type;

const nul = String.fromCodePoint(0);

const VariantTextSchema = Schema.String.check(
  Schema.isMaxLength(maxPostTextLength),
  Schema.makeFilter(
    (text: string) => !text.includes(nul) && text.isWellFormed(),
    {
      expected: "text without NUL characters or unpaired surrogates",
    }
  )
);

const variantTextDescription =
  "The text the post says in place of the source's first part.";

const variantOverridesDescription =
  "The post's texts by channel, in place of the source's. The media, the later parts and the options stay the source's.";

export const RecyclingVariantSchema = Schema.Struct({
  overrides: Schema.optionalKey(Schema.Array(TextOverrideSchema)).annotateKey({
    description: `${variantOverridesDescription} None when left out.`,
  }),
  text: VariantTextSchema.annotateKey({
    description: `${variantTextDescription} ${String(maxPostTextLength)} characters at most.`,
  }),
}).annotate({
  description:
    "A text a recycling rule's post says in place of the source's: it replaces the first part's text and the texts by channel.",
  identifier: "RecyclingVariant",
});

export type RecyclingVariant = typeof RecyclingVariantSchema.Type;

const VariantsSchema = Schema.Array(RecyclingVariantSchema).check(
  Schema.isMaxLength(maxRecyclingVariants)
);

const variantsDescription = `The texts the rule's posts take turns with, ${String(maxRecyclingVariants)} at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be.`;

export const RecyclingStatusSchema = Schema.Literals([
  "active",
  "paused",
  "ended",
]).annotate({
  description:
    "Where a recycling rule is. `active`: it makes posts. `paused`: it makes none until it is set going again. `ended`: it makes no more, and `endedReason` says why.",
  identifier: "RecyclingStatus",
});

export type RecyclingStatus = typeof RecyclingStatusSchema.Type;

export const RecyclingEndReasonSchema = Schema.Literals([
  "completed",
  "stopped",
  "sourceGone",
  "starterGone",
  "noChannels",
  "contentRejected",
  "planLimit",
  "queueGone",
  "queueFull",
  "sourceWithdrawn",
]).annotate({
  description:
    "Why a recycling rule ended. `completed`: it made all it was asked for. `stopped`: a member stopped it. `sourceGone`: its source post is gone. `starterGone`: whoever started it can no longer schedule. `noChannels`: none of its channels is left. `contentRejected`: the platforms refuse what it would say. `planLimit`: the month has no room left in the plan. `queueGone`: its queue was deleted. `queueFull`: its queue has no free slot. `sourceWithdrawn`: its source was cancelled or taken back to draft. A rule that ended for `planLimit`, `contentRejected`, `noChannels`, `queueFull` or `sourceWithdrawn` can be resumed.",
  identifier: "RecyclingEndReason",
});

export type RecyclingEndReason = typeof RecyclingEndReasonSchema.Type;

export const RecyclingComingSchema = Schema.Struct({
  at: InstantSchema.annotateKey({
    description:
      "When the post is due, in UTC (ISO 8601). On a queue, it takes the queue's first free slot from then.",
  }),
  occurrence: Schema.Int.annotateKey({
    description: "Its place among the rule's posts, from 1 for the source.",
  }),
  variant: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The place of the variant it will say, from 1; null for the source's own text.",
  }),
}).annotate({
  description:
    "A post a recycling rule will make, and the variant it will say.",
  identifier: "RecyclingComing",
});

export type RecyclingComing = typeof RecyclingComingSchema.Type;

export const RecyclingRuleSchema = Schema.Struct({
  anchorAt: InstantSchema.annotateKey({
    description:
      "The source's time, in UTC (ISO 8601). Every due time counts from it, so moving the source does not move them.",
  }),
  coming: Schema.Array(RecyclingComingSchema).annotateKey({
    description: `The next ${String(recyclingComingShown)} posts it will make at most, with the variant each says; empty once it ended.`,
  }),
  count: Schema.NullOr(Schema.Int).annotateKey({
    description: `How many posts it makes in all, the source counted; null for no count. A rule makes ${String(maxOccurrences)} at most.`,
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the rule was started, in UTC (ISO 8601).",
  }),
  endedReason: Schema.NullOr(RecyclingEndReasonSchema).annotateKey({
    description: "Why it ended; null unless it did.",
  }),
  every: RecyclingIntervalSchema.annotateKey({
    description: "How long it waits from one post to the next.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The rule's id.",
  }),
  lastDueAt: InstantSchema.annotateKey({
    description:
      "The time its latest post had, in UTC (ISO 8601). The next post is made once it has passed.",
  }),
  made: Schema.Int.annotateKey({
    description: "How many posts it has made, the source counted.",
  }),
  nextDueAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When its next post goes out, or from when it takes the queue's first free slot, in UTC (ISO 8601); null once it ended.",
  }),
  queueId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the queue it places its posts on; null when each goes out at its due time.",
  }),
  sourcePostId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post it repeats.",
  }),
  startedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the member who started it; null for an API key, or once they left Peal.",
  }),
  startedVia: PostOriginSchema.annotateKey({
    description:
      "How it was started: in the web app, with an API key or through an application. Its posts act as that, as it is when each is made.",
  }),
  status: RecyclingStatusSchema.annotateKey({
    description: "Whether the rule makes posts, or why not.",
  }),
  timeZone: Schema.String.annotateKey({
    description:
      "The IANA time zone its wall-clock times are read in: the source's.",
  }),
  until: Schema.NullOr(CalendarDaySchema).annotateKey({
    description:
      "The last day it makes a post on, in its time zone; null for none.",
  }),
  variants: Schema.Array(
    Schema.Struct({
      overrides: Schema.Array(TextOverrideSchema).annotateKey({
        description: `${variantOverridesDescription} Empty for none.`,
      }),
      text: Schema.String.annotateKey({
        description: variantTextDescription,
      }),
    })
  ).annotateKey({
    description:
      "The texts its posts take turns with: the source's text, then each variant in turn, then the source's again. Empty for none.",
  }),
}).annotate({
  description:
    "A rule that makes a post repeat: a new post from a source post at an interval, until a count or a day, with text variants taken in turn.",
  identifier: "RecyclingRule",
});

export type RecyclingRule = typeof RecyclingRuleSchema.Type;

export const RecyclingRulePageSchema = Schema.Struct({
  items: Schema.Array(RecyclingRuleSchema).annotateKey({
    description: "The rules of this page, oldest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor` for the next page; null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's recycling rules, oldest first.",
  identifier: "RecyclingRulePage",
});

export type RecyclingRulePage = typeof RecyclingRulePageSchema.Type;

const CountSchema = Schema.Int.check(
  Schema.isBetween({ maximum: maxOccurrences, minimum: minOccurrences })
);

const countDescription = `How many posts it makes in all, the source counted: from ${String(minOccurrences)} to ${String(maxOccurrences)}.`;

export const NewRecyclingRuleSchema = Schema.Struct({
  count: Schema.optionalKey(CountSchema).annotateKey({
    description: `${countDescription} Left out, the rule ends on \`until\`, or after ${String(maxOccurrences)} posts.`,
  }),
  every: RecyclingIntervalSchema.annotateKey({
    description: "How long it waits from one post to the next.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the post to repeat: scheduled, publishing or already out.",
  }),
  queueId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the queue it places its posts on, at its first free slot from each due time. Left out, each post goes out at its due time.",
  }),
  until: Schema.optionalKey(CalendarDaySchema).annotateKey({
    description:
      "The last day it makes a post on, as YYYY-MM-DD in the source's time zone.",
  }),
  variants: Schema.optionalKey(VariantsSchema).annotateKey({
    description: `${variantsDescription} None when left out.`,
  }),
}).annotate({
  description:
    "A recycling rule to start on a post: how often it repeats, until when, and the texts it takes turns with.",
  identifier: "NewRecyclingRule",
});

export type NewRecyclingRule = typeof NewRecyclingRuleSchema.Type;

export const RecyclingRuleChangeSchema = Schema.Struct({
  count: Schema.optionalKey(Schema.NullOr(CountSchema)).annotateKey({
    description: `${countDescription} Null takes the count away.`,
  }),
  paused: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "True pauses the rule; false sets a paused rule going again.",
  }),
  until: Schema.optionalKey(Schema.NullOr(CalendarDaySchema)).annotateKey({
    description:
      "The last day it makes a post on, as YYYY-MM-DD in the source's time zone. Null takes it away.",
  }),
  variants: Schema.optionalKey(VariantsSchema).annotateKey({
    description: `${variantsDescription} An empty array takes them away.`,
  }),
}).annotate({
  description:
    "What changes of a recycling rule. Each field left out stays as it is, and a post already made keeps what it says.",
  identifier: "RecyclingRuleChange",
});

export type RecyclingRuleChange = typeof RecyclingRuleChangeSchema.Type;

export const RecyclingResumeSchema = Schema.Struct({
  variants: Schema.optionalKey(VariantsSchema).annotateKey({
    description: `${variantsDescription} Left out, the rule keeps its own.`,
  }),
}).annotate({
  description: "What a recycling rule resumes with: other variants, if given.",
  identifier: "RecyclingResume",
});

export type RecyclingResume = typeof RecyclingResumeSchema.Type;

const rule = {
  ruleId: Schema.String.annotate({
    description:
      "The recycling rule's id, as `automations.recycling.list` answers it.",
    format: "uuid",
  }),
};

const rules = `Each post a rule makes is a new post, copied from the source with what the workspace still has (its channels still connected, its media, the options on them, its tags; never a signature or a default added since), and sent as any post is: the same checks, the approval policy, the month's room in the plan, its own job, outcome and notices. It says the source's text, then each variant in turn, then the source's again. The next post is made once the latest one's time has passed, one interval after the one before at the same wall-clock time in the source's zone (a month shorter than the day takes its last day), or on the queue's first free slot from then; a time missed while nothing ran is skipped, never made up for. Each acts as whoever started the rule, with what they may do when it is made: a member removed, a key revoked or an application whose grant no longer publishes ends it.`;

/**
 * Rules that make a post repeat: a new post from a source post at an
 * interval, until a count or a date, with text variants taken in turn.
 */
export class RecyclingApi extends HttpApiGroup.make("automations.recycling")
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "Where the page starts: the `nextCursor` of the page before. The first page when left out.",
          })
        ),
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxRecyclingPageSize, minimum: 1 })
          ).annotate({
            description: `How many rules to answer, from 1 to ${String(maxRecyclingPageSize)}. ${String(defaultRecyclingPageSize)} when left out.`,
          })
        ),
        status: Schema.optionalKey(RecyclingStatusSchema),
      },
      success: RecyclingRulePageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling-manage",
          "Manage a rule"
        ),
        description: `Lists the workspace's recycling rules, oldest first, ${defaultRecyclingPageSize} a page unless \`limit\` (at most ${maxRecyclingPageSize}) says otherwise, those with \`status\` alone when given, each with its next ${recyclingComingShown} posts to come. Pass the page's \`nextCursor\` as \`cursor\` for the next one. Needs post:read.`,
        summary: "List recycling rules",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        PostNotFound,
        PostNotRecyclable,
        QueueNotFound,
        RecyclingEndsTooSoon,
        RecyclingVariantsInvalid,
        TooManyRecyclingRules,
      ],
      headers: workspaceHeaders,

      payload: NewRecyclingRuleSchema,
      success: RecyclingRuleSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling",
          "Repeat a post"
        ),
        description: `Starts a rule that repeats a post that is scheduled, publishing or went out (deleted from a platform since or not): \`every\` 1 to ${maxRecyclingInterval.days} days, 1 to ${maxRecyclingInterval.weeks} weeks or 1 to ${maxRecyclingInterval.months} months, until \`count\` posts in all (${minOccurrences} to ${maxOccurrences}, the source counted) or until the day \`until\`, and never more than ${maxOccurrences}; with up to ${maxRecyclingVariants} text \`variants\`, each checked as the source saying it would be, and optionally on a queue. ${rules} A post has one rule going on at a time, and a workspace ${maxRecyclingRulesPerWorkspace} active or paused. It publishes again, in public, without anyone being asked each time, unless the approval policy holds the starter's posts: then each waits for an approval. Needs post:schedule, or post:create where posts wait for an approval; never staff acting as a member.`,
        summary: "Start repeating a post",
      })
    ),
    HttpApiEndpoint.get("get", "/:ruleId", {
      error: [Forbidden, RecyclingRuleNotFound],
      headers: workspaceHeaders,
      params: rule,
      success: RecyclingRuleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling-manage",
          "Manage a rule"
        ),
        description: `Answers with a rule of the workspace and its next ${recyclingComingShown} posts to come, each with the variant it will say. Needs post:read.`,
        summary: "Get a recycling rule",
      })
    ),
    HttpApiEndpoint.patch("update", "/:ruleId", {
      error: [
        Forbidden,
        PostNotFound,
        RecyclingEndsTooSoon,
        RecyclingRuleEnded,
        RecyclingRuleNotFound,
        RecyclingVariantsInvalid,
      ],
      headers: workspaceHeaders,
      params: rule,
      payload: RecyclingRuleChangeSchema,
      success: RecyclingRuleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling-manage",
          "Manage a rule"
        ),
        description:
          "Changes a rule's variants, its `count` or `until` (null takes it away), or pauses it (`paused` true) or sets it going again (false); what it leaves out stays. A post already made keeps what it says. An ended rule changes no more (RecyclingRuleEnded): resume it. Needs post:schedule, or to be the rule's starter acting as they started it: in the web app, through the same application or with the same API key.",
        summary: "Update a recycling rule",
      })
    ),
    HttpApiEndpoint.post("resume", "/:ruleId/resume", {
      error: [
        Forbidden,
        PostNotFound,
        PostNotRecyclable,
        RecyclingEndsTooSoon,
        RecyclingRuleEnded,
        RecyclingRuleNotFound,
        RecyclingVariantsInvalid,
        TooManyRecyclingRules,
      ],
      headers: workspaceHeaders,
      params: rule,
      payload: RecyclingResumeSchema,
      success: RecyclingRuleSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling-manage",
          "Manage a rule"
        ),
        description:
          "Sets a paused rule going again, or one that ended for a reason that can be put right (`planLimit`, `contentRejected`, `noChannels`, `queueFull`, `sourceWithdrawn`), with other `variants` if given: its next post is due at the first due instant after now. Any other ended rule is RecyclingRuleEnded. Its source must be scheduled, publishing or out (PostNotRecyclable `draft`, `awaitingApproval` or `cancelled` otherwise); an ended rule whose source another rule repeats now is PostNotRecyclable `repeating`, and one the workspace has no room for is TooManyRecyclingRules. Needs post:schedule, or to be the rule's starter acting as they started it: in the web app, through the same application or with the same API key.",
        summary: "Resume a recycling rule",
      })
    ),
    HttpApiEndpoint.delete("delete", "/:ruleId", {
      error: [Forbidden, RecyclingRuleNotFound],
      headers: workspaceHeaders,
      params: rule,
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink(
          "/developers/posting/queues#recycling-manage",
          "Manage a rule"
        ),
        description:
          "Stops a rule: it makes no more posts and ends `stopped`; the posts it made stay as they are, scheduled ones included. Stopping an ended rule changes nothing. Needs post:schedule, or to be the rule's starter acting as they started it: in the web app, through the same application or with the same API key.",
        summary: "Stop a recycling rule",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/automations/recycling") {}
