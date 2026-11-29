import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  OpenApi,
} from "effect/http-api";

import { CalendarDaySchema } from "./analytics.ts";
import { Authentication } from "./authentication.ts";
import { PlanSchema } from "./billing-plans.ts";
import { PlanAllowancesSchema, UsageSchema } from "./billing.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { ByteCountSchema, Int64Schema } from "./int64.ts";
import { InvalidDateRange } from "./invalid-date-range.ts";
import { PartnerNotFound } from "./partner-not-found.ts";
import { defaultWorkspacePageSize, maxWorkspacePageSize } from "./partner.ts";
import { PlatformSchema } from "./platform.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** How many days a usage report covers at most, both ends included. */
export const maxUsageRangeDays = 92;

/** How many days a usage report covers when not told, ending today (UTC). */
export const defaultUsageRangeDays = 30;

/** How many days the server keeps a workspace's usage, day by day. */
export const usageRetentionDays = 400;

const describe = <S extends Schema.Top>(schema: S, description: string) =>
  schema.annotateKey({ description });

const byPlatform = (description: string) =>
  Schema.Array(PlatformPostsSchema).annotateKey({ description });

export const PlatformPostsSchema = Schema.Struct({
  platform: PlatformSchema.annotateKey({ description: "The platform." }),
  posts: Schema.Int.annotateKey({
    description: "How many posts went out on it.",
  }),
}).annotate({
  description: "How many posts went out on one platform.",
  identifier: "PlatformPosts",
});

export type PlatformPosts = typeof PlatformPostsSchema.Type;

export const UsageDaySchema = Schema.Struct({
  assistantImages: describe(
    Schema.Int,
    "The images the writing assistant made with the server's model that day, counted on a server that bills (0 elsewhere). A workspace's own image provider is not counted."
  ),
  assistantRequests: describe(
    Schema.NullOr(Schema.Int),
    "The requests sent to the writing assistant that day, as the daily snapshot copied them. Null for a day without a snapshot, today's included."
  ),
  billableAccounts: describe(
    Schema.NullOr(Schema.Int),
    "For the workspace that bills its billing account, on a server that bills per account: the accounts the day bills, the most connected at once that day across the account's workspaces (0 on the 31st, which is free). Null for any other workspace, and for a day not counted."
  ),
  byPlatform: byPlatform("The day's posts, by platform."),
  channels: describe(
    Schema.NullOr(Schema.Int),
    "The channels the workspace itself had connected when the day's snapshot ran. Null for a day without a snapshot."
  ),
  day: describe(CalendarDaySchema, "The day, in UTC."),
  mediaStorage: describe(
    Schema.NullOr(ByteCountSchema),
    "The bytes of media stored when the day's snapshot ran. Null for a day without a snapshot."
  ),
  members: describe(
    Schema.NullOr(Schema.Int),
    "The workspace's members when the day's snapshot ran. Null for a day without a snapshot."
  ),
  outboundMessages: describe(
    Schema.Int,
    "The inbox messages the workspace sent that day, comment replies included, counted on a server that bills (0 elsewhere). A message that never went out is not counted."
  ),
  publishedPosts: describe(
    Schema.Int,
    "The posts that went out that day, one per channel. A thread is one."
  ),
}).annotate({
  description:
    "A day (UTC) of a workspace's usage: what it held when the daily snapshot ran, shortly after the day ended (00:11 UTC, or up to 12 hours later), and what happened that day. What the snapshot counts is null for a day the server took no snapshot of.",
  identifier: "UsageDay",
});

export type UsageDay = typeof UsageDaySchema.Type;

export const MeteredPostsSchema = Schema.Struct({
  month: describe(CalendarDaySchema, "The month, as its first day (UTC)."),
  platform: describe(PlatformSchema, "The platform."),
  posts: describe(Schema.Int, "How many posts went out on it that month."),
  postsWithLinks: describe(Schema.Int, "How many of them held a link."),
}).annotate({
  description:
    "A month's posts on a platform that bills the server for each post, and how many of them held a link.",
  identifier: "MeteredPosts",
});

export type MeteredPosts = typeof MeteredPostsSchema.Type;

const managedAds =
  "The managed ads counted active over the period, on a server that bills (0 elsewhere): each ad counts once in a calendar month, on the day a sync first saw it delivering or in review.";

const meteredPosts =
  "The posts of each calendar month (UTC) the period touches, whole, on each platform that bills the server per post.";

export const UsageTotalsSchema = Schema.Struct({
  assistantImages: describe(
    Schema.Int,
    "The days' `assistantImages` added up."
  ),
  billableAccountDays: describe(
    Schema.NullOr(Int64Schema),
    "The days' `billableAccounts` added up: the account-days per-account pricing bills over the period. Null when no day has them."
  ),
  byPlatform: byPlatform("The period's posts, by platform."),
  channelDays: describe(
    Int64Schema,
    "The days' `channels` added up, the days without a snapshot left out."
  ),
  daysCounted: describe(Schema.Int, "How many days `channelDays` counts."),
  managedAds: describe(Schema.Int, managedAds),
  meteredPosts: describe(Schema.Array(MeteredPostsSchema), meteredPosts),
  outboundMessages: describe(
    Schema.Int,
    "The days' `outboundMessages` added up."
  ),
  publishedPosts: describe(Schema.Int, "The days' `publishedPosts` added up."),
}).annotate({
  description: "A period's usage, added up.",
  identifier: "UsageTotals",
});

export type UsageTotals = typeof UsageTotalsSchema.Type;

export const UsageSharingSchema = Schema.Struct({
  partnerWorkspaceId: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The id of the partner's home workspace, whose plan this workspace is on."
  ),
}).annotate({
  description:
    "Whose plan a workspace's channels count against, when not its own.",
  identifier: "UsageSharing",
});

export type UsageSharing = typeof UsageSharingSchema.Type;

export const UsagePeriodSchema = Schema.Struct({
  from: describe(CalendarDaySchema, "The first day, in UTC."),
  to: describe(CalendarDaySchema, "The last day, in UTC."),
}).annotate({
  description: "The days a report covers, both included.",
  identifier: "UsagePeriod",
});

export type UsagePeriod = typeof UsagePeriodSchema.Type;

export const WorkspaceUsageReportSchema = Schema.Struct({
  allowances: describe(
    Schema.NullOr(PlanAllowancesSchema),
    "The plan's limits. Null on a server that does not bill."
  ),
  current: describe(
    UsageSchema,
    "What each limit counts now, as the billing page shows it."
  ),
  days: describe(
    Schema.Array(UsageDaySchema),
    "Every day of the period, oldest first."
  ),
  period: describe(UsagePeriodSchema, "The days the report covers."),
  plan: describe(
    Schema.NullOr(PlanSchema),
    "The workspace's plan. Null on a server that does not bill."
  ),
  sharedWith: describe(
    Schema.NullOr(UsageSharingSchema),
    "For a workspace a partner owns, whose channels count against the plan of the partner's home workspace. Null otherwise."
  ),
  totals: describe(UsageTotalsSchema, "The period's usage, added up."),
}).annotate({
  description:
    "What a workspace used against its plan, now and day by day (UTC). Counts only: nothing here is priced or limits anything.",
  identifier: "WorkspaceUsageReport",
});

export type WorkspaceUsageReport = typeof WorkspaceUsageReportSchema.Type;

export const TenantUsageSchema = Schema.Struct({
  assistantImages: describe(
    Schema.Int,
    "The images the writing assistant made with the server's model over the period, on a server that bills (0 elsewhere)."
  ),
  assistantRequests: describe(
    Schema.Int,
    "The requests sent to the writing assistant over the period, as the daily snapshots copied them."
  ),
  byPlatform: byPlatform("The period's posts, by platform."),
  channelDays: describe(
    Int64Schema,
    "The period's days' `channels` added up, the days without a snapshot left out."
  ),
  channels: describe(
    Schema.Int,
    "The channels the workspace itself has connected now."
  ),
  daysCounted: describe(Schema.Int, "How many days `channelDays` counts."),
  managedAds: describe(Schema.Int, managedAds),
  externalId: describe(
    Schema.NullOr(Schema.String),
    "The partner's own id for its customer. Null for the home workspace and a workspace given none."
  ),
  home: describe(
    Schema.Boolean,
    "Whether this is the partner's home workspace, whose plan the others share."
  ),
  mediaStorage: describe(
    Schema.NullOr(ByteCountSchema),
    "The bytes of media stored, as the period's latest snapshot found them. Null when no day of the period has one."
  ),
  meteredPosts: describe(Schema.Array(MeteredPostsSchema), meteredPosts),
  name: describe(Schema.String, "The workspace's name."),
  outboundMessages: describe(
    Schema.Int,
    "The inbox messages sent over the period, comment replies included, on a server that bills (0 elsewhere)."
  ),
  publishedPosts: describe(
    Schema.Int,
    "The posts that went out over the period, one per channel."
  ),
  workspaceId: describe(
    Schema.String.annotate({ format: "uuid" }),
    "The workspace's id."
  ),
}).annotate({
  description:
    "One workspace of a partner's usage report, its home workspace or one it owns for a customer, and what it used over the period.",
  identifier: "TenantUsage",
});

export type TenantUsage = typeof TenantUsageSchema.Type;

export const TenantUsagePageSchema = Schema.Struct({
  next: describe(
    Schema.NullOr(Schema.String),
    "What to pass as `before` for the next page. Null on the last page."
  ),
  total: describe(
    Schema.Int,
    "How many workspaces the partner owns, its home workspace left out."
  ),
  workspaces: describe(
    Schema.Array(TenantUsageSchema),
    "The page's workspaces, newest first, as the list of the partner's workspaces orders them. The home workspace comes first, on the first page only."
  ),
}).annotate({
  description: "A page of a partner's workspaces and what each used.",
  identifier: "TenantUsagePage",
});

export type TenantUsagePage = typeof TenantUsagePageSchema.Type;

export const PartnerUsageReportDaySchema = Schema.Struct({
  byPlatform: byPlatform(
    "The day's posts by platform, in the workspaces that still exist."
  ),
  channels: describe(
    Schema.NullOr(Schema.Int),
    "The channels connected across the partner's home workspace and every workspace it owned at the end of the day. Null for a day the server kept no count of."
  ),
  day: describe(CalendarDaySchema, "The day, in UTC."),
  publishedPosts: describe(
    Schema.Int,
    "The posts that went out that day, one per channel, in the workspaces that still exist."
  ),
  workspaces: describe(
    Schema.NullOr(Schema.Int),
    "The workspaces the partner owned at the end of the day, those offboarded since included. Null for a day without a count."
  ),
}).annotate({
  description:
    "A day (UTC) of a partner's usage, across the workspaces it holds.",
  identifier: "PartnerUsageReportDay",
});

export type PartnerUsageReportDay = typeof PartnerUsageReportDaySchema.Type;

export const PartnerHoldingsSchema = Schema.Struct({
  channels: describe(
    Schema.Int,
    "The channels connected across its home workspace and every workspace it owns, which its plan's channel limit counts."
  ),
  workspaces: describe(
    Schema.Int,
    "The workspaces it owns, its home workspace left out."
  ),
}).annotate({
  description: "What a partner holds now.",
  identifier: "PartnerHoldings",
});

export type PartnerHoldings = typeof PartnerHoldingsSchema.Type;

export const PartnerUsageReportSchema = Schema.Struct({
  allowances: describe(
    Schema.NullOr(PlanAllowancesSchema),
    "The limits of the home workspace's plan. Null on a server that does not bill."
  ),
  current: describe(
    Schema.NullOr(PartnerHoldingsSchema),
    "What the account holds now. Null on a page after the first, which answers its own workspaces alone."
  ),
  days: describe(
    Schema.NullOr(Schema.Array(PartnerUsageReportDaySchema)),
    "Every day of the period, oldest first. Null on a page after the first."
  ),
  period: describe(UsagePeriodSchema, "The days the report covers."),
  plan: describe(
    Schema.NullOr(PlanSchema),
    "The home workspace's plan. Null on a server that does not bill."
  ),
  totals: describe(
    Schema.NullOr(UsageTotalsSchema),
    "The period's usage across every workspace that still exists, with `channelDays` from the partner's daily counts. Null on a page after the first."
  ),
  workspaces: describe(
    TenantUsagePageSchema,
    "A page of the partner's workspaces, with what each used."
  ),
}).annotate({
  description:
    "What a partner account used across the workspaces it holds, day by day (UTC), and per workspace. Counts only: nothing here is priced or limits anything.",
  identifier: "PartnerUsageReport",
});

export type PartnerUsageReport = typeof PartnerUsageReportSchema.Type;

/** The period and the page of a partner's usage report. */
const from = Schema.optionalKey(CalendarDaySchema).annotateKey({
  description: `The first day of the period, in UTC. Left out with \`to\`, the period is the ${String(defaultUsageRangeDays)} days that end today.`,
});

const to = Schema.optionalKey(CalendarDaySchema).annotateKey({
  description: `The last day of the period, in UTC. The period holds ${String(maxUsageRangeDays)} days at most, both ends included.`,
});

export const partnerUsageQuery = {
  before: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The `next` of the page before, as it was answered, for the next page. The first page when left out.",
    })
  ),
  from,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ maximum: maxWorkspacePageSize, minimum: 1 })
    ).annotate({
      description: `How many workspaces to answer, from 1 to ${String(maxWorkspacePageSize)}. ${String(defaultWorkspacePageSize)} when left out.`,
    })
  ),
  to,
};

/** What both copies of the partner's report answer. */
export const partnerUsageDescription = `Answers what the partner account uses across the workspaces it holds, from \`from\` to \`to\` (UTC days, both included, at most ${maxUsageRangeDays}; by default the ${defaultUsageRangeDays} days that end today), and per workspace. \`current\` is what it holds now: the workspaces it owns and the channels connected across them and its home workspace, which its plan's channel limit counts. Each day gives the workspaces it owned and the channels connected across them as the daily count found them at 23:41 UTC (null for a day without a count), and the posts that went out in the workspaces that still exist. \`workspaces\` is a page of its workspaces with each one's external id, the channels it connected itself now, and over the period its channel-days, posts by platform, requests to the writing assistant, latest media storage and, for each calendar month the period touches, posts on platforms that bill the server per post: newest first, ${defaultWorkspacePageSize} a page unless \`limit\` (at most ${maxWorkspacePageSize}) says otherwise, in the order and with the cursor of the list of the partner's workspaces (pass \`next\` as \`before\`; anything else is refused, 400); the home workspace comes first, on the first page only, one more than asked. \`current\`, \`days\` and \`totals\`, which cover the whole account, come with the first page only, and are null on the pages after it, which read their own workspaces alone. A workspace offboarded during the period is no longer listed, and its posts leave the sums, as its counts were erased with it; the daily \`workspaces\` and \`channels\` still count it for the days it existed. Kept ${usageRetentionDays} days. Counts only: nothing here is priced or limits anything. On a server that does not bill, \`plan\` and \`allowances\` are null.`;

/** What a workspace has used, against its plan and day by day. */
export class UsageApi extends HttpApiGroup.make("workspace.usage")
  .add(
    HttpApiEndpoint.get("get", "/", {
      error: [Forbidden, InvalidDateRange],
      headers: workspaceHeaders,

      query: { from, to },
      success: WorkspaceUsageReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers what the workspace uses of its plan now, and day by day from \`from\` to \`to\` (UTC days, both included, at most ${maxUsageRangeDays}; by default the ${defaultUsageRangeDays} days that end today): each day's posts that went out, one per channel they went out on, by platform, and its requests to the writing assistant; the channels it connected, its members and the media it stored as the daily snapshot found them shortly after each day ended, null (requests included) for a day the server took no snapshot of, today's among them; then the period's totals, with its channel-days and, for each calendar month it touches, its posts on platforms that bill the server per post, each part of a thread counted as the platform bills it (a thread is one of the day's posts). Usage is kept ${usageRetentionDays} days. Counts only: nothing here is priced or limits anything. On a server that does not bill, \`plan\` and \`allowances\` are null. Needs billing:read.`,
        externalDocs: docsLink(
          "/guides/workspace/billing",
          "Plans and billing"
        ),
        summary: "Get the workspace's usage",
      })
    ),
    HttpApiEndpoint.get("partner", "/partner", {
      error: [
        Forbidden,
        PartnerNotFound,
        InvalidDateRange,
        HttpApiError.BadRequest,
      ],
      headers: workspaceHeaders,

      query: partnerUsageQuery,
      success: PartnerUsageReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `${partnerUsageDescription} For the people of the partner's home workspace: a workspace with no partner account answers 404 \`PartnerNotFound\`. A partner key reads the same at \`GET /api/v1/partner/customer-usage\`. Needs partner:read.`,
        externalDocs: docsLink(
          "/developers/embedding/operate",
          "Run your customers' workspaces"
        ),
        summary: "Get the partner account's usage per customer",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/workspace/usage") {}
