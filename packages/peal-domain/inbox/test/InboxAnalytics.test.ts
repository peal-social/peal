import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type {
  ConversationAnalyticsRecord,
  InboxActivityEvent,
} from "../src/Analytics/InboxAnalyticsStore.ts";
import {
  computeConversationMetrics,
  computeHeatmap,
  computeResponseTime,
  computeSourceBreakdown,
  computeTopAccounts,
  computeVolume,
  isValidTimeZone,
  resolveInboxDateRange,
} from "../src/Analytics/Metrics.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const ws = WorkspaceId.make("ws-analytics-unit");
const ig = SocialAccountId.make("sa-unit-ig");
const gbp = SocialAccountId.make("sa-unit-gbp");

describe("inbox analytics metrics", () => {
  it("resolves date ranges and validates bounds & IANA time zones", () => {
    const ok = resolveInboxDateRange(
      at("2026-12-05T12:00:00Z"),
      CalendarDay.make("2026-12-01"),
      CalendarDay.make("2026-12-05"),
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.range.days).toEqual([
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
        "2026-12-05",
      ]);
    }
    const backwards = resolveInboxDateRange(
      at("2026-12-05T12:00:00Z"),
      CalendarDay.make("2026-12-06"),
      CalendarDay.make("2026-12-05"),
    );
    expect(backwards.ok).toBe(false);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Not/A_Zone")).toBe(false);
  });

  it("computes daily volume, timezone-shifted 7x24 heatmap, source breakdown, response times, and top accounts", () => {
    // 2026-12-05 is a Saturday (dayOfWeek = 6 in UTC).
    // 02:00Z on Saturday 2026-12-05 is 21:00 on Friday 2026-12-04 in America/New_York (EST = UTC-5)!
    const events: ReadonlyArray<InboxActivityEvent> = [
      {
        kind: "dm_inbound",
        socialAccountId: ig,
        platform: "instagram",
        at: at("2026-12-05T02:00:00Z"),
      },
      {
        kind: "dm_outbound",
        socialAccountId: ig,
        platform: "instagram",
        at: at("2026-12-05T02:05:00Z"),
      },
      {
        kind: "comment",
        socialAccountId: ig,
        platform: "instagram",
        at: at("2026-12-05T14:00:00Z"),
      },
      {
        kind: "mention",
        socialAccountId: ig,
        platform: "instagram",
        at: at("2026-12-05T14:30:00Z"),
      },
      {
        kind: "review",
        socialAccountId: gbp,
        platform: "googleBusiness",
        at: at("2026-12-04T10:00:00Z"),
      },
    ];

    const vol = computeVolume(
      events,
      [CalendarDay.make("2026-12-04"), CalendarDay.make("2026-12-05")],
      "UTC",
    );
    expect(vol.totals).toEqual({
      inbound: 1,
      outbound: 1,
      comments: 1,
      reviews: 1,
      mentions: 1,
      total: 5,
    });
    expect(vol.days.find((d) => d.date === "2026-12-05")?.total).toBe(4);

    const hmUtc = computeHeatmap(events, "UTC");
    expect(hmUtc.cells).toHaveLength(168);
    expect(hmUtc.total).toBe(5);
    expect(hmUtc.cells.find((c) => c.dayOfWeek === 6 && c.hour === 2)?.count).toBe(2);

    const hmNy = computeHeatmap(events, "America/New_York");
    // Friday (5) at 21:00 EST
    expect(hmNy.cells.find((c) => c.dayOfWeek === 5 && c.hour === 21)?.count).toBe(2);

    const breakdown = computeSourceBreakdown(events);
    expect(breakdown.total).toBe(5);
    expect(breakdown.byKind).toEqual([
      { kind: "dm", count: 2, share: 0.4 },
      { kind: "comment", count: 1, share: 0.2 },
      { kind: "review", count: 1, share: 0.2 },
      { kind: "mention", count: 1, share: 0.2 },
    ]);
    expect(breakdown.byPlatform[0]?.platform).toBe("instagram");
    expect(breakdown.byPlatform[0]?.total).toBe(4);

    // Three conversations with first responses: 60s, 180s, 600s -> median 180s, p95 600s, avg 280s
    // Two archived with resolutions: 300s and 900s -> median 600s, p95 900s, avg 600s
    const convs: ReadonlyArray<ConversationAnalyticsRecord> = [
      {
        conversationId: ConversationId.make(`${ig}/c1`),
        workspaceId: ws,
        socialAccountId: ig,
        platform: "instagram",
        status: "archived",
        lastMessageAt: at("2026-12-05T10:05:00Z"),
        messages: [
          { fromSocialAccount: false, sentAt: at("2026-12-05T10:00:00Z") },
          { fromSocialAccount: true, sentAt: at("2026-12-05T10:01:00Z") },
          { fromSocialAccount: false, sentAt: at("2026-12-05T10:03:00Z") },
          { fromSocialAccount: true, sentAt: at("2026-12-05T10:05:00Z") },
        ],
      },
      {
        conversationId: ConversationId.make(`${ig}/c2`),
        workspaceId: ws,
        socialAccountId: ig,
        platform: "instagram",
        status: "archived",
        lastMessageAt: at("2026-12-05T11:15:00Z"),
        messages: [
          { fromSocialAccount: false, sentAt: at("2026-12-05T11:00:00Z") },
          { fromSocialAccount: true, sentAt: at("2026-12-05T11:03:00Z") },
          { fromSocialAccount: true, sentAt: at("2026-12-05T11:15:00Z") },
        ],
      },
      {
        conversationId: ConversationId.make(`${ig}/c3`),
        workspaceId: ws,
        socialAccountId: ig,
        platform: "instagram",
        status: "active",
        lastMessageAt: at("2026-12-05T12:10:00Z"),
        messages: [
          { fromSocialAccount: false, sentAt: at("2026-12-05T12:00:00Z") },
          { fromSocialAccount: true, sentAt: at("2026-12-05T12:10:00Z") },
        ],
      },
    ];

    const c1Metrics = computeConversationMetrics(convs[0]!);
    expect(c1Metrics.firstResponseSeconds).toBe(60);
    expect(c1Metrics.resolutionSeconds).toBe(300);
    expect(c1Metrics.turnCount).toBe(4);
    expect(c1Metrics.averageReplyGapSeconds).toBe(90);

    const rt = computeResponseTime(convs);
    expect(rt).toEqual({
      conversationsAnalyzed: 3,
      respondedCount: 3,
      medianFirstResponseSeconds: 180,
      p95FirstResponseSeconds: 600,
      avgFirstResponseSeconds: 280,
      resolvedCount: 2,
      medianResolutionSeconds: 600,
      p95ResolutionSeconds: 900,
      avgResolutionSeconds: 600,
    });

    const top = computeTopAccounts(events, convs, 10);
    expect(top).toHaveLength(2);
    expect(top[0]?.socialAccountId).toBe(ig);
    expect(top[0]?.total).toBe(4);
    expect(top[0]?.medianFirstResponseSeconds).toBe(180);
    expect(top[1]?.socialAccountId).toBe(gbp);
    expect(top[1]?.total).toBe(1);
    expect(top[1]?.medianFirstResponseSeconds).toBeNull();
  });
});
