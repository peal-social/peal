import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  CalendarDay,
  type ClickRange,
  clickRangeOf,
  calendarDayOf,
  daysIn,
  defaultClickRangeDays,
  instantOf,
  maxClickRangeDays,
} from "../src/Clicks/clickRange.ts";
import type { ReportRow } from "../src/Clicks/LinkIndex.ts";
import { ChannelId, PostId, WorkspaceId } from "../src/ids.ts";
import { codeLength, ShortCode } from "../src/ShortCode.ts";
import { WorkspaceApi } from "../src/WorkspaceApi.api.ts";
import { actorFrom } from "./Session.ts";
import { ShortLinkBase, shortUrlOf } from "./ShortLinkBase.ts";

// ---------------------------------------------------------------------------
// The contract, as packages/peal-contract/src/short-links.ts declares it
// (copied, with its errors: forbidden.ts, invalid-date-range.ts,
// short-link-not-found.ts, error-envelope.ts, workspace-header.ts).
// ---------------------------------------------------------------------------

const errorEnvelope = {
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
};

/** The credentials are valid, but do not allow this. */
export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  {
    ...errorEnvelope,
    // The contract types it with its PermissionSchema literals.
    permission: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.Literals(["missingPermission", "wrongWorkspace"])),
  },
  { httpApiStatus: 403 },
) {}

/** No credentials, or none the server accepts (the contract's Authentication middleware). */
export class Unauthenticated extends Schema.TaggedError<Unauthenticated>()(
  "Unauthenticated",
  { ...errorEnvelope },
  { httpApiStatus: 401 },
) {}

export class InvalidDateRange extends Schema.TaggedError<InvalidDateRange>()(
  "InvalidDateRange",
  { ...errorEnvelope },
  { httpApiStatus: 400 },
) {}

export class ShortLinkNotFound extends Schema.TaggedError<ShortLinkNotFound>()(
  "ShortLinkNotFound",
  { ...errorEnvelope },
  { httpApiStatus: 404, description: "The workspace has no short link with this code." },
) {}

const maxShortLinkPageSize = 100;
const defaultShortLinkPageSize = 50;

const workspaceHeaders = { "peal-workspace": Schema.optionalKey(Schema.String) };

export const ShortLinkStatusSchema = Schema.Struct({
  available: Schema.Boolean,
  base: Schema.NullOr(Schema.String),
  byDefault: Schema.Boolean,
  shortLength: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "ShortLinkStatus" });

export const ShortLinkSettingsSchema = Schema.Struct({ byDefault: Schema.Boolean }).annotate({
  identifier: "ShortLinkSettings",
});

export const ShortLinkPeriodSchema = Schema.Struct({ from: CalendarDay, to: CalendarDay }).annotate({
  identifier: "ShortLinkPeriod",
});

export const ShortLinkSchema = Schema.Struct({
  channelId: Schema.String,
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
type ShortLinkView = typeof ShortLinkSchema.Type;

export const ShortLinkPageSchema = Schema.Struct({
  items: Schema.Array(ShortLinkSchema),
  // Opaque: pass it as `cursor` for the next page; null on the last one.
  nextCursor: Schema.NullOr(Schema.String.annotate({ description: "An opaque cursor for the next page." })),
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
      error: [Forbidden, Unauthenticated],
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
      headers: workspaceHeaders,
      payload: ShortLinkSettingsSchema,
      success: ShortLinkStatusSchema,
      error: [Forbidden, Unauthenticated],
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
        channelId: Schema.optionalKey(Schema.String),
        cursor: Schema.optionalKey(Schema.String.annotate({ description: "The `nextCursor` of the page before, as given." })),
        from: Schema.optionalKey(CalendarDay),
        limit: Schema.optionalKey(
          Schema.NumberFromString.pipe(
            Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxShortLinkPageSize }))),
          ),
        ),
        postId: Schema.optionalKey(Schema.String),
        to: Schema.optionalKey(CalendarDay),
      },
      success: ShortLinkPageSchema,
      error: [Forbidden, Unauthenticated, HttpApiError.BadRequest, InvalidDateRange],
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
      error: [Forbidden, Unauthenticated, InvalidDateRange, ShortLinkNotFound],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Get a short link",
        description: `Answers one short link with its clicks each day ${period}, oldest first. Needs analytics:read.`,
      }),
    ),
  )
  .prefix("/api/v1/links") {}

export class PublicApi extends HttpApi.make("PealPublic").add(ShortLinksGroup) {}

// ---------------------------------------------------------------------------
// The handlers: each calls WorkspaceApi in process with the request's
// headers, so the domain's Session, decide, validate and query handler judge
// the caller, then maps the answer and the rejections to the contract.
// ---------------------------------------------------------------------------

/**
 * The domain's rejections and middleware errors, as the contract writes
 * them, for `Effect.catchTags`. An RpcClientError is the server's fault, as
 * a database error is today, and so is a
 * ConsistencyTimeout: a defect.
 */
const contractErrors = {
  Unauthorized: () => Effect.fail(new Unauthenticated({ code: "unauthenticated" })),
  MissingPermission: ({ permission }: { readonly permission: string }) =>
    Effect.fail(new Forbidden({ code: "forbidden", reason: "missingPermission", permission })),
  InvalidClickRange: ({ maxDays }: { readonly maxDays: number }) =>
    Effect.fail(
      new InvalidDateRange({
        code: "invalid_date_range",
        message: `The range of days ends before it starts, or spans more than ${maxDays} days.`,
      }),
    ),
  InvalidCursor: () => Effect.fail(new HttpApiError.BadRequest()),
  ShortLinkNotFound: () => Effect.fail(new ShortLinkNotFound({ code: "short_link_not_found" })),
  RpcClientError: (error: unknown) => Effect.die(error),
  ConsistencyTimeout: (error: unknown) => Effect.die(error),
} as const;
const { Unauthorized, MissingPermission, InvalidClickRange, InvalidCursor, RpcClientError, ConsistencyTimeout } =
  contractErrors;
const NotFound = contractErrors.ShortLinkNotFound;

/** The workspace a request acts in: its header, else the credential's (the spike's actor header). */
// No credential at all is a 401 before anything else, as the contract's Authentication middleware answers.
const workspaceOf = Effect.fn(function* (headers: Headers.Headers, asked: string | undefined) {
  const actor = actorFrom(headers);
  if (Option.isNone(actor)) return yield* new Unauthenticated({ code: "unauthenticated" });
  const workspaceId = Option.fromUndefinedOr(asked).pipe(
    Option.orElse(() => (actor.value._tag === "Member" ? Option.some(actor.value.workspaceId) : Option.none())),
  );
  if (Option.isNone(workspaceId)) {
    return yield* new Forbidden({ code: "forbidden", reason: "wrongWorkspace" });
  }
  return WorkspaceId.make(workspaceId.value);
});

const rangeAsked = (query: { readonly from?: CalendarDay; readonly to?: CalendarDay }) =>
  DateTime.now.pipe(
    Effect.flatMap((now) =>
      Effect.fromResult(
        clickRangeOf(
          {
            from: Option.map(Option.fromUndefinedOr(query.from), instantOf),
            to: Option.map(Option.fromUndefinedOr(query.to), instantOf),
          },
          now,
        ),
      ),
    ),
  );

const periodOf = (range: ClickRange) => ({ from: calendarDayOf(range.from), to: calendarDayOf(range.to) });

export const PublicApiLive = HttpApiBuilder.group(PublicApi, "links", (handlers) =>
  Effect.gen(function* () {
    const { base } = yield* ShortLinkBase;
    // One in-process client for the life of the process (`WorkspaceApi.layerClientInProcess`).
    const links = yield* WorkspaceApi.Client;
    const statusOf = (byDefault: boolean) => ({
      available: Option.isSome(base),
      base: Option.getOrNull(Option.map(base, (url) => url.href)),
      byDefault,
      shortLength: Option.getOrNull(Option.map(base, (url) => url.href.length + codeLength)),
    });
    const shortUrl = (code: string) => Option.getOrNull(Option.map(base, (url) => shortUrlOf(url, code)));
    const linkView = (row: Omit<ReportRow, "clicks">, clicks: number): ShortLinkView => ({
      channelId: row.channelId,
      clicks,
      createdAt: row.issuedAt,
      destination: row.destination,
      disabled: row.disabled,
      code: row.code,
      part: row.part,
      postId: row.postId,
      shortUrl: shortUrl(row.code),
      targetId: row.targetId,
    });

    return handlers
      .handle(
        "status",
        Effect.fn(
          function* ({ headers, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            const state = yield* links.ShortLinkDefault.get(workspaceId, { headers: request.headers }).pipe(
              Effect.catchTags({ Unauthorized, MissingPermission, RpcClientError, ConsistencyTimeout }),
            );
            return statusOf(state?.byDefault ?? false);
          },

        ),
      )
      .handle(
        "setDefault",
        Effect.fn(
          function* ({ headers, payload, request }) {
            const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
            yield* links
              .ChooseShortLinkDefault(
                { workspaceId, byDefault: payload.byDefault },
                { headers: request.headers, consistency: "strong" },
              )
              .pipe(Effect.catchTags({ Unauthorized, MissingPermission, RpcClientError, ConsistencyTimeout }));
            return statusOf(payload.byDefault);
          },

        ),
      )
      .handle(
        "list",
        Effect.fn(
          function* ({ query, request }) {
            // The query does not answer the days it counted: the period is worked out again here.
            const range = yield* rangeAsked(query).pipe(Effect.catchTags({ InvalidClickRange }));
            const page = yield* links
              .ShortLinkReport(
                {
                  ...(query.channelId === undefined ? {} : { channelId: ChannelId.make(query.channelId) }),
                  ...(query.postId === undefined ? {} : { postId: PostId.make(query.postId) }),
                  ...(query.from === undefined ? {} : { from: query.from }),
                  ...(query.to === undefined ? {} : { to: query.to }),
                },
                {
                  headers: request.headers,
                  take: query.limit ?? defaultShortLinkPageSize,
                  ...(query.cursor === undefined ? {} : { after: query.cursor }),
                },
              )
              .pipe(Effect.catchTags({ Unauthorized, MissingPermission, InvalidClickRange, InvalidCursor, RpcClientError, ConsistencyTimeout }));
            return {
              items: page.entries.map((row) => linkView(row, row.clicks)),
              nextCursor: page.cursor,
              period: periodOf(range),
            };
          },

        ),
      )
      .handle(
        "get",
        Effect.fn(
          function* ({ params, query, request }) {
            const code = yield* Schema.decodeUnknownEffect(ShortCode)(params.code).pipe(
              Effect.mapError(() => new ShortLinkNotFound({ code: "short_link_not_found" })),
            );
            const range = yield* rangeAsked(query).pipe(Effect.catchTags({ InvalidClickRange }));
            const link = yield* links.ShortLinkClicks.get(code, { headers: request.headers }).pipe(
              Effect.catchTags({ Unauthorized, MissingPermission, ShortLinkNotFound: NotFound, RpcClientError, ConsistencyTimeout }),
            );
            if (
              link === null ||
              link.workspaceId === null ||
              link.channelId === null ||
              link.postId === null ||
              link.targetId === null ||
              link.part === null ||
              link.destination === null ||
              link.issuedAt === null
            ) {
              return yield* new ShortLinkNotFound({ code: "short_link_not_found" });
            }
            const days = Array.from({ length: daysIn(range) }, (_, index) => {
              const day = calendarDayOf(DateTime.add(range.from, { days: index }));
              return { day, clicks: link.days[day] ?? 0 };
            });
            const row = {
              code,
              workspaceId: link.workspaceId,
              channelId: link.channelId,
              postId: link.postId,
              targetId: link.targetId,
              part: link.part,
              destination: link.destination,
              issuedAt: link.issuedAt,
              disabled: link.disabled,
            };
            let total = 0;
            for (const { clicks } of days) total += clicks;
            return { days, link: linkView(row, total), period: periodOf(range) };
          },

        ),
      );
  }),
);

/** The public API's handlers over the hosted model and its session middleware. */
export const PublicApiHandlers = Layer.mergeAll(PublicApiLive);
