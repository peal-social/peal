import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { PostMetrics } from "../src/Metrics.ts";
import {
  encodeDeltaCursor,
  parseDeltaCursor,
  type PostHistory,
  type PostRow,
} from "../src/Snapshots.ts";
import { contentDecayOf } from "../src/Workspace/ContentDecay.query.ts";
import { postingFrequencyOf } from "../src/Workspace/PostingFrequency.query.ts";

const t = (iso: string) => DateTime.makeUnsafe(iso);
const day = (iso: string) => CalendarDay.make(iso);

const metrics = (overrides: Partial<PostMetrics> = {}): PostMetrics => ({
  likes: 0,
  comments: 0,
  shares: 0,
  quotes: null,
  impressions: null,
  clicks: null,
  reach: null,
  saves: null,
  views: null,
  ...overrides,
});

const postRow = (id: string, publishedAt: string, latest: PostMetrics | null): PostRow => ({
  targetId: PostTargetId.make(id),
  postId: PostId.make(`post-${id}`),
  workspaceId: WorkspaceId.make("ws-derived"),
  socialAccountId: SocialAccountId.make("acc-derived"),
  platform: "instagram",
  platformPostId: `native-${id}`,
  permalink: null,
  source: "peal",
  publishedAt: t(publishedAt),
  untracked: null,
  refreshedAt: latest === null ? null : t(publishedAt),
  latest,
});

describe("derived analytics: delta cursor, content decay, and posting frequency", () => {
  it("roundtrips delta watermarks and rejects malformed cursors", () => {
    const encoded = encodeDeltaCursor({
      pAt: 1_762_000_000_000,
      pId: "target:1/a",
      aAt: 1_762_000_005_000,
      aId: "acc:2",
    });
    expect(parseDeltaCursor(encoded)).toStrictEqual({
      pAt: 1_762_000_000_000,
      pId: "target:1/a",
      aAt: 1_762_000_005_000,
      aId: "acc:2",
    });
    expect(parseDeltaCursor("not-a-delta-cursor")).toBeUndefined();
    expect(parseDeltaCursor("d1:-1:x|0:y")).toBeUndefined();
    expect(parseDeltaCursor("d1:abc:x|0:y")).toBeUndefined();
  });

  it("computes contentDecayOf buckets preserving null for empty buckets and unreported metrics", () => {
    const h1: PostHistory = {
      ...postRow(
        "t1",
        "2026-11-01T10:00:00Z",
        metrics({ likes: 100, impressions: 1000, views: 800 }),
      ),
      snapshots: [
        {
          at: t("2026-11-01T11:00:00Z"), // 1h -> 20% of final 100
          metrics: metrics({ likes: 20, impressions: 200, views: 160 }),
        },
        {
          at: t("2026-11-02T10:00:00Z"), // 24h -> 80% of final 100
          metrics: metrics({ likes: 80, impressions: 800, views: 640 }),
        },
        {
          at: t("2026-11-04T10:00:00Z"), // 72h -> 100%
          metrics: metrics({ likes: 100, impressions: 1000, views: 800 }),
        },
      ],
    };
    const h2: PostHistory = {
      ...postRow("t2", "2026-11-02T10:00:00Z", metrics({ likes: 50 })),
      snapshots: [
        {
          at: t("2026-11-02T11:00:00Z"), // 1h -> 60% of final 50, no impressions/views
          metrics: metrics({ likes: 30 }),
        },
      ],
    };

    const report = contentDecayOf([h1, h2]);
    expect(report.totalPosts).toBe(2);
    const b1h = report.buckets.find((b) => b.label === "1h");
    expect(b1h).toStrictEqual({
      label: "1h",
      hoursSincePublish: 1,
      sampleSize: 2,
      averageEngagement: 25,
      averagePercentOfFinal: 40,
      averageImpressions: 200,
      averageViews: 160,
      averageEngagementRate: 10,
    });
    const b2h = report.buckets.find((b) => b.label === "2h");
    expect(b2h).toStrictEqual({
      label: "2h",
      hoursSincePublish: 2,
      sampleSize: 0,
      averageEngagement: null,
      averagePercentOfFinal: null,
      averageImpressions: null,
      averageViews: null,
      averageEngagementRate: null,
    });
    const b24h = report.buckets.find((b) => b.label === "24h");
    expect(b24h?.averagePercentOfFinal).toBe(80);
    expect(b24h?.sampleSize).toBe(1);
  });

  it("computes postingFrequencyOf weeks, frequency tiers, and Pearson correlation (null under 3 active weeks)", () => {
    const range = { from: day("2026-10-05"), to: day("2026-10-25") }; // 3 ISO weeks: Oct 5, Oct 12, Oct 19
    // Week 1: 1 post (avg eng 10), Week 2: 2 posts (avg eng 20), Week 3: 3 posts (avg eng 30) -> perfect r = 1
    const rows: ReadonlyArray<PostRow> = [
      postRow("w1-1", "2026-10-06T12:00:00Z", metrics({ likes: 10, impressions: 100 })),
      postRow("w2-1", "2026-10-13T12:00:00Z", metrics({ likes: 20, impressions: 200 })),
      postRow("w2-2", "2026-10-14T12:00:00Z", metrics({ likes: 20, impressions: 200 })),
      postRow("w3-1", "2026-10-20T12:00:00Z", metrics({ likes: 30, impressions: 300 })),
      postRow("w3-2", "2026-10-21T12:00:00Z", metrics({ likes: 30, impressions: 300 })),
      postRow("w3-3", "2026-10-22T12:00:00Z", metrics({ likes: 30, impressions: 300 })),
    ];

    const report = postingFrequencyOf(range, rows);
    expect(report.totalWeeks).toBe(3);
    expect(report.activeWeeks).toBe(3);
    expect(report.averagePostsPerWeek).toBe(2);
    expect(report.correlation).toBe(1);
    expect(report.buckets.find((b) => b.bucket === "1-2/wk")?.weeks).toBe(2);
    expect(report.buckets.find((b) => b.bucket === "3-5/wk")?.weeks).toBe(1);
    expect(report.buckets.find((b) => b.bucket === "6-10/wk")?.averageEngagement).toBeNull();

    // Under 3 active weeks -> correlation must be null (never 0 or NaN).
    const sparse = postingFrequencyOf(range, rows.slice(0, 2));
    expect(sparse.activeWeeks).toBe(2);
    expect(sparse.correlation).toBeNull();
  });
});
