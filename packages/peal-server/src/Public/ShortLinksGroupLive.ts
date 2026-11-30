import { type CalendarDay, calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostId } from "peal-domain-shared/Post.id";
import { type ClickRange, clickRangeOf, daysIn } from "peal-domain-short-links/Clicks/ClickRange";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import { codeLength, ShortCode } from "peal-domain-short-links/Link/Link.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ShortLinkBase, shortUrlOf } from "../ShortLinks/ShortLinkBase.ts";
import {
  ConsistencyTimeout,
  InvalidClickRange,
  InvalidCursor,
  MissingPermission,
  NotFound,
  RpcClientError,
  SecondStepRequired,
  Unauthorized,
  WorkspaceNotFound,
  atSurface,
  workspaceOf,
} from "./Domain.ts";
import { ShortLinkNotFound } from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { defaultShortLinkPageSize, type ShortLinkView } from "peal-contract/ShortLinksGroup";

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

/**
 * The links group: each handler calls the short-links Api in process with the
 * request's headers, so the model's Session, decide, validate and query
 * handler judge the caller, then maps the answer and the rejections to the
 * contract.
 */
export const ShortLinksGroupLive = HttpApiBuilder.group(PublicApi, "links", (handlers) =>
  Effect.gen(function* () {
    const { base } = yield* ShortLinkBase;
    const links = yield* ShortLinksApi.Client;
    const statusOf = (byDefault: boolean) => ({
      available: Option.isSome(base),
      base: Option.getOrNull(Option.map(base, (url) => url.href)),
      byDefault,
      shortLength: Option.getOrNull(Option.map(base, (url) => url.href.length + codeLength)),
    });
    const shortUrl = (code: string) => Option.getOrNull(Option.map(base, (url) => shortUrlOf(url, code)));
    const linkView = (row: Omit<ListedLink, "clicks">, clicks: number): ShortLinkView => ({
      socialAccountId: row.socialAccountId,
      clicks,
      createdAt: row.createdAt,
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
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const state = yield* links.Default.get(workspaceId, { headers: atSurface("api", request.headers) }).pipe(
            Effect.catchTags({ Unauthorized, WorkspaceNotFound, SecondStepRequired, MissingPermission, RpcClientError, ConsistencyTimeout }),
          );
          return statusOf(state?.byDefault ?? false);
        }),
      )
      .handle(
        "setDefault",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          // Strong, so a status read straight after it sees the new default.
          const receipt = yield* links
            .ChooseDefault(
              { workspaceId, byDefault: payload.byDefault },
              { headers: atSurface("api", request.headers), consistency: "strong" },
            )
            .pipe(Effect.catchTags({ Unauthorized, WorkspaceNotFound, SecondStepRequired, MissingPermission, RpcClientError, ConsistencyTimeout }));
          return statusOf(receipt.reply.byDefault);
        }),
      )
      .handle(
        "list",
        Effect.fn(function* ({ query, request }) {
          // The query does not answer the days it counted: the period is worked out again here.
          const range = yield* rangeAsked(query).pipe(Effect.catchTags({ InvalidClickRange }));
          const page = yield* links
            .List(
              {
                ...(query.socialAccountId === undefined ? {} : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.postId === undefined ? {} : { postId: PostId.make(query.postId) }),
                ...(query.from === undefined ? {} : { from: query.from }),
                ...(query.to === undefined ? {} : { to: query.to }),
              },
              {
                headers: atSurface("api", request.headers),
                take: query.limit ?? defaultShortLinkPageSize,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
              },
            )
            .pipe(
              Effect.catchTags({
                Unauthorized,
                WorkspaceNotFound,
                SecondStepRequired,
                MissingPermission,
                InvalidClickRange,
                InvalidCursor,
                RpcClientError,
                ConsistencyTimeout,
              }),
            );
          return {
            items: page.entries.map((row) => linkView(row, row.clicks)),
            nextCursor: page.cursor,
            period: periodOf(range),
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ params, query, request }) {
          const code = yield* Schema.decodeUnknownEffect(ShortCode)(params.code).pipe(
            Effect.mapError(() => new ShortLinkNotFound({ code: "short_link_not_found" })),
          );
          const range = yield* rangeAsked(query).pipe(Effect.catchTags({ InvalidClickRange }));
          const link = yield* links.Clicks.get(code, { headers: atSurface("api", request.headers) }).pipe(
            Effect.catchTags({ Unauthorized, WorkspaceNotFound, SecondStepRequired, MissingPermission, LinkNotFound: NotFound, RpcClientError, ConsistencyTimeout }),
          );
          if (
            link === null ||
            link.workspaceId === null ||
            link.socialAccountId === null ||
            link.postId === null ||
            link.targetId === null ||
            link.part === null ||
            link.destination === null ||
            link.createdAt === null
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
            socialAccountId: link.socialAccountId,
            postId: link.postId,
            targetId: link.targetId,
            part: link.part,
            destination: link.destination,
            createdAt: link.createdAt,
            disabled: link.disabled,
          };
          let total = 0;
          for (const { clicks } of days) total += clicks;
          return { days, link: linkView(row, total), period: periodOf(range) };
        }),
      );
  }),
);
