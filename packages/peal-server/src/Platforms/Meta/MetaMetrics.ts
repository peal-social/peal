import {
  getIGMedia,
  getIGUser,
  getPage,
  getPagePost,
  listIGMediaInsights,
  listIGUserForIGOnlyAPIInsights,
  listIGUserForIGOnlyAPIMedia,
  listIGUserInsights,
  listIGUserMedia,
  listPageInsights,
  listPagePostInsights,
  listPagePublishedPosts,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import {
  getMediaInsights,
  getUserThreadsInsights,
  listUserThreads,
} from "@distilled.cloud/meta-threads/meta-threads";
import type { MetaThreadsOpContext } from "@distilled.cloud/meta-threads/Protocol";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { maxCount, type SocialAccountDay } from "peal-domain-analytics/Metrics";
import type { Platform } from "peal-domain-analytics/Platform";
import { type PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type {
  ExternalPlatformPost,
  MetricsAdapter,
  ReadCall,
} from "../../Analytics/MetricsAdapters.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import {
  type As,
  decoded,
  type Failed,
  graph,
  instantOf,
  type MetaApp,
  type MetaHosts,
  refusalOf,
  threads,
} from "./Graph.ts";
import { metaSettings } from "./MetaSettings.ts";

// The metrics of Facebook Pages, Instagram and Threads (old server's
// `analytics/infrastructure/platforms/meta/` and `instagram/`, on this
// contract). A post's counts are its node's (reactions, comments and
// shares on Facebook; likes and comments on Instagram) and its insights'
// (impressions, reach, clicks, saves, shares), the insights read apart so
// a post without them still counts; Threads gives all of them as
// insights. An account's counters are its node's, and its days the
// insights the platform dates (views and reach a day, the last 30 days).
// Ids and counts only. Meta's refusal of the token is `TokenRefused`; a
// permission the token lacks makes the account unreadable (paused) and
// marks nothing; a limit, an outage or no answer puts the read off; a
// post gone is missing.

const Insights = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      values: Schema.Struct({
        value: Schema.optional(Schema.Json),
        end_time: Schema.optional(Schema.String),
      }).pipe(Schema.Array, Schema.optional),
      total_value: Schema.optional(Schema.Struct({ value: Schema.optional(Schema.Json) })),
    }),
  ),
});
type Insights = typeof Insights.Type;

const Summary = Schema.optional(
  Schema.Struct({
    summary: Schema.optional(Schema.Struct({ total_count: Schema.optional(Schema.Finite) })),
  }),
);
const FacebookPost = Schema.Struct({
  reactions: Summary,
  comments: Summary,
  shares: Schema.optional(Schema.Struct({ count: Schema.optional(Schema.Finite) })),
});
const FacebookPage = Schema.Struct({
  followers_count: Schema.optional(Schema.Finite),
  fan_count: Schema.optional(Schema.Finite),
});
const InstagramMedia = Schema.Struct({
  like_count: Schema.optional(Schema.Finite),
  comments_count: Schema.optional(Schema.Finite),
});
const InstagramUser = Schema.Struct({
  followers_count: Schema.optional(Schema.Finite),
  follows_count: Schema.optional(Schema.Finite),
  media_count: Schema.optional(Schema.Finite),
});
const FacebookPostList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      created_time: Schema.optional(Schema.String),
      permalink_url: Schema.optional(Schema.String),
      reactions: Summary,
      comments: Summary,
      shares: Schema.optional(Schema.Struct({ count: Schema.optional(Schema.Finite) })),
    }),
  ),
});
const InstagramMediaList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      timestamp: Schema.optional(Schema.String),
      permalink: Schema.optional(Schema.String),
      media_product_type: Schema.optional(Schema.String),
      like_count: Schema.optional(Schema.Finite),
      comments_count: Schema.optional(Schema.Finite),
    }),
  ),
});
const ThreadsList = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      timestamp: Schema.optional(Schema.String),
      permalink: Schema.optional(Schema.String),
    }),
  ),
});

const metaInstant = (raw: string | undefined): DateTime.Utc | null => {
  const at = instantOf(raw);
  return at === null ? null : Option.getOrNull(DateTime.make(at));
};

/** A count Meta gave, bounded; null where it gave none. */
const countOf = (value: Schema.Json | undefined): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) && value >= 0
    ? Math.min(Math.round(value), maxCount)
    : null;

/** An insight's lifetime value, or its total. */
const insight = (insights: Insights | null, name: string): number | null => {
  const found = insights?.data.find((each) => each.name === name);
  if (found === undefined) return null;
  return countOf(found.total_value?.value ?? found.values?.at(-1)?.value);
};

/** The days an insight of period `day` dated, as UTC days. */
const daysOf = (
  insights: Insights | null,
  views: string | null,
  reach: string | null,
): ReadonlyArray<SocialAccountDay> => {
  const byDay = new Map<string, { views: number | null; reach: number | null }>();
  const add = (name: string | null, field: "views" | "reach") => {
    if (name === null) return;
    for (const value of insights?.data.find((each) => each.name === name)?.values ?? []) {
      const at = instantOf(value.end_time);
      if (at === null) continue;
      // Meta dates a day by its end (the next midnight, Pacific time): the day counted is the one before.
      const day = DateTime.formatIso(DateTime.makeUnsafe(at.getTime() - 86_400_000)).slice(0, 10);
      const entry = byDay.get(day) ?? { views: null, reach: null };
      entry[field] = countOf(value.value);
      byDay.set(day, entry);
    }
  };
  add(views, "views");
  add(reach, "reach");
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-31)
    .map(([day, counts]) => ({ day: CalendarDay.make(day), ...counts }));
};

/** What a refused read means for analytics. */
const refusedRead = (failed: Failed): TokenRefused | PutOff | Unreadable => {
  if (failed._tag !== "Answered") return PutOff.make();
  const refusal = refusalOf(failed);
  if (refusal._tag === "token")
    return refusal.permission ? Unreadable.make({ reason: "paused" }) : TokenRefused.make();
  return PutOff.make();
};

/** A post's read failure: gone is missing, a token or a limit as above, anything else this post's alone. */
const postFailed = (
  failed: Failed,
): Effect.Effect<PostFound, TokenRefused | PutOff | Unreadable> => {
  if (failed._tag === "Answered") {
    const refusal = refusalOf(failed);
    if (refusal._tag === "gone") return Effect.succeed({ _tag: "Missing" });
    if (refusal._tag === "refused") return Effect.succeed({ _tag: "Failed" });
  }
  if (failed._tag === "Unreadable") return Effect.succeed({ _tag: "Failed" });
  return Effect.fail(refusedRead(failed));
};

const lastMonth = (now: DateTime.Utc) => ({
  since: String(
    Math.floor(DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.days(30))) / 1000),
  ),
  until: String(Math.floor(DateTime.toEpochMillis(now) / 1000)),
});

/** Facebook Pages', Instagram's and Threads' readers, as `as(secret)` reaches each. */
export const metaMetrics = (settings: {
  readonly meta: MetaApp | null;
  readonly hosts: MetaHosts;
}) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const { hosts } = settings;
    const onGraph = <A, E extends { readonly _tag: string }>(
      as: As,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
    ) => graph(as)(effect).pipe(Effect.provideService(PlatformHttp, http));
    const onThreads = <A, E extends { readonly _tag: string }>(
      secret: Secret,
      effect: Effect.Effect<A, E, MetaThreadsOpContext>,
    ) =>
      threads(
        secret.accessToken,
        hosts.threadsGraph,
      )(effect).pipe(Effect.provideService(PlatformHttp, http));
    const optional = <A>(effect: Effect.Effect<A, Failed>) =>
      effect.pipe(
        Effect.map((value): A | null => value),
        Effect.catch((failed) => {
          // Insights a token may not read are none; a refused token is still the token's.
          const refusal = refusedRead(failed);
          return refusal._tag === "TokenRefused" ? Effect.fail(refusal) : Effect.succeed(null);
        }),
      );

    const facebookAs = (secret: Secret): As => ({
      token: secret.accessToken,
      origin: hosts.facebookGraph,
      proofOf: settings.meta,
    });
    const instagramAs = (secret: Secret): As =>
      secret.account?.server === "instagramLogin"
        ? { token: secret.accessToken, origin: hosts.instagramGraph, proofOf: null }
        : { token: secret.accessToken, origin: hosts.facebookGraph, proofOf: settings.meta };

    const facebook: MetricsAdapter = {
      post: (call: ReadCall & { readonly platformPostId: string }) =>
        Effect.gen(function* () {
          const as = facebookAs(call.secret);
          const node = yield* onGraph(
            as,
            getPagePost({
              page_post_id: call.platformPostId,
              fields: [
                "reactions.summary(total_count).limit(0)",
                "comments.summary(total_count).limit(0)",
                "shares",
              ],
            }),
          ).pipe(Effect.flatMap(decoded(FacebookPost)));
          const insights = yield* optional(
            onGraph(
              as,
              listPagePostInsights({
                page_post_id: call.platformPostId,
                metric: [
                  "post_impressions",
                  "post_impressions_unique",
                  "post_clicks",
                  "post_video_views",
                ],
              }),
            ).pipe(Effect.flatMap(decoded(Insights))),
          );

          const found: PostFound = {
            _tag: "Counted",
            metrics: {
              likes: countOf(node.reactions?.summary?.total_count) ?? 0,
              comments: countOf(node.comments?.summary?.total_count) ?? 0,
              shares: countOf(node.shares?.count) ?? 0,
              quotes: null,
              impressions: insight(insights, "post_impressions"),
              clicks: insight(insights, "post_clicks"),
              reach: insight(insights, "post_impressions_unique"),
              saves: null,
              views: insight(insights, "post_video_views"),
            },
          };
          return found;
        }).pipe((self) =>
          Effect.catchIf(
            self,
            (failed): failed is TokenRefused => failed._tag === "TokenRefused",
            (refused) => Effect.fail(refused),
            postFailed,
          ),
        ),
      socialAccount: (call: ReadCall) =>
        Effect.gen(function* () {
          const as = facebookAs(call.secret);
          const page = yield* onGraph(
            as,
            getPage({
              page_id: call.secret.account?.id ?? "me",
              fields: ["followers_count", "fan_count"],
            }),
          ).pipe(Effect.flatMap(decoded(FacebookPage)));
          const now = yield* DateTime.now;
          const insights = yield* optional(
            onGraph(
              as,
              listPageInsights({
                page_id: call.secret.account?.id ?? "me",
                metric: ["page_impressions", "page_impressions_unique"],
                period: "day",
                ...lastMonth(now),
              }),
            ).pipe(Effect.flatMap(decoded(Insights))),
          );

          return {
            counters: {
              followers: countOf(page.followers_count ?? page.fan_count),
              following: null,
              posts: null,
            },
            days: daysOf(insights, "page_impressions", "page_impressions_unique"),
          };
        }).pipe(
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusedRead(failed),
          ),
        ),
      listPosts: (call) =>
        onGraph(
          facebookAs(call.secret),
          listPagePublishedPosts({
            page_id: call.secret.account?.id ?? "me",
            limit: Math.min(Math.max(1, call.limit), 100),
            fields: [
              "id",
              "created_time",
              "permalink_url",
              "reactions.summary(total_count).limit(0)",
              "comments.summary(total_count).limit(0)",
              "shares",
            ],
          }),
        ).pipe(
          Effect.flatMap(decoded(FacebookPostList)),
          Effect.mapBoth({
            onFailure: refusedRead,
            onSuccess: (listed): ReadonlyArray<ExternalPlatformPost> =>
              listed.data.flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
                const publishedAt = metaInstant(item.created_time);
                if (publishedAt === null) return [];
                return [
                  {
                    platformPostId: item.id,
                    permalink: item.permalink_url ?? null,
                    publishedAt,
                    metrics: {
                      likes: countOf(item.reactions?.summary?.total_count) ?? 0,
                      comments: countOf(item.comments?.summary?.total_count) ?? 0,
                      shares: countOf(item.shares?.count) ?? 0,
                      quotes: null,
                      impressions: null,
                      clicks: null,
                      reach: null,
                      saves: null,
                      views: null,
                    },
                  },
                ];
              }),
          }),
        ),
    };

    const instagram: MetricsAdapter = {
      post: (call) =>
        Effect.gen(function* () {
          const as = instagramAs(call.secret);
          const media = yield* onGraph(
            as,
            getIGMedia({
              ig_media_id: call.platformPostId,
              fields: ["like_count", "comments_count"],
            }),
          ).pipe(Effect.flatMap(decoded(InstagramMedia)));
          const insights = yield* optional(
            onGraph(
              as,
              listIGMediaInsights({
                ig_media_id: call.platformPostId,
                metric: ["reach", "views", "saved", "shares"],
              }),
            ).pipe(Effect.flatMap(decoded(Insights))),
          );

          const views = insight(insights, "views");
          const found: PostFound = {
            _tag: "Counted",
            metrics: {
              likes: countOf(media.like_count) ?? 0,
              comments: countOf(media.comments_count) ?? 0,
              shares: insight(insights, "shares") ?? 0,
              quotes: null,
              impressions: views,
              clicks: null,
              reach: insight(insights, "reach"),
              saves: insight(insights, "saved"),
              views,
            },
          };
          return found;
        }).pipe((self) =>
          Effect.catchIf(
            self,
            (failed): failed is TokenRefused => failed._tag === "TokenRefused",
            (refused) => Effect.fail(refused),
            postFailed,
          ),
        ),
      socialAccount: (call) =>
        Effect.gen(function* () {
          const as = instagramAs(call.secret);
          const accountId = call.secret.account?.id ?? "me";
          const user = yield* onGraph(
            as,
            getIGUser({
              ig_user_id: accountId,
              fields: ["followers_count", "follows_count", "media_count"],
            }),
          ).pipe(Effect.flatMap(decoded(InstagramUser)));
          const now = yield* DateTime.now;
          const asked = { metric: ["reach"], period: "day", ...lastMonth(now) };
          // Instagram Login's node is the Instagram-only user, on its own host; the same edge.
          const read =
            call.secret.account?.server === "instagramLogin"
              ? listIGUserForIGOnlyAPIInsights({ ig_user_for_ig_only_api_id: accountId, ...asked })
              : listIGUserInsights({ ig_user_id: accountId, ...asked });
          const insights = yield* optional(
            onGraph(as, read).pipe(Effect.flatMap(decoded(Insights))),
          );

          return {
            counters: {
              followers: countOf(user.followers_count),
              following: countOf(user.follows_count),
              posts: countOf(user.media_count),
            },
            days: daysOf(insights, null, "reach"),
          };
        }).pipe(
          Effect.mapError((failed) =>
            failed._tag === "TokenRefused" ? failed : refusedRead(failed),
          ),
        ),
      listPosts: (call) => {
        const as = instagramAs(call.secret);
        const accountId = call.secret.account?.id ?? "me";
        const limit = Math.min(Math.max(1, call.limit), 100);
        const fields = [
          "id",
          "timestamp",
          "permalink",
          "media_product_type",
          "like_count",
          "comments_count",
        ];
        const read: Effect.Effect<unknown, Failed> =
          call.secret.account?.server === "instagramLogin"
            ? onGraph(
                as,
                listIGUserForIGOnlyAPIMedia({
                  ig_user_for_ig_only_api_id: accountId,
                  limit,
                  fields,
                }),
              )
            : onGraph(as, listIGUserMedia({ ig_user_id: accountId, limit, fields }));
        return read.pipe(
          Effect.flatMap(decoded(InstagramMediaList)),
          Effect.mapBoth({
            onFailure: refusedRead,
            onSuccess: (listed): ReadonlyArray<ExternalPlatformPost> =>
              listed.data.flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
                if (item.media_product_type === "STORY") return [];
                const publishedAt = metaInstant(item.timestamp);
                if (publishedAt === null) return [];
                return [
                  {
                    platformPostId: item.id,
                    permalink: item.permalink ?? null,
                    publishedAt,
                    metrics: {
                      likes: countOf(item.like_count) ?? 0,
                      comments: countOf(item.comments_count) ?? 0,
                      shares: 0,
                      quotes: null,
                      impressions: null,
                      clicks: null,
                      reach: null,
                      saves: null,
                      views: null,
                    },
                  },
                ];
              }),
          }),
        );
      },
    };

    const threadsReader: MetricsAdapter = {
      post: (call) =>
        onThreads(
          call.secret,
          getMediaInsights({
            threads_media_id: call.platformPostId,
            metric: ["views", "likes", "replies", "reposts", "quotes", "shares"],
          }),
        ).pipe(
          Effect.flatMap(decoded(Insights)),
          Effect.map((insights): PostFound => {
            const views = insight(insights, "views");
            return {
              _tag: "Counted",
              metrics: {
                likes: insight(insights, "likes") ?? 0,
                comments: insight(insights, "replies") ?? 0,
                shares: (insight(insights, "reposts") ?? 0) + (insight(insights, "shares") ?? 0),
                quotes: insight(insights, "quotes"),
                impressions: views,
                clicks: null,
                reach: null,
                saves: null,
                views,
              },
            };
          }),
          Effect.catch(postFailed),
        ),
      socialAccount: (call) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const insights = yield* onThreads(
            call.secret,
            getUserThreadsInsights({
              threads_user_id: call.secret.account?.id ?? "me",
              metric: ["views", "followers_count"],
              ...lastMonth(now),
            }),
          ).pipe(Effect.flatMap(decoded(Insights)));

          return {
            counters: {
              followers: insight(insights, "followers_count"),
              following: null,
              posts: null,
            },
            days: daysOf(insights, "views", null),
          };
        }).pipe(Effect.mapError(refusedRead)),
      listPosts: (call) =>
        onThreads(
          call.secret,
          listUserThreads({
            threads_user_id: call.secret.account?.id ?? "me",
            limit: Math.min(Math.max(1, call.limit), 100),
            fields: ["id", "timestamp", "permalink"],
          }),
        ).pipe(
          Effect.flatMap(decoded(ThreadsList)),
          Effect.mapBoth({
            onFailure: refusedRead,
            onSuccess: (listed): ReadonlyArray<ExternalPlatformPost> =>
              listed.data.flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
                const publishedAt = metaInstant(item.timestamp);
                if (publishedAt === null) return [];
                return [
                  {
                    platformPostId: item.id,
                    permalink: item.permalink ?? null,
                    publishedAt,
                    metrics: null,
                  },
                ];
              }),
          }),
        ),
    };

    return { facebook, instagram, threads: threadsReader };
  });

/** The metrics registry's entry: the readers of Meta's platforms whose apps are set. */
export const metaMetricsEntry = Effect.gen(function* () {
  const settings = yield* metaSettings;
  const readers = yield* metaMetrics({ meta: settings.meta, hosts: settings.hosts });

  const entry: Partial<Record<Platform, MetricsAdapter>> = {};
  if (settings.meta !== null) entry.facebook = readers.facebook;
  if (settings.meta !== null || settings.instagram !== null) entry.instagram = readers.instagram;
  if (settings.threads !== null) entry.threads = readers.threads;
  return entry;
});
