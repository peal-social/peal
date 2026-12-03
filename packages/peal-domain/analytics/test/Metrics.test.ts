import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { engagementOf, engagementRateOf, PostMetrics } from "../src/Metrics.ts";
import { PostRow, Totals, totalsOf } from "../src/Snapshots.ts";

describe("PostMetrics backward-compatible decoding and engagementRate", () => {
  it("decodes legacy snapshots without a views field as views: null", () => {
    const legacy = {
      likes: 12,
      comments: 3,
      shares: 4,
      quotes: null,
      impressions: 200,
      clicks: 0,
      reach: null,
      saves: 1,
    };
    const decoded = Schema.decodeSync(PostMetrics)(legacy);
    expect(decoded).toStrictEqual({ ...legacy, views: null });
    expect(decoded.clicks).toBe(0);
    expect(decoded.views).toBeNull();
  });

  it("preserves explicit views: 0 distinctly from null", () => {
    const withZero = {
      likes: 0,
      comments: 0,
      shares: 0,
      quotes: null,
      impressions: null,
      clicks: null,
      reach: null,
      saves: null,
      views: 0,
    };
    const decoded = Schema.decodeSync(PostMetrics)(withZero);
    expect(decoded.views).toBe(0);
    expect(decoded.impressions).toBeNull();
  });

  it("decodes legacy Totals without views as views: null and sums views preserving null-vs-zero", () => {
    const legacyTotals = {
      posts: 2,
      likes: 10,
      comments: 2,
      shares: 1,
      quotes: null,
      impressions: 100,
      clicks: null,
      reach: null,
      saves: null,
    };
    expect(Schema.decodeSync(Totals)(legacyTotals).views).toBeNull();

    const noneViews = totalsOf([
      {
        likes: 1,
        comments: 0,
        shares: 0,
        quotes: null,
        impressions: null,
        clicks: null,
        reach: null,
        saves: null,
        views: null,
      },
    ]);
    expect(noneViews.views).toBeNull();

    const someViews = totalsOf([
      {
        likes: 1,
        comments: 0,
        shares: 0,
        quotes: null,
        impressions: null,
        clicks: null,
        reach: null,
        saves: null,
        views: 0,
      },
      {
        likes: 2,
        comments: 0,
        shares: 0,
        quotes: null,
        impressions: null,
        clicks: null,
        reach: null,
        saves: null,
        views: null,
      },
    ]);
    expect(someViews.views).toBe(0);
  });

  it("computes engagementRate transparently with impressions -> reach -> views fallback and null when exposure is absent or zero", () => {
    const base = {
      likes: 10,
      comments: 5,
      shares: 3,
      quotes: 1,
      saves: 1,
      impressions: null,
      clicks: null,
      reach: null,
      views: null,
    } satisfies PostMetrics;

    expect(engagementOf(base)).toBe(20);
    // No exposure -> null, never fabricated 0.
    expect(engagementRateOf(base)).toBeNull();
    // Zero exposure -> null, never NaN or Infinity or fabricated 0.
    expect(engagementRateOf({ ...base, impressions: 0, reach: 0, views: 0 })).toBeNull();
    // Uses impressions when positive.
    expect(engagementRateOf({ ...base, impressions: 400, reach: 200, views: 100 })).toBe(5);
    // Falls back to reach when impressions is null or 0.
    expect(engagementRateOf({ ...base, impressions: null, reach: 200, views: 100 })).toBe(10);
    expect(engagementRateOf({ ...base, impressions: 0, reach: 200, views: 100 })).toBe(10);
    // Falls back to views when impressions and reach are null or 0.
    expect(engagementRateOf({ ...base, impressions: null, reach: null, views: 1000 })).toBe(2);
    // Rounds to 4 decimal places.
    expect(engagementRateOf({ ...base, impressions: 300 })).toBe(6.6667);
  });

  it("decodes legacy PostRow without source as source: 'peal' and supports external rows with null postId", () => {
    const legacyRow = {
      targetId: "t-1",
      postId: "p-1",
      workspaceId: "ws-1",
      socialAccountId: "acc-1",
      platform: "instagram" as const,
      platformPostId: "ig-1",
      permalink: "https://instagram.test/p/1",
      publishedAt: DateTime.makeUnsafe("2026-11-01T10:00:00Z"),
      untracked: null,
      refreshedAt: null,
      latest: null,
    };
    const decodedLegacy = Schema.decodeSync(PostRow)(legacyRow);
    expect(decodedLegacy.source).toBe("peal");
    expect(decodedLegacy.postId).toBe("p-1");

    const externalRow = {
      ...legacyRow,
      targetId: "ext_abc",
      postId: null,
      source: "external" as const,
      publishedAt: DateTime.makeUnsafe("2026-11-02T10:00:00Z"),
    };
    const decodedExternal = Schema.decodeSync(PostRow)(externalRow);
    expect(decodedExternal.source).toBe("external");
    expect(decodedExternal.postId).toBeNull();
  });
});
