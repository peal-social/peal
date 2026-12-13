import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import {
  defaultAnalyticsPostsPageSize,
  defaultDashboardPostsLimit,
  maxAnalyticsTagFilter,
} from "peal-contract/AnalyticsGroup";
import {
  InvalidCursor,
  InvalidDateRange,
  InvalidRequest,
  PostNotFound,
  SocialAccountNotFound,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import type { Range } from "peal-domain-analytics/Range";
import {
  type Cursor,
  maxPage,
  type PostPage,
  type PostRow,
  type SocialAccountHistory,
} from "peal-domain-analytics/Snapshots";
import { minimumPosts, minimumPostsPerHour } from "peal-domain-analytics/SocialAccount/BestTimes";
import { TimeZone } from "peal-domain-analytics/TimeZone";
import {
  PostIndex,
  parseCursor as parsePostIndexCursor,
} from "peal-domain-publishing/Post/PostIndex";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { contentTypes, exportLines } from "../Analytics/Export.ts";
import { ExternalSync } from "../Analytics/ExternalSync.ts";
import { GoogleInsights } from "../Analytics/GoogleInsights.ts";
import { MetaInsights } from "../Analytics/MetaInsights.ts";
import {
  buildDailyMetrics,
  buildDashboard,
  buildFollowerStats,
  decodePostsCursor,
  paginatePosts,
  resolveRange,
  toPublicPost,
  toPublicTimeline,
} from "../Analytics/PublicReports.ts";
import { SocialPlatformInsights } from "../Analytics/SocialPlatformInsights.ts";
import { answer, atSurface, decodeWith, workspaceOf } from "./Domain.ts";
import { PublicMiddlewareLive } from "./Middleware.ts";

const invalidRange = ({ maxDays }: { readonly maxDays: number }) =>
  InvalidDateRange.make({
    message: `The range of days must run forwards and cover ${maxDays} days at most.`,
  });

/** Collects every tracked post row in `range` (optionally scoped to one account) through the member Api. */
const allPostsInRange = (
  analytics: Effect.Success<typeof AnalyticsApi.Client>,
  headers: Headers.Headers,
  range: Range,
  socialAccountId?: SocialAccountId,
) =>
  Effect.gen(function* () {
    const collected: Array<PostRow> = [];
    let after: Cursor | null = null;
    do {
      const page: PostPage = yield* analytics
        .Posts(
          {
            from: range.from,
            to: range.to,
            ...(socialAccountId === undefined ? {} : { socialAccountId }),
            after,
            take: maxPage,
          },
          { headers },
        )
        .pipe(answer({ InvalidRange: invalidRange }));
      collected.push(...page.posts);
      after = page.cursor;
    } while (after !== null);

    return collected;
  });

/** Resolves all workspace post ids carrying at least one of `tagIds`. */
const postIdsForTags = (
  index: Effect.Success<typeof PostIndex>,
  workspaceId: WorkspaceId,
  tagIds: ReadonlyArray<TagId>,
) =>
  Effect.gen(function* () {
    const ids = new Set<string>();
    let after: Option.Option<
      ReturnType<typeof parsePostIndexCursor> extends Option.Option<infer T> ? T : never
    > = Option.none();
    for (;;) {
      const page = yield* index.page(
        workspaceId,
        { tagIds, sort: "createdDesc" },
        { after, take: 100 },
      );
      for (const row of page.entries) ids.add(row.postId);
      if (page.cursor === null) break;
      const parsed = parsePostIndexCursor(page.cursor);
      if (Option.isNone(parsed)) break;
      after = parsed;
    }

    return ids;
  });

/**
 * The analytics group (`/api/v1/analytics/*`): every read goes through the
 * analytics member Api with the caller's own headers (reading Peal's synced
 * snapshot store — never burning platform API quotas on reads).
 */
const Group = HttpApiBuilder.group(PublicApi, "analytics", (handlers) =>
  Effect.gen(function* () {
    const analytics = yield* AnalyticsApi.Client;
    const postIndex = yield* PostIndex;
    const externalSync = yield* ExternalSync;
    const metaInsights = yield* MetaInsights;
    const googleInsights = yield* GoogleInsights;
    const socialPlatformInsights = yield* SocialPlatformInsights;

    return handlers
      .handle(
        "export",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const { kind, format, from, to } = query;
          const read = yield* Stream.runCollect(
            exportLines(kind, format, { from, to }, atSurface("api", request.headers)),
          ).pipe(answer({ InvalidRange: invalidRange }));

          return HttpServerResponse.text(read.join(""), {
            contentType: contentTypes[format],
            headers: {
              "cache-control": "private, no-store",
              "content-disposition": `attachment; filename="analytics-${kind}-${from}-${to}.${format}"`,
            },
          });
        }),
      )
      .handle(
        "posts",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);

          const sort = query.sort ?? "publishedAt";
          const order = query.order ?? "desc";
          const limit = query.limit ?? defaultAnalyticsPostsPageSize;
          const cursor =
            query.cursor === undefined ? undefined : decodePostsCursor(query.cursor, sort, order);
          if (query.cursor !== undefined && cursor === undefined) {
            return yield* InvalidCursor.make({});
          }

          const rawTags =
            query.tags === undefined
              ? undefined
              : query.tags
                  .split(",")
                  .map((each) => each.trim())
                  .filter((each) => each !== "");
          if (rawTags !== undefined && rawTags.length > maxAnalyticsTagFilter) {
            return yield* InvalidRequest.make({
              field: "query.tags",
              issues: [
                {
                  path: ["query", "tags"],
                  message: `At most ${maxAnalyticsTagFilter} tag ids may be given.`,
                },
              ],
            });
          }

          const rows = yield* allPostsInRange(
            analytics,
            apiHeaders,
            range,
            query.socialAccountId === undefined
              ? undefined
              : SocialAccountId.make(query.socialAccountId),
          );

          const sourceFilter = query.source ?? "all";
          let filtered = rows
            .filter((row) => query.platform === undefined || row.platform === query.platform)
            .map((row) => toPublicPost(row))
            .filter((post) => sourceFilter === "all" || post.source === sourceFilter);

          if (rawTags !== undefined) {
            if (rawTags.length === 0) {
              filtered = [];
            } else {
              const allowedPostIds = yield* postIdsForTags(
                postIndex,
                workspaceId,
                rawTags.map((id) => TagId.make(id)),
              );
              filtered = filtered.filter(
                (post) => post.postId !== null && allowedPostIds.has(post.postId),
              );
            }
          }

          const page = paginatePosts(filtered, { sort, order, cursor, limit });
          return {
            items: page.items,
            nextCursor: page.nextCursor,
            period: range,
          };
        }),
      )
      .handle(
        "postTimeline",
        Effect.fn(function* ({ headers, params, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const history = yield* analytics
            .PostTimeline(
              {
                id: params.postId,
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
              },
              { headers: apiHeaders },
            )
            .pipe(
              answer({
                PostNotFound: () => PostNotFound.make({ postId: params.postId }),
              }),
            );

          return toPublicTimeline(history);
        }),
      )
      .handle(
        "dashboard",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);

          const [compared, daysResult, posts] = yield* Effect.all(
            [
              analytics
                .Comparison(range, { headers: apiHeaders })
                .pipe(answer({ InvalidRange: invalidRange })),
              analytics
                .Days(range, { headers: apiHeaders })
                .pipe(answer({ InvalidRange: invalidRange })),
              allPostsInRange(
                analytics,
                apiHeaders,
                range,
                query.socialAccountId === undefined
                  ? undefined
                  : SocialAccountId.make(query.socialAccountId),
              ),
            ],
            { concurrency: 1 },
          );

          return buildDashboard({
            range,
            compared,
            days: daysResult.days,
            posts,
            ...(query.socialAccountId === undefined
              ? {}
              : { socialAccountId: query.socialAccountId }),
            ...(query.platform === undefined ? {} : { platform: query.platform }),
            topPostsLimit: query.topPostsLimit ?? defaultDashboardPostsLimit,
            recentPostsLimit: query.recentPostsLimit ?? defaultDashboardPostsLimit,
          });
        }),
      )
      .handle(
        "dailyMetrics",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);

          const [daysResult, posts] = yield* Effect.all(
            [
              analytics
                .Days(range, { headers: apiHeaders })
                .pipe(answer({ InvalidRange: invalidRange })),
              allPostsInRange(
                analytics,
                apiHeaders,
                range,
                query.socialAccountId === undefined
                  ? undefined
                  : SocialAccountId.make(query.socialAccountId),
              ),
            ],
            { concurrency: 1 },
          );

          const scopedDays = daysResult.days.filter(
            (row) =>
              (query.socialAccountId === undefined ||
                row.socialAccountId === query.socialAccountId) &&
              (query.platform === undefined || row.platform === query.platform),
          );
          const scopedPosts = posts.filter(
            (row) =>
              (query.socialAccountId === undefined ||
                row.socialAccountId === query.socialAccountId) &&
              (query.platform === undefined || row.platform === query.platform),
          );

          return {
            period: range,
            days: buildDailyMetrics(range, scopedPosts, scopedDays),
          };
        }),
      )
      .handle(
        "bestTime",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const days = query.days ?? 90;
          const timeZone = yield* decodeWith(TimeZone, ["query", "timeZone"])(
            query.timeZone ?? "UTC",
          );
          const result = yield* analytics
            .BestTimes(
              {
                socialAccountId: SocialAccountId.make(query.socialAccountId),
                days,
                timeZone,
              },
              { headers: apiHeaders },
            )
            .pipe(answer({ SocialAccountNotFound }));

          return {
            socialAccountId: query.socialAccountId,
            days,
            timeZone,
            best: result.best,
            hours: result.hours,
            enough: result.enough,
            posts: result.posts,
            minimumPosts,
            minimumPostsPerHour,
          };
        }),
      )
      .handle(
        "followerStats",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const granularity = query.granularity ?? "daily";

          if (query.socialAccountId !== undefined) {
            const history = yield* analytics
              .SocialAccountSnapshots(
                {
                  socialAccountId: SocialAccountId.make(query.socialAccountId),
                  from: range.from,
                  to: range.to,
                },
                { headers: apiHeaders },
              )
              .pipe(answer({ SocialAccountNotFound, InvalidRange: invalidRange }));
            const histories =
              query.platform !== undefined && history.platform !== query.platform ? [] : [history];
            return buildFollowerStats(range, granularity, histories);
          }

          const summary = yield* analytics
            .Summary(range, { headers: apiHeaders })
            .pipe(answer({ InvalidRange: invalidRange }));
          const matched = summary.socialAccounts.filter(
            (line) => query.platform === undefined || line.platform === query.platform,
          );
          const fetched = yield* Effect.forEach(
            matched,
            (line) =>
              analytics
                .SocialAccountSnapshots(
                  {
                    socialAccountId: line.socialAccountId,
                    from: range.from,
                    to: range.to,
                  },
                  { headers: apiHeaders },
                )
                .pipe(
                  Effect.map((found): SocialAccountHistory | null => found),
                  Effect.catchTag("SocialAccountNotFound", () => Effect.succeed(null)),
                  answer({ InvalidRange: invalidRange }),
                ),
            { concurrency: 8 },
          );

          const histories = fetched.filter(
            (history): history is SocialAccountHistory => history !== null,
          );
          return buildFollowerStats(range, granularity, histories);
        }),
      )
      .handle(
        "externalPosts",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);

          const sort = query.sort ?? "publishedAt";
          const order = query.order ?? "desc";
          const limit = query.limit ?? defaultAnalyticsPostsPageSize;
          const cursor =
            query.cursor === undefined ? undefined : decodePostsCursor(query.cursor, sort, order);
          if (query.cursor !== undefined && cursor === undefined) {
            return yield* InvalidCursor.make({});
          }

          const rows = yield* allPostsInRange(
            analytics,
            apiHeaders,
            range,
            query.socialAccountId === undefined
              ? undefined
              : SocialAccountId.make(query.socialAccountId),
          );

          const filtered = rows
            .filter(
              (row) =>
                row.source === "external" &&
                (query.platform === undefined || row.platform === query.platform),
            )
            .map((row) => toPublicPost(row));
          const page = paginatePosts(filtered, { sort, order, cursor, limit });
          return {
            items: page.items,
            nextCursor: page.nextCursor,
            period: range,
          };
        }),
      )
      .handle(
        "syncExternalPosts",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          // Enforce analytics:read membership permission via the member API before triggering live sync.
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          return yield* externalSync.syncWorkspace({
            workspaceId,
            ...(payload.socialAccountId === undefined
              ? {}
              : { socialAccountId: SocialAccountId.make(payload.socialAccountId) }),
            ...(payload.maxPosts === undefined ? {} : { maxPosts: payload.maxPosts }),
            respectRateLimit: true,
          });
        }),
      )
      .handle(
        "delta",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const page = yield* analytics
            .Delta(
              {
                ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
                ...(query.limit === undefined ? {} : { take: query.limit }),
                ...(query.platform === undefined ? {} : { platform: query.platform }),
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
              },
              { headers: apiHeaders },
            )
            .pipe(answer({ InvalidDeltaCursor: () => InvalidCursor.make({}) }));

          return {
            posts: page.posts.map((row) => toPublicPost(row)),
            socialAccounts: page.socialAccounts.map((account) => ({
              socialAccountId: account.socialAccountId,
              platform: account.platform,
              refreshedAt: account.refreshedAt,
              followers: account.counters.followers,
              following: account.counters.following,
              posts: account.counters.posts,
            })),
            nextCursor: page.cursor,
            hasMore: page.hasMore,
          };
        }),
      )
      .handle(
        "contentDecay",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const source = query.source === undefined || query.source === "all" ? null : query.source;
          const report = yield* analytics
            .ContentDecay(
              {
                from: range.from,
                to: range.to,
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform === undefined ? {} : { platform: query.platform }),
                ...(source === null ? {} : { source }),
              },
              { headers: apiHeaders },
            )
            .pipe(answer({ InvalidRange: invalidRange }));

          return {
            period: range,
            totalPosts: report.totalPosts,
            buckets: [...report.buckets],
          };
        }),
      )
      .handle(
        "postingFrequency",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const source = query.source === undefined || query.source === "all" ? null : query.source;
          const report = yield* analytics
            .PostingFrequency(
              {
                from: range.from,
                to: range.to,
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform === undefined ? {} : { platform: query.platform }),
                ...(source === null ? {} : { source }),
              },
              { headers: apiHeaders },
            )
            .pipe(answer({ InvalidRange: invalidRange }));

          return {
            period: range,
            totalWeeks: report.totalWeeks,
            activeWeeks: report.activeWeeks,
            averagePostsPerWeek: report.averagePostsPerWeek,
            correlation: report.correlation,
            weeks: [...report.weeks],
            buckets: [...report.buckets],
          };
        }),
      )
      .handle(
        "instagramAccountInsights",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* metaInsights.instagramAccountInsights({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "instagramDemographics",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* metaInsights.instagramDemographics({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            metric: query.metric ?? "follower_demographics",
            timeframe: query.timeframe ?? "last_30_days",
          });

          return {
            socialAccountId: params.socialAccountId,
            platform: "instagram" as const,
            ...data,
          };
        }),
      )
      .handle(
        "instagramFollowerHistory",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* metaInsights.instagramFollowerHistory({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "instagramOnlineFollowers",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* metaInsights.instagramOnlineFollowers({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
          });

          return {
            socialAccountId: params.socialAccountId,
            ...data,
          };
        }),
      )
      .handle(
        "facebookPageInsights",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* metaInsights.facebookPageInsights({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "facebookPageDemographics",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* metaInsights.facebookPageDemographics({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
          });

          return {
            socialAccountId: params.socialAccountId,
            platform: "facebook" as const,
            ...data,
          };
        }),
      )
      .handle(
        "facebookPostReactions",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* metaInsights.facebookPostReactions({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            postId: params.postId,
          });

          return {
            socialAccountId: params.socialAccountId,
            ...data,
          };
        }),
      )
      .handle(
        "youtubeChannelInsights",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* googleInsights.youtubeChannelInsights({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "youtubeDailyViews",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const days = yield* googleInsights.youtubeDailyViews({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            days,
          };
        }),
      )
      .handle(
        "youtubeVideoRetention",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* googleInsights.youtubeVideoRetention({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            videoId: params.videoId,
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "youtubeDemographics",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* googleInsights.youtubeDemographics({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "googleBusinessPerformance",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* googleInsights.googleBusinessPerformance({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "googleBusinessSearchKeywords",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const keywords = yield* googleInsights.googleBusinessSearchKeywords({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
            limit: query.limit ?? 50,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            keywords,
          };
        }),
      )
      .handle(
        "tiktokAccountInsights",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* socialPlatformInsights.tiktokAccountInsights({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "tiktokDemographics",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* socialPlatformInsights.tiktokDemographics({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
          });

          return {
            socialAccountId: params.socialAccountId,
            ...data,
          };
        }),
      )
      .handle(
        "linkedinOrganizationInsights",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const now = yield* DateTime.now;
          const { range, invalid } = resolveRange(now, query.from, query.to);
          if (invalid !== undefined) return yield* invalidRange(invalid);
          const data = yield* socialPlatformInsights.linkedinOrganizationInsights({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            range,
          });

          return {
            socialAccountId: params.socialAccountId,
            period: range,
            ...data,
          };
        }),
      )
      .handle(
        "linkedinFollowerDemographics",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* socialPlatformInsights.linkedinFollowerDemographics({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
          });

          return {
            socialAccountId: params.socialAccountId,
            ...data,
          };
        }),
      )
      .handle(
        "linkedinPostReactions",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          yield* analytics.CountedPlatforms({}, { headers: apiHeaders }).pipe(answer({}));
          const data = yield* socialPlatformInsights.linkedinPostReactions({
            workspaceId,
            socialAccountId: SocialAccountId.make(params.socialAccountId),
            postId: params.postId,
          });

          return {
            socialAccountId: params.socialAccountId,
            ...data,
          };
        }),
      );
  }),
);

/** The analytics group, with the middlewares the public API declares. */
export const AnalyticsGroupLive = Group.pipe(Layer.provide(PublicMiddlewareLive));
