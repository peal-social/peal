import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  commandHeaders,
  InvalidCursor,
  InvalidDateRange,
  ShortLinkNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";

// The former contract's short-links group (src/short-links.ts on main),
// with a link identified by its code instead of a UUID.

// What the API promises. The contract depends on no model, so these repeat
// the short links model's own limits, and peal-server's
// test/Contract.test.ts fails when the two part.
export const maxShortLinkPageSize = 100;
export const defaultShortLinkPageSize = 50;
/** The most days one request counts clicks over. */
export const maxClickRangeDays = 92;
/** The days a request without `from` and `to` counts: those that end today. */
export const defaultClickRangeDays = 30;

export const ShortLinkStatusSchema = Schema.Struct({
  available: Schema.Boolean,
  base: Schema.NullOr(Schema.String),
  byDefault: Schema.Boolean,
  shortLength: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "ShortLinkStatus" });

export const ShortLinkSettingsSchema = Schema.Struct({ byDefault: Schema.Boolean }).annotate({
  identifier: "ShortLinkSettings",
});

export const ShortLinkPeriodSchema = Schema.Struct({ from: CalendarDay, to: CalendarDay }).annotate(
  {
    identifier: "ShortLinkPeriod",
  },
);

export const ShortLinkSchema = Schema.Struct({
  socialAccountId: Schema.String,
  clicks: Schema.Int,
  createdAt: Schema.DateTimeUtc,
  destination: Schema.String,
  disabled: Schema.Boolean,
  // What identifies the link: the code at the end of its short address.
  code: Schema.String,
  part: Schema.Int,
  postId: Schema.String,
  shortUrl: Schema.NullOr(Schema.String),
  targetId: Schema.String,
}).annotate({ identifier: "ShortLink" });
export type ShortLinkView = typeof ShortLinkSchema.Type;

export const ShortLinkPageSchema = Schema.Struct({
  items: Schema.Array(ShortLinkSchema),
  // Opaque: pass it as `cursor` for the next page; null on the last one.
  nextCursor: Schema.NullOr(
    Schema.String.annotate({ description: "An opaque cursor for the next page." }),
  ),
  period: ShortLinkPeriodSchema,
}).annotate({ identifier: "ShortLinkPage" });

export const ShortLinkDaySchema = Schema.Struct({ clicks: Schema.Int, day: CalendarDay }).annotate({
  identifier: "ShortLinkDay",
});

export const ShortLinkReportSchema = Schema.Struct({
  days: Schema.Array(ShortLinkDaySchema),
  link: ShortLinkSchema,
  period: ShortLinkPeriodSchema,
}).annotate({ identifier: "ShortLinkReport" });

const period = `from \`from\` to \`to\` (UTC days, both included, at most ${maxClickRangeDays}; by default the ${defaultClickRangeDays} days that end today)`;

export class ShortLinksGroup extends HttpApiGroup.make("links")
  .add(
    HttpApiEndpoint.get("status", "/status", {
      headers: workspaceHeaders,
      success: ShortLinkStatusSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get the short links' status",
        description:
          "Answers whether this server shortens links, what a short address starts with and how long it is, and whether the workspace's new posts ask for short links by default. Needs post:read.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put("setDefault", "/settings", {
      headers: commandHeaders,
      payload: ShortLinkSettingsSchema,
      success: ShortLinkStatusSchema,
      error: workspaceErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Set the short links' default",
        description:
          "Sets whether the workspace's new posts ask for short links unless they say otherwise. Needs organization:update.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: {
        socialAccountId: Schema.optionalKey(Schema.String),
        cursor: Schema.optionalKey(
          Schema.String.annotate({ description: "The `nextCursor` of the page before, as given." }),
        ),
        from: Schema.optionalKey(CalendarDay),
        limit: Schema.optionalKey(
          Schema.FiniteFromString.pipe(
            Schema.decodeTo(
              Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxShortLinkPageSize })),
            ),
          ),
        ),
        postId: Schema.optionalKey(Schema.String),
        to: Schema.optionalKey(CalendarDay),
      },
      success: ShortLinkPageSchema,
      error: [...workspaceErrors, InvalidCursor, InvalidDateRange],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the short links",
        description: `Lists the workspace's short links, newest first, ${defaultShortLinkPageSize} a page unless \`limit\` says otherwise, each with its clicks ${period}. Pass the page's opaque \`nextCursor\` as \`cursor\` for the next one. A link is identified by its code. Needs analytics:read.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:code", {
      headers: workspaceHeaders,
      params: { code: Schema.String },
      query: { from: Schema.optionalKey(CalendarDay), to: Schema.optionalKey(CalendarDay) },
      success: ShortLinkReportSchema,
      error: [...workspaceErrors, InvalidDateRange, ShortLinkNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a short link",
        description: `Answers one short link with its clicks each day ${period}, oldest first. Needs analytics:read.`,
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      description: "Shortened links created for posts, with click counts and destination URLs.",
      externalDocs: docsLink("/peal-creative/posts/published", "Short links"),
      override: tagLabel("Short links"),
    }),
  )
  .prefix("/api/v1/links") {}
