import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { addCalendarDays, formatDateKey } from "../src/app/ScheduleTime.ts";
import { ANALYTICS_PAGE_SIZE } from "../src/features/analytics/AnalyticsView.ts";
import {
  compareScheduledOrder,
  filterPostsNearCalendarWindow,
  groupPostsByLocalDate,
  groupPostsForCalendarWindow,
  PublishView,
} from "../src/features/publish/PublishView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleOrganicMetric, SamplePost } from "../src/state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

const makePost = (
  id: string,
  scheduledAt: string | null,
  overrides: Partial<SamplePost> = {},
): SamplePost => ({
  dayOfWeek: "Mon",
  draftPreservedOnFailure: false,
  failureReason: null,
  firstComment: "",
  id,
  instagramFormat: "feed",
  linkedAdCampaignId: null,
  liveVerified: false,
  liveVerifiedNote: null,
  mediaIds: [],
  platforms: ["linkedin"],
  scheduledAt,
  scheduledAtLabel: scheduledAt ?? "Draft",
  sortOrder: 0,
  status: "scheduled",
  text: `Body for ${id}`,
  threadFollowUp: "",
  tiktokMode: "directPost",
  title: `Post ${id}`,
  xOverrideText: "",
  ...overrides,
});

const unfilteredSort = (
  posts: readonly SamplePost[],
  sort: "soonest" | "latest" | "status" | "title",
): readonly SamplePost[] => {
  const rank: Readonly<Record<SamplePost["status"], number>> = {
    approved: 2,
    draft: 4,
    failed: 0,
    inReview: 1,
    published: 5,
    scheduled: 3,
  };

  return posts.toSorted((left, right) => {
    if (sort === "soonest") {
      return compareScheduledOrder(left, right, "asc");
    }
    if (sort === "latest") {
      return compareScheduledOrder(left, right, "desc");
    }
    if (sort === "status") {
      return rank[left.status] - rank[right.status] || compareScheduledOrder(left, right, "asc");
    }

    return left.title.localeCompare(right.title);
  });
};

const dateKeysBetween = (
  first: { readonly day: number; readonly month: number; readonly year: number },
  last: { readonly day: number; readonly month: number; readonly year: number },
): readonly string[] => {
  const keys: string[] = [];
  const endKey = formatDateKey(last.year, last.month, last.day);
  for (let offset = 0; offset < 40; offset += 1) {
    const cur = addCalendarDays(first.year, first.month, first.day, offset);
    const key = formatDateKey(cur.year, cur.month, cur.day);
    keys.push(key);
    if (key === endKey) {
      break;
    }
  }

  return keys;
};

const makeOrganicMetrics = (count: number): readonly SampleOrganicMetric[] =>
  Array.from({ length: count }, (_, idx) => ({
    comments: (idx % 10) + 1,
    impressions: idx < ANALYTICS_PAGE_SIZE ? 100 : 1_000,
    likes: idx < ANALYTICS_PAGE_SIZE ? 10 : 50,
    origin: idx % 2 === 0 ? ("peal" as const) : ("native" as const),
    platform: (["linkedin", "threads", "instagram", "bluesky", "x"] as const)[idx % 5] ?? "x",
    postId: `metric_${String(idx + 1).padStart(4, "0")}`,
    postTitle: `Organic Row #${String(idx + 1).padStart(4, "0")}`,
    publishedDate: "2026-12-15",
    shares: 2,
    views: idx < ANALYTICS_PAGE_SIZE ? 20 : 200,
  }));

const makeSnapshotWithMetrics = (metrics: readonly SampleOrganicMetric[]) => {
  const base = makeInitialWorkspaceSnapshot();

  return {
    ...base,
    workspaces: base.workspaces.map((ws, index) =>
      index === 0 ? { ...ws, organicMetrics: [...metrics] } : ws,
    ),
  };
};

describe("Calendar window pre-filter & Analytics bounded lazy table", () => {
  it("produces set- and order-identical Week and Month grouped posts across extreme IANA timezones and DST transitions", () => {
    const cases: readonly {
      readonly firstDate: { readonly day: number; readonly month: number; readonly year: number };
      readonly label: string;
      readonly lastDate: { readonly day: number; readonly month: number; readonly year: number };
      readonly timezone: string;
    }[] = [
      {
        firstDate: { day: 14, month: 12, year: 2026 },
        label: "Pacific/Kiritimati (UTC+14) Week",
        lastDate: { day: 20, month: 12, year: 2026 },
        timezone: "Pacific/Kiritimati",
      },
      {
        firstDate: { day: 14, month: 12, year: 2026 },
        label: "Pacific/Apia (UTC+13) Week",
        lastDate: { day: 20, month: 12, year: 2026 },
        timezone: "Pacific/Apia",
      },
      {
        firstDate: { day: 1, month: 12, year: 2026 },
        label: "Pacific/Apia (UTC+13) Month",
        lastDate: { day: 31, month: 12, year: 2026 },
        timezone: "Pacific/Apia",
      },
      {
        firstDate: { day: 14, month: 12, year: 2026 },
        label: "Pacific/Niue (UTC-11) Week",
        lastDate: { day: 20, month: 12, year: 2026 },
        timezone: "Pacific/Niue",
      },
      {
        firstDate: { day: 1, month: 12, year: 2026 },
        label: "Pacific/Niue (UTC-11) Month",
        lastDate: { day: 31, month: 12, year: 2026 },
        timezone: "Pacific/Niue",
      },
      {
        firstDate: { day: 8, month: 3, year: 2027 },
        label: "America/New_York DST spring-forward Week",
        lastDate: { day: 14, month: 3, year: 2027 },
        timezone: "America/New_York",
      },
      {
        firstDate: { day: 1, month: 11, year: 2027 },
        label: "America/New_York DST fall-back Week",
        lastDate: { day: 7, month: 11, year: 2027 },
        timezone: "America/New_York",
      },
      {
        firstDate: { day: 14, month: 12, year: 2026 },
        label: "UTC Week",
        lastDate: { day: 20, month: 12, year: 2026 },
        timezone: "UTC",
      },
    ];

    const sorts: readonly ("soonest" | "latest" | "status" | "title")[] = [
      "soonest",
      "latest",
      "status",
      "title",
    ];

    for (const tc of cases) {
      const firstMidnightUtc = Date.UTC(
        tc.firstDate.year,
        tc.firstDate.month - 1,
        tc.firstDate.day,
        0,
        0,
        0,
      );
      const lastMidnightUtc = Date.UTC(
        tc.lastDate.year,
        tc.lastDate.month - 1,
        tc.lastDate.day,
        23,
        59,
        59,
      );

      // Dense midnight-boundary timestamps spanning -36h before first day through +36h after last day
      const boundaryPosts: SamplePost[] = [];
      for (let h = -36; h <= 36; h += 1) {
        boundaryPosts.push(
          makePost(
            `start_h${String(h)}`,
            new Date(firstMidnightUtc + h * 3_600_000).toISOString(),
            {
              sortOrder: boundaryPosts.length,
              status: h % 2 === 0 ? "scheduled" : "published",
            },
          ),
          makePost(
            `start_h${String(h)}_sec59`,
            new Date(firstMidnightUtc + h * 3_600_000 - 1_000).toISOString(),
            { sortOrder: boundaryPosts.length + 1 },
          ),
          makePost(`end_h${String(h)}`, new Date(lastMidnightUtc + h * 3_600_000).toISOString(), {
            sortOrder: boundaryPosts.length + 2,
          }),
        );
      }

      // Edge-case formats: explicit numeric offsets, whitespace-padded ISO, non-ISO parseable date, null, empty
      const edgePosts: SamplePost[] = [
        makePost(
          "offset_neg12",
          `${formatDateKey(tc.firstDate.year, tc.firstDate.month, tc.firstDate.day)}T00:00:00-12:00`,
        ),
        makePost(
          "offset_pos14",
          `${formatDateKey(tc.lastDate.year, tc.lastDate.month, tc.lastDate.day)}T23:59:59+14:00`,
        ),
        makePost(
          "leading_space_iso",
          ` ${formatDateKey(tc.firstDate.year, tc.firstDate.month, tc.firstDate.day)}T12:00:00.000Z`,
        ),
        makePost("non_iso_rfc", "Dec 16, 2026 12:00:00 GMT"),
        makePost("draft_null", null, { status: "draft" }),
        makePost("draft_empty", "", { status: "draft" }),
        makePost("invalid_date", "not-a-date", { status: "draft" }),
      ];

      // 400 out-of-window posts scattered across the year
      const backgroundPosts: SamplePost[] = Array.from({ length: 400 }, (_, i) =>
        makePost(
          `bg_${String(i)}`,
          new Date(Date.UTC(2026, 0, 1) + i * 2 * 86_400_000).toISOString(),
          { sortOrder: 1000 + i },
        ),
      );

      const allPosts = [...boundaryPosts, ...edgePosts, ...backgroundPosts];
      const prefiltered = filterPostsNearCalendarWindow(allPosts, tc.firstDate, tc.lastDate);
      assert.isBelow(
        prefiltered.length,
        allPosts.length,
        `${tc.label}: pre-filter should exclude out-of-window posts`,
      );

      const visibleKeys = dateKeysBetween(tc.firstDate, tc.lastDate);

      for (const sort of sorts) {
        const expected = groupPostsByLocalDate(unfilteredSort(allPosts, sort), tc.timezone);
        const actual = groupPostsForCalendarWindow(
          allPosts,
          tc.firstDate,
          tc.lastDate,
          sort,
          tc.timezone,
        );

        for (const dateKey of visibleKeys) {
          const expectedIds = (expected.get(dateKey) ?? []).map((p) => p.id);
          const actualIds = (actual.get(dateKey) ?? []).map((p) => p.id);
          assert.deepStrictEqual(
            actualIds,
            expectedIds,
            `${tc.label} (${sort}) mismatch on ${dateKey}`,
          );
        }
      }
    }
  });

  it.effect(
    "renders exact midnight-boundary posts in PublishView Calendar Week and Month across Pacific/Kiritimati, Pacific/Apia, and Pacific/Niue",
    () =>
      Effect.gen(function* () {
        // Anchor date when useCurrentDate=false is 2026-12-16T12:00:00Z -> week is Dec 14..20.
        // In Pacific/Kiritimati (UTC+14), 2026-12-13T10:00:00.000Z = 2026-12-14 00:00 (Monday midnight).
        // In Pacific/Apia (UTC+13), 2026-12-13T11:00:00.000Z = 2026-12-14 00:00 (Monday midnight).
        // In Pacific/Niue (UTC-11), 2026-12-21T10:59:59.000Z = 2026-12-20 23:59:59 (Sunday night).
        const posts: readonly SamplePost[] = [
          makePost("kiritimati_boundary", "2026-12-13T10:00:00.000Z", {
            title: "Kiritimati Monday Midnight",
          }),
          makePost("apia_boundary", "2026-12-13T11:00:00.000Z", {
            title: "Apia Monday Midnight",
          }),
          makePost("niue_boundary", "2026-12-21T10:59:59.000Z", {
            title: "Niue Sunday Late Night",
          }),
          makePost("far_future", "2027-06-15T12:00:00.000Z", {
            title: "Far Future Out Of Window",
          }),
        ];

        const makeProbe = (timezone: string, calendarRange: "week" | "month") =>
          Html.component({
            message: ProbeMessage,
            model: Schema.Null,
            name: `CalendarProbe_${calendarRange}`,
          }).make({
            init: ($) => $.set(null),
            update: {
              Noop: ($) => $.model,
            },
            view: (h) =>
              PublishView(h, {
                activeFilterCategory: null,
                calendarPeriodOffset: 0,
                calendarRange,
                composer: {
                  connections: [],
                  draft: {
                    dayOfWeek: "Mon",
                    editingPostId: null,
                    firstComment: "",
                    instagramFormat: "feed",
                    mediaIds: [],
                    platforms: ["linkedin"],
                    scheduledAt: null,
                    scheduledAtLabel: "Draft",
                    scheduledAtLocal: "",
                    text: "",
                    threadFollowUp: "",
                    tiktokMode: "directPost",
                    title: "",
                    xLinkCapConfirmed: false,
                    xOverrideText: "",
                  },
                  mediaAssets: [],
                  onChangeFirstComment: () => ProbeMessage.Noop(),
                  onChangeInstagramFormat: () => ProbeMessage.Noop(),
                  onChangeScheduledAt: () => ProbeMessage.Noop(),
                  onChangeText: () => ProbeMessage.Noop(),
                  onChangeThreadFollowUp: () => ProbeMessage.Noop(),
                  onChangeTiktokMode: () => ProbeMessage.Noop(),
                  onChangeTitle: () => ProbeMessage.Noop(),
                  onChangeXOverride: () => ProbeMessage.Noop(),
                  onMoveXLinkToReply: ProbeMessage.Noop(),
                  onRemoveXLinksForCloud: ProbeMessage.Noop(),
                  onSaveDraft: ProbeMessage.Noop(),
                  onSchedulePost: ProbeMessage.Noop(),
                  onSelectPreviewPlatform: () => ProbeMessage.Noop(),
                  onSubmitForReview: ProbeMessage.Noop(),
                  onToggleMedia: () => ProbeMessage.Noop(),
                  onTogglePlatform: () => ProbeMessage.Noop(),
                  onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
                  previewPlatform: null,
                  savedNotice: null,
                  timeZone: timezone,
                  xLinkPostsBlockedOnCloud: true,
                },
                composerOpen: false,
                density: "cards",
                displayProps: ["preview", "platforms", "schedule"],
                filterQuery: "",
                onBackFilterCategory: ProbeMessage.Noop(),
                onBoostPost: () => ProbeMessage.Noop(),
                onChangeDensity: () => ProbeMessage.Noop(),
                onChangeFilterQuery: () => ProbeMessage.Noop(),
                onChangePlatformFilter: () => ProbeMessage.Noop(),
                onChangeSearchQuery: () => ProbeMessage.Noop(),
                onChangeSort: () => ProbeMessage.Noop(),
                onChangeStatusFilter: () => ProbeMessage.Noop(),
                onClearFilters: ProbeMessage.Noop(),
                onCloseComposer: ProbeMessage.Noop(),
                onCloseMenus: ProbeMessage.Noop(),
                onCreateForDate: () => ProbeMessage.Noop(),
                onCreatePost: ProbeMessage.Noop(),
                onDeletePost: () => ProbeMessage.Noop(),
                onDuplicatePost: () => ProbeMessage.Noop(),
                onOpenFilterCategory: () => ProbeMessage.Noop(),
                onOpenPost: () => ProbeMessage.Noop(),
                onResetDisplay: ProbeMessage.Noop(),
                onRetryFailedPost: () => ProbeMessage.Noop(),
                onSelectCalendarRange: () => ProbeMessage.Noop(),
                onSelectViewMode: () => ProbeMessage.Noop(),
                onToggleDisplayProp: () => ProbeMessage.Noop(),
                onToggleFilterBarMenu: () => ProbeMessage.Noop(),
                onToggleRowMenu: () => ProbeMessage.Noop(),
                onToggleShowPublished: () => ProbeMessage.Noop(),
                openFilterBarMenu: null,
                openRowMenuId: null,
                platformFilter: "all",
                posts,
                searchQuery: "",
                showPublished: true,
                sort: "soonest",
                statusFilter: "all",
                timezone,
                useCurrentDate: false,
                viewMode: "calendar",
              }),
          });

        const kiritimatiWeekHtml = (yield* HtmlServer.renderToHtml(
          makeProbe("Pacific/Kiritimati", "week"),
          {},
        )).html;
        assert.include(kiritimatiWeekHtml, "Kiritimati Monday Midnight");
        assert.notInclude(kiritimatiWeekHtml, "Far Future Out Of Window");

        const apiaWeekHtml = (yield* HtmlServer.renderToHtml(makeProbe("Pacific/Apia", "week"), {}))
          .html;
        assert.include(apiaWeekHtml, "Apia Monday Midnight");
        assert.notInclude(apiaWeekHtml, "Kiritimati Monday Midnight");
        assert.notInclude(apiaWeekHtml, "Far Future Out Of Window");

        const niueWeekHtml = (yield* HtmlServer.renderToHtml(makeProbe("Pacific/Niue", "week"), {}))
          .html;
        assert.include(niueWeekHtml, "Niue Sunday Late Night");
        assert.notInclude(niueWeekHtml, "Far Future Out Of Window");

        const apiaMonthHtml = (yield* HtmlServer.renderToHtml(
          makeProbe("Pacific/Apia", "month"),
          {},
        )).html;
        assert.include(apiaMonthHtml, "Apia Monday Midnight");
        assert.include(apiaMonthHtml, "Viewing 1–4 of 4 posts");
        assert.notInclude(apiaMonthHtml, "Far Future Out Of Window");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders bounded initial 50 Analytics rows, computes totals over all 1,000 rows, reveals more on Show more, and resets cleanly on filter, range, route, and workspace changes",
    () =>
      Effect.gen(function* () {
        const metrics = makeOrganicMetrics(1_000);
        // Total impressions across all 1,000 rows: 50 * 100 + 950 * 1,000 = 955,000 -> "955K"
        // (If mistakenly summed over only the first 50 rows, it would be 5,000 -> "5K"!)
        const snapshot = makeSnapshotWithMetrics(metrics);

        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Analytics({ params: { workspace: "northstar" } }),
        }).pipe(
          Effect.provide([
            Router.memory({ routes: AppRoute, url: "/northstar/analytics" }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer("user_analytics_test", "ws_northstar"),
          ]),
        );

        scene.given((model) => ({ ...model, snapshot }), { persistedWorkspace: snapshot });

        // Initial render: rows 1..50 present, row 51 absent
        scene.expect(Locator.text("Organic Row #0001")).toExist();
        scene.expect(Locator.text("Organic Row #0050")).toExist();
        scene.expect(Locator.text("Organic Row #0051")).toBeAbsent();

        // Totals and post count reflect ALL 1,000 rows, not just the 50 rendered rows
        scene.expect(Locator.text("955k")).toExist();
        scene.expect(Locator.text("1000")).toExist();
        scene.expect(Locator.text("Viewing 1–50 of 1000 posts")).toExist();

        // Accessible Show more button reveals next 50 rows
        const showMore50 = HtmlLocator.role("button", {
          name: "Show more (showing 50 of 1,000)",
        });
        scene.expect(showMore50).toExist();
        scene.click(showMore50);

        scene.expect(Locator.text("Organic Row #0051")).toExist();
        scene.expect(Locator.text("Organic Row #0100")).toExist();
        scene.expect(Locator.text("Organic Row #0101")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 100 of 1,000)" }))
          .toExist();

        // Changing origin filter resets visible rows back to 50 and recomputes matching total (500)
        scene.click(HtmlLocator.role("tab", { name: "Peal" }));
        scene.expect(Locator.text("Organic Row #0001")).toExist();
        scene.expect(Locator.text("Organic Row #0101")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 500)" }))
          .toExist();

        // Expand again, then verify chart range click resets back to 50
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 500)" }));
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 100 of 500)" }))
          .toExist();
        scene.click(HtmlLocator.role("button", { name: "30d" }));
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 500)" }))
          .toExist();

        // Verify repeat render reuses h.lazy entries with zero misses
        scene.expectLazyReused();

        // Verify workspace switch and route change reset analyticsVisibleRows cleanly via Story
        const story = yield* Story.make(App, {
          route: AppRoute.Analytics({ params: { workspace: "northstar" } }),
        }).pipe(
          Effect.provide([
            Router.memory({ routes: AppRoute, url: "/northstar/analytics" }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer("user_analytics_story", "ws_northstar"),
          ]),
        );
        story.loaded("persistedWorkspace", snapshot);
        story.send(AppMessage.ShowedMoreAnalyticsRows());
        assert.equal(story.model.analyticsVisibleRows, ANALYTICS_PAGE_SIZE * 2);

        story.send(
          AppMessage.ChangedRoute({
            route: AppRoute.Publish({ params: { workspace: "northstar" } }),
          }),
        );
        assert.equal(story.model.analyticsVisibleRows, ANALYTICS_PAGE_SIZE);

        story.send(AppMessage.ShowedMoreAnalyticsRows());
        assert.equal(story.model.analyticsVisibleRows, ANALYTICS_PAGE_SIZE * 2);

        story.send(AppMessage.SelectedWorkspace({ workspaceId: "ws_creator" }));
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(
          AppNavigation.Publish.push({
            params: { workspace: "personal" },
            search: { view: story.model.publishViewMode },
          }),
          "navigated",
        );
        assert.equal(story.model.analyticsVisibleRows, ANALYTICS_PAGE_SIZE);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reuses the lazy Analytics table across chart hovers and immediately reflects filter, paging, and metric updates without stale UI",
    () =>
      Effect.gen(function* () {
        const metrics = makeOrganicMetrics(1_000);
        const snapshot = makeSnapshotWithMetrics(metrics);

        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Analytics({ params: { workspace: "northstar" } }),
        }).pipe(
          Effect.provide([
            Router.memory({ routes: AppRoute, url: "/northstar/analytics" }),
            WorkspaceSnapshotQuery.layerSample,
            makeAppPersistenceLayer("user_analytics_hover", "ws_northstar"),
          ]),
        );

        scene.given((model) => ({ ...model, snapshot }), { persistedWorkspace: snapshot });

        // Hovering chart points updates the chart readout while h.lazy stays reused with zero misses
        scene.fire(HtmlLocator.role("button", { name: /^Dec 14:/u }), "pointerenter");
        scene.expect(Locator.text("Peal:")).toExist();
        scene.expectLazyReused();

        scene.fire(HtmlLocator.role("button", { name: /^Dec 12:/u }), "pointerenter");
        scene.expect(Locator.text("Peal:")).toExist();
        scene.expectLazyReused();

        // Switching to fresh metrics must immediately update the lazy table (zero stale UI)
        const firstMetric = metrics[0];
        assert.isDefined(firstMetric);
        const updatedSnapshot = makeSnapshotWithMetrics([
          { ...firstMetric, postTitle: "Freshly Synced Analytics Row" },
          ...metrics.slice(1),
        ]);
        scene.given((model) => ({ ...model, snapshot: updatedSnapshot }), {
          persistedWorkspace: updatedSnapshot,
        });
        scene.expect(Locator.text("Freshly Synced Analytics Row")).toExist();
        scene.expect(Locator.text("Organic Row #0001")).toBeAbsent();
        scene.expectLazyReused();
      }).pipe(Effect.scoped),
  );
});
