import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import type { PostRow, SocialAccountDayRow, Totals } from "peal-domain-analytics/Snapshots";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  channelSeriesOf,
  daysOf,
  dashboardOf,
  followerChangeOf,
  topPostsOf,
} from "#analytics/dashboard.ts";

const day = (text: string) => CalendarDay.make(text);
const mastodon = SocialAccountId.make("a1");
const bluesky = SocialAccountId.make("a2");

const totals = (fields: Partial<Totals> = {}): Totals => ({
  clicks: null,
  comments: 0,
  impressions: null,
  likes: 0,
  posts: 0,
  quotes: null,
  reach: null,
  saves: null,
  shares: 0,
  views: null,
  ...fields,
});

const dayRow = (
  socialAccountId: typeof mastodon,
  date: string,
  followers: number | null,
  views: number | null = null,
): SocialAccountDayRow => ({
  day: day(date),
  followers,
  following: null,
  platform: socialAccountId === mastodon ? "mastodon" : "bluesky",
  posts: null,
  reach: null,
  socialAccountId,
  views,
});

const post = (
  id: string,
  socialAccountId: typeof mastodon,
  publishedAt: string,
  likes: number,
): PostRow => ({
  latest: {
    clicks: null,
    comments: 1,
    impressions: null,
    likes,
    quotes: null,
    reach: null,
    saves: null,
    shares: 2,
    views: null,
  },
  permalink: null,
  platform: "mastodon",
  platformPostId: id,
  postId: PostId.make(`p-${id}`),
  publishedAt: DateTime.makeUnsafe(publishedAt),
  refreshedAt: null,
  socialAccountId,
  source: "peal",
  targetId: PostTargetId.make(`t-${id}`),
  untracked: null,
  workspaceId: WorkspaceId.make("ws_synthetic"),
});

describe(daysOf, () => {
  it("lists every UTC day of a range, both ends included", () => {
    expect(daysOf("2026-10-30", "2026-11-02")).toStrictEqual([
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
  });
});

describe(followerChangeOf, () => {
  it("adds up each account's last reading and how far it moved in the range", () => {
    expect(
      followerChangeOf([
        dayRow(mastodon, "2026-11-02", 110),
        dayRow(mastodon, "2026-11-01", 100),
        dayRow(bluesky, "2026-11-02", 50),
      ]),
    ).toStrictEqual({ current: 160, gained: 10 });
  });

  it("knows nothing where nothing was read", () => {
    expect(followerChangeOf([dayRow(mastodon, "2026-11-01", null)])).toStrictEqual({
      current: null,
      gained: null,
    });
  });
});

describe(topPostsOf, () => {
  it("ranks the posts people did the most with, the most first", () => {
    const ranked = topPostsOf([
      post("1", mastodon, "2026-11-01T10:00:00Z", 2),
      post("2", mastodon, "2026-11-01T11:00:00Z", 20),
    ]);

    expect(ranked.map(({ postId }) => postId)).toStrictEqual(["p-2", "p-1"]);
    expect(ranked[0]?.engagement).toBe(23);
    expect(ranked[0]?.channelId).toBe("a1");
  });
});

describe(dashboardOf, () => {
  const range = { from: day("2026-11-01"), to: day("2026-11-02") };

  const dashboard = dashboardOf({
    compared: {
      current: {
        socialAccounts: [
          {
            followers: 110,
            platform: "mastodon",
            socialAccountId: mastodon,
            totals: totals({ comments: 1, likes: 20, posts: 1, shares: 2 }),
          },
        ],
        totals: totals({ comments: 1, likes: 20, posts: 1, shares: 2 }),
      },
      previous: { socialAccounts: [], totals: totals() },
      previousKept: true,
      previousRange: { from: day("2026-10-30"), to: day("2026-10-31") },
    },
    days: [dayRow(mastodon, "2026-11-01", 100, 40), dayRow(mastodon, "2026-11-02", 110, 60)],
    posts: [post("1", mastodon, "2026-11-02T09:00:00Z", 20)],
    previousDays: [],
    ...range,
  });

  it("puts the range's totals in the screens' words, engagement added up", () => {
    expect(dashboard.totals).toMatchObject({
      engagement: 23,
      likes: 20,
      posts: 1,
      replies: 1,
      reposts: 2,
    });
    expect(dashboard.previous).toStrictEqual({
      from: "2026-10-30",
      to: "2026-10-31",
    });
    expect(dashboard.followers).toStrictEqual({ current: 110, gained: 10 });
  });

  it("gives each day its accounts' numbers and what the day's posts got", () => {
    expect(dashboard.days).toStrictEqual([
      {
        date: "2026-11-01",
        followers: 100,
        likes: 0,
        quotes: 0,
        reach: null,
        replies: 0,
        reposts: 0,
        views: 40,
      },
      {
        date: "2026-11-02",
        followers: 110,
        likes: 20,
        quotes: 0,
        reach: null,
        replies: 1,
        reposts: 2,
        views: 60,
      },
    ]);
  });

  it("groups by channel and by platform", () => {
    expect(dashboard.channels.map(({ channelId }) => channelId)).toStrictEqual(["a1"]);
    expect(dashboard.platforms[0]?.platform).toBe("mastodon");
    expect(dashboard.platforms[0]?.totals.likes).toBe(20);
    expect(dashboard.channels[0]?.previousTotals.posts).toBe(0);
  });

  it("draws one account's series from its history and its posts", () => {
    const series = channelSeriesOf(
      {
        counters: { followers: 110, following: null, posts: null },
        days: [
          { ...dayRow(mastodon, "2026-11-01", 100) },
          { ...dayRow(mastodon, "2026-11-02", 110) },
        ],
        platform: "mastodon",
        refreshedAt: null,
        socialAccountId: mastodon,
        workspaceId: WorkspaceId.make("ws_synthetic"),
      },
      range,
      [
        post("1", mastodon, "2026-11-02T09:00:00Z", 20),
        post("2", bluesky, "2026-11-02T09:00:00Z", 99),
      ],
    );

    expect(series.totals.likes).toBe(20);
    expect(series.days[1]?.likes).toBe(20);
    expect(series.followers).toStrictEqual({ current: 110, gained: 10 });
  });
});
