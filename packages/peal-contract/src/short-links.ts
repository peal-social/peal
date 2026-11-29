import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  OpenApi,
} from "effect/http-api";

import { CalendarDaySchema } from "./analytics.ts";
import { Authentication } from "./authentication.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { InvalidDateRange } from "./invalid-date-range.ts";
import { ShortLinkNotFound } from "./short-link-not-found.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** How many days one read of clicks covers at most, both ends included. */
export const maxShortLinkRangeDays = 92;

/** How many days a read covers when not told, ending today (UTC). */
export const defaultShortLinkRangeDays = 30;

/** How many days the server keeps a short link's clicks, day by day. */
export const shortLinkClickRetentionDays = 400;

/** How many links a page holds, unless `limit` says otherwise. */
export const defaultShortLinkPageSize = 50;

/** The most links a page holds. */
export const maxShortLinkPageSize = 100;

export const ShortLinkStatusSchema = Schema.Struct({
  available: Schema.Boolean.annotateKey({
    description:
      "Whether the server has short links: off unless its operator set where they live.",
  }),
  base: Schema.NullOr(Schema.String.annotate({ format: "uri" })).annotateKey({
    description:
      "What every short address starts with; null when short links are not available.",
  }),
  byDefault: Schema.Boolean.annotateKey({
    description:
      "Whether new posts ask for short links unless they say not, whatever makes them: a post that leaves `shortenLinks` out takes it when it is made. On a server without short links, nothing is shortened whatever it says.",
  }),
  shortLength: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "How long a short address is, in UTF-16 code units: only a link longer than this is replaced. Null when short links are not available.",
  }),
}).annotate({
  description:
    "Whether this server shortens links, and what the workspace chose for its new posts.",
  identifier: "ShortLinkStatus",
});

export type ShortLinkStatus = typeof ShortLinkStatusSchema.Type;

export const ShortLinkSettingsSchema = Schema.Struct({
  byDefault: Schema.Boolean.annotateKey({
    description:
      "Whether new posts ask for short links unless they say not (`shortenLinks`).",
  }),
}).annotate({
  description: "The workspace's default for its new posts' links.",
  identifier: "ShortLinkSettings",
});

export type ShortLinkSettings = typeof ShortLinkSettingsSchema.Type;

export const ShortLinkPeriodSchema = Schema.Struct({
  from: CalendarDaySchema.annotateKey({
    description: "The first UTC day clicks were counted on.",
  }),
  to: CalendarDaySchema.annotateKey({
    description: "The last UTC day clicks were counted on, included.",
  }),
}).annotate({
  description: "The UTC days clicks were counted over, both included.",
  identifier: "ShortLinkPeriod",
});

export const ShortLinkSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the channel the post went out on with the link.",
  }),
  clicks: Schema.Int.annotateKey({
    description: "The clicks counted over the period asked.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the short link was created, in UTC (ISO 8601).",
  }),
  destination: Schema.String.annotateKey({
    description: "Where the link leads: the address the post's text held.",
  }),
  disabled: Schema.Boolean.annotateKey({
    description:
      "Whether the server's staff turned the link off: it then answers 410.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The short link's id.",
  }),
  part: Schema.Int.annotateKey({
    description:
      "The part of the post the link is in: 0 for the post itself, then the parts of its thread.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post the link went out with.",
  }),
  shortUrl: Schema.NullOr(
    Schema.String.annotate({ format: "uri" })
  ).annotateKey({
    description:
      "The short address, on this server's base; null once the server has none.",
  }),
  targetId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the post's target on the channel, as the post lists it in `targets`.",
  }),
}).annotate({
  description:
    "A short address a post went out with on one channel, and how many visits it had over the period. The count is approximate: automated readers are left out by their names, and nothing about the visitors is kept.",
  identifier: "ShortLink",
});

export type ShortLink = typeof ShortLinkSchema.Type;

export const ShortLinkPageSchema = Schema.Struct({
  items: Schema.Array(ShortLinkSchema).annotateKey({
    description: "The page's short links, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: "Pass it as `cursor` for the next page; null on the last one.",
  }),
  period: ShortLinkPeriodSchema.annotateKey({
    description: "The days the clicks were counted over.",
  }),
}).annotate({
  description: "A page of the workspace's short links, with their clicks.",
  identifier: "ShortLinkPage",
});

export type ShortLinkPage = typeof ShortLinkPageSchema.Type;

export const ShortLinkDaySchema = Schema.Struct({
  clicks: Schema.Int.annotateKey({
    description: "The clicks counted that day.",
  }),
  day: CalendarDaySchema.annotateKey({ description: "The UTC day." }),
}).annotate({
  description: "A day's clicks of one short link.",
  identifier: "ShortLinkDay",
});

export const ShortLinkReportSchema = Schema.Struct({
  days: Schema.Array(ShortLinkDaySchema).annotateKey({
    description: "The link's clicks each day of the period, oldest first.",
  }),
  link: ShortLinkSchema.annotateKey({ description: "The short link." }),
  period: ShortLinkPeriodSchema.annotateKey({
    description: "The days the clicks were counted over.",
  }),
}).annotate({
  description: "One short link, with its clicks each day of the period.",
  identifier: "ShortLinkReport",
});

export type ShortLinkReport = typeof ShortLinkReportSchema.Type;

const counted = `Clicks are counted by UTC day and kept ${shortLinkClickRetentionDays} days; a request from an automated reader (a crawler, a link preview), a prefetch or a HEAD is redirected but not counted, so the figure is approximate, and nothing about the visitor is kept.`;

const period = `from \`from\` to \`to\` (UTC days, both included, at most ${maxShortLinkRangeDays}; by default the ${defaultShortLinkRangeDays} days that end today)`;

const fromParameter = Schema.optionalKey(CalendarDaySchema).annotateKey({
  description: `The first UTC day to count clicks on, YYYY-MM-DD. The period is at most ${String(maxShortLinkRangeDays)} days, both ends included; the ${String(defaultShortLinkRangeDays)} days that end today when left out.`,
});

const toParameter = Schema.optionalKey(CalendarDaySchema).annotateKey({
  description: "The last UTC day to count clicks on, YYYY-MM-DD, included.",
});

/**
 * The short links a workspace's posts went out with, and their clicks.
 * Off on a server whose operator set no base for them.
 */
export class ShortLinksApi extends HttpApiGroup.make("links")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      error: [Forbidden],
      headers: workspaceHeaders,

      success: ShortLinkStatusSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers whether this server shortens links (`available`), what a short address starts with (`base`) and how long it is (`shortLength`), and whether the workspace's new posts ask for short links by default (`byDefault`). A post that leaves `shortenLinks` out takes `byDefault` when it is made (the web app, the API, MCP, the command line and feeds alike), and `false` always wins; on a server without short links, nothing is shortened whatever the default. A post that asks goes out with each link written with `http://` or `https://` and longer than a short address replaced by one, one per channel and link, which redirects to it and counts the visit; the text kept stays as written, and Pinterest, Instagram and TikTok always get links as written, as does a link to a channel's own platform. Needs post:read.",
        externalDocs: docsLink(
          "/developers/posting/published#short-links",
          "Short links through the API"
        ),
        summary: "Get the short links' status",
      })
    )
  )
  .add(
    HttpApiEndpoint.put("setDefault", "/settings", {
      error: [Forbidden],
      headers: workspaceHeaders,

      payload: ShortLinkSettingsSchema,
      success: ShortLinkStatusSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Sets whether the workspace's new posts ask for short links unless they say otherwise (`shortenLinks`), whatever makes them: the web app, the API, MCP, the command line and feeds. Each post still chooses for itself, and takes the default when it is made, so a change reaches only posts made after it. Needs organization:update, which owners and admins hold.",
        externalDocs: docsLink(
          "/developers/posting/published#short-links",
          "Short links through the API"
        ),
        summary: "Set the short links' default",
      })
    )
  )
  .add(
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, HttpApiError.BadRequest, InvalidDateRange],
      headers: workspaceHeaders,

      query: {
        channelId: Schema.optionalKey(
          Schema.String.annotate({
            description: "Only the short links of this channel: its id.",
            format: "uuid",
          })
        ),
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "The `nextCursor` of the page before, for the next page.",
          })
        ),
        from: fromParameter,
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxShortLinkPageSize, minimum: 1 })
          ).annotate({
            description: `How many links to answer, from 1 to ${String(maxShortLinkPageSize)}. ${String(defaultShortLinkPageSize)} when left out.`,
          })
        ),
        postId: Schema.optionalKey(
          Schema.String.annotate({
            description: "Only the short links of this post: its id.",
            format: "uuid",
          })
        ),
        to: toParameter,
      },
      success: ShortLinkPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Lists the workspace's short links, newest first, ${defaultShortLinkPageSize} a page unless \`limit\` (at most ${maxShortLinkPageSize}) says otherwise, those of one post (\`postId\`) or one channel (\`channelId\`), each with its clicks ${period}. Pass the page's \`nextCursor\` as \`cursor\` for the next one. ${counted} Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#short-links",
          "Clicks on short links"
        ),
        summary: "List the short links",
      })
    )
  )
  .add(
    HttpApiEndpoint.get("get", "/:linkId", {
      error: [Forbidden, InvalidDateRange, ShortLinkNotFound],
      headers: workspaceHeaders,
      params: {
        linkId: Schema.String.annotate({
          description: "The short link's id, as `links.list` answers it.",
          format: "uuid",
        }),
      },
      query: { from: fromParameter, to: toParameter },
      success: ShortLinkReportSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers one short link with its clicks each day ${period}, oldest first. ${counted} Needs analytics:read.`,
        externalDocs: docsLink(
          "/guides/engage/analytics#short-links",
          "Clicks on short links"
        ),
        summary: "Get a short link",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/links") {}
