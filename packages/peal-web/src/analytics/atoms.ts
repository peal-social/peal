import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import type { PostPage, PostRow } from "peal-domain-analytics/Snapshots";
import { TimeZone } from "peal-domain-analytics/TimeZone";
import { previousRange } from "peal-domain-analytics/Workspace/Comparison.query";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { domainRuntime } from "#api/atoms.ts";
import { AnalyticsApi, inWorkspace } from "#api/domain.ts";

import { channelSeriesOf, dashboardOf } from "./dashboard.ts";
import type { BestTimes } from "./shapes.ts";

// The analytics model's queries, as the analytics page and a post's page
// read them. Counts change only when the server reads them from the
// platforms, every hour at most, and a query has no live read, so nothing
// here follows: a page reads them once, and again on Retry.

export const analyticsKeys: readonly string[] = ["analytics"];

/** The UTC days a summary covers. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

/** The key of a workspace's range: `<workspace> <from> <to>`. */
export const rangeKey = (workspaceId: string, range: DayRange): string =>
  `${workspaceId} ${range.from} ${range.to}`;

const rangeOf = (key: string) => {
  const [workspaceId = "", from = "", to = ""] = key.split(" ");

  return {
    from: CalendarDay.make(from),
    to: CalendarDay.make(to),
    workspaceId,
  };
};

/** The most pages of posts a report reads: 5,000 posts. */
const maxPages = 10;

/** Every post the workspace published over a range, a page after another. */
const postsOver = (
  workspaceId: string,
  range: { readonly from: CalendarDay; readonly to: CalendarDay },
  socialAccountId: string | null = null
) =>
  Effect.gen(function* read() {
    const analytics = yield* AnalyticsApi.Client;
    const posts: PostRow[] = [];
    let after: string | null = null;

    for (let page = 0; page < maxPages; page += 1) {
      const answer: PostPage = yield* analytics.Posts(
        {
          ...range,
          after,
          socialAccountId:
            socialAccountId === null
              ? null
              : SocialAccountId.make(socialAccountId),
          take: 500,
        },
        inWorkspace(workspaceId)
      );

      posts.push(...answer.posts);
      after = answer.cursor;

      if (after === null) {
        break;
      }
    }

    return posts;
  });

/** The workspace's dashboard over a range (`rangeKey`). */
export const dashboardAtom = Atom.family((key: string) => {
  const { from, to, workspaceId } = rangeOf(key);
  const options = inWorkspace(workspaceId);

  return domainRuntime
    .atom(
      Effect.gen(function* read() {
        const analytics = yield* AnalyticsApi.Client;
        const before = previousRange({ from, to });

        const [compared, days, previousDays, posts, engagement] =
          yield* Effect.all(
            [
              analytics.Comparison({ from, to }, options),
              analytics.Days({ from, to }, options),
              analytics.Days(before, options),
              postsOver(workspaceId, { from, to }),
              analytics.Engagement({ from, to }, options),
            ],
            { concurrency: 4 }
          );

        return dashboardOf({
          compared,
          days: days.days,
          engagement: engagement.days,
          from,
          posts,
          previousDays: previousDays.days,
          to,
        });
      })
    )
    .pipe(Atom.withReactivity(analyticsKeys));
});

/** The key of one account's series: `<workspace> <account> <from> <to>`. */
export const seriesKey = (
  workspaceId: string,
  socialAccountId: string,
  range: DayRange
): string => `${workspaceId} ${socialAccountId} ${range.from} ${range.to}`;

/** One account's numbers day by day over a range (`seriesKey`). */
export const channelSeriesAtom = Atom.family((key: string) => {
  const [workspaceId = "", account = "", from = "", to = ""] = key.split(" ");
  const range = { from: CalendarDay.make(from), to: CalendarDay.make(to) };

  return domainRuntime
    .atom(
      Effect.gen(function* read() {
        const analytics = yield* AnalyticsApi.Client;

        const [history, posts] = yield* Effect.all(
          [
            analytics.SocialAccountSnapshots(
              { ...range, socialAccountId: SocialAccountId.make(account) },
              inWorkspace(workspaceId)
            ),
            postsOver(workspaceId, range, account),
          ],
          { concurrency: 2 }
        );

        return channelSeriesOf(history, range, posts);
      })
    )
    .pipe(Atom.withReactivity(analyticsKeys));
});

/** The key of a reading of best times: `<workspace> <account> <days> <zone>`. */
export const bestTimesKey = (
  workspaceId: string,
  socialAccountId: string,
  days: 30 | 90 | 180,
  timeZone: string
): string => `${workspaceId} ${socialAccountId} ${String(days)} ${timeZone}`;

/** When one account's posts did best (`bestTimesKey`). */
export const bestTimesAtom = Atom.family((key: string) => {
  const [workspaceId = "", account = "", days = "90", zone = "UTC"] =
    key.split(" ");

  const periods = { "180": 180, "30": 30 } as const;
  const period = days === "30" || days === "180" ? periods[days] : 90;

  return domainRuntime
    .atom(
      Effect.gen(function* read() {
        const analytics = yield* AnalyticsApi.Client;

        const found = yield* analytics.BestTimes(
          {
            days: period,
            socialAccountId: SocialAccountId.make(account),
            timeZone: TimeZone.make(zone),
          },
          inWorkspace(workspaceId)
        );

        return {
          best: found.best,
          buckets: found.hours,
          channelId: account,
          enough: found.enough,
          minimumPosts: 20,
          minimumPostsPerHour: 3,
          posts: found.posts,
        } satisfies BestTimes;
      })
    )
    .pipe(Atom.withReactivity(analyticsKeys));
});

/**
 * The platforms this server reads counts on (X only where its reads are
 * on), which a post's rows name as counted or not.
 */
export const countedPlatformsAtom = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    AnalyticsApi.Client.pipe(
      Effect.flatMap((analytics) =>
        analytics.CountedPlatforms({}, inWorkspace(workspaceId))
      )
    )
  )
);

/** The key of a post's counts on one channel: `<workspace> <target>`. */
export const postTargetKey = (workspaceId: string, targetId: string): string =>
  `${workspaceId} ${targetId}`;

/**
 * A post's counts on one channel over time (`postTargetKey`); refused
 * `PostNotFound` while analytics does not follow it there.
 */
export const postSnapshotsAtom = Atom.family((key: string) => {
  const [workspaceId = "", targetId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      AnalyticsApi.Client.pipe(
        Effect.flatMap((analytics) =>
          analytics.PostSnapshots(
            { targetId: PostTargetId.make(targetId) },
            inWorkspace(workspaceId)
          )
        )
      )
    )
    .pipe(Atom.withReactivity(analyticsKeys));
});

/**
 * The address of an export of the range, as CSV: posts, or each account's
 * days. It names no workspace: the request does, in its header.
 */
export const exportUrl = (kind: "posts" | "days", range: DayRange): string =>
  `/api/v1/analytics/export?${new URLSearchParams({
    format: "csv",
    from: range.from,
    kind,
    to: range.to,
  }).toString()}`;

/** The key of a post's latest counts: `<workspace> <target>,<target>…`. */
export const postCountsKey = (
  workspaceId: string,
  targetIds: readonly string[]
): string => `${workspaceId} ${targetIds.join(",")}`;

/**
 * The latest counts of a post on each of its channels (`postCountsKey`),
 * none where analytics follows it nowhere yet: what the paid section puts
 * beside what the post's ads did.
 */
export const postCountsAtom = Atom.family((key: string) => {
  const [workspaceId = "", targets = ""] = key.split(" ");

  return domainRuntime
    .atom(
      AnalyticsApi.Client.pipe(
        Effect.flatMap((analytics) =>
          Effect.forEach(
            targets === "" ? [] : targets.split(","),
            (targetId) =>
              analytics
                .PostSnapshots(
                  { targetId: PostTargetId.make(targetId) },
                  inWorkspace(workspaceId)
                )
                .pipe(
                  Effect.map((history) => ({
                    impressions: history.latest?.impressions ?? null,
                    likes: history.latest?.likes ?? null,
                    readAt: history.refreshedAt,
                    replies: history.latest?.comments ?? null,
                    reposts: history.latest?.shares ?? null,
                    targetId,
                  })),
                  Effect.catchTag("PostNotFound", () =>
                    Effect.succeed({
                      impressions: null,
                      likes: null,
                      readAt: null,
                      replies: null,
                      reposts: null,
                      targetId,
                    })
                  )
                ),
            { concurrency: 4 }
          )
        )
      )
    )
    .pipe(Atom.withReactivity(analyticsKeys));
});
