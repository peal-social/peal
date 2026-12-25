import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Menu, MenuEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { App } from "../src/App.ts";
import { postToDraft } from "../src/app/AppHelpers.ts";
import { makeDefaultComposerDraft } from "../src/features/composer/ComposerView.ts";
import { defaultPublishDisplayProps, PublishView } from "../src/features/publish/PublishView.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type {
  SampleMediaAsset,
  SampleOrganicMetric,
  SamplePost,
  WorkspaceSnapshot,
} from "../src/state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const firstOf = (locator: Locator.Locator): Locator.Locator =>
  Locator.make(`first(${locator.description})`, (root) => Locator.all(root, locator).slice(0, 1));

const appNav = Router.navigable(AppRoute);

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_test", "ws_northstar"),
  );

const pad3 = (index: number): string => String(index).padStart(3, "0");

const makeLargeWorkspaceSnapshot = (counts: {
  readonly mediaCount?: number;
  readonly metricCount?: number;
  readonly postCount?: number;
}): WorkspaceSnapshot => {
  const base = makeInitialWorkspaceSnapshot();
  const primary = base.workspaces[0];
  const templatePost = primary?.posts[0];
  if (primary === undefined || templatePost === undefined) {
    throw new Error("Expected initial sample workspace and template post");
  }
  const postCount = counts.postCount ?? 120;
  const mediaCount = counts.mediaCount ?? 80;
  const metricCount = counts.metricCount ?? 80;
  const baseMs = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-16T10:00:00Z"));

  const posts: SamplePost[] = Array.from({ length: postCount }, (_, index) => {
    const scheduledAt = DateTime.formatIso(DateTime.makeUnsafe(baseMs + index * 3_600_000));

    return {
      ...templatePost,
      failureReason: null,
      firstComment: "",
      id: `post_bulk_${pad3(index)}`,
      linkedAdCampaignId: null,
      liveVerified: false,
      liveVerifiedNote: null,
      mediaIds: [],
      platforms: index % 2 === 0 ? ["linkedin", "x"] : ["instagram"],
      scheduledAt,
      scheduledAtLabel: `Scheduled #${pad3(index)}`,
      sortOrder: baseMs + index * 3_600_000,
      status: index % 5 === 0 ? "draft" : "scheduled",
      text: `Synthetic fleet update body number ${pad3(index)}`,
      title: `Bulk Post ${pad3(index)}`,
    };
  });

  const mediaAssets: SampleMediaAsset[] = Array.from({ length: mediaCount }, (_, index) => ({
    altText: `Synthetic alt description ${pad3(index)}`,
    byteSize: 1_000_000 + index * 1024,
    contentType: index % 3 === 0 ? "video/mp4" : "image/jpeg",
    dimensions: "1080×1350 (4:5)",
    durationLabel: index % 3 === 0 ? "0:15" : null,
    filename: `asset-${pad3(index)}.jpg`,
    height: 1350,
    id: `med_bulk_${pad3(index)}`,
    width: 1080,
    zeroRecompression: true,
  }));

  const organicMetrics: SampleOrganicMetric[] = Array.from({ length: metricCount }, (_, index) => ({
    comments: 2,
    impressions: 1000,
    likes: 10,
    origin: index % 2 === 0 ? "peal" : "native",
    platform: "linkedin",
    postId: `metric_post_${pad3(index)}`,
    postTitle: `Analytics Row ${pad3(index)}`,
    publishedDate: "Dec 16, 2026",
    shares: 1,
    views: 500,
  }));

  return {
    ...base,
    workspaces: base.workspaces.map((ws, idx) =>
      idx === 0
        ? {
            ...ws,
            mediaAssets,
            organicMetrics,
            posts,
          }
        : {
            ...ws,
            posts: posts.map((post) => ({
              ...post,
              id: `ws2_${post.id}`,
              title: `Second WS ${post.title}`,
            })),
          },
    ),
  };
};

describe("Bounded list windows and h.lazy rendering correctness", () => {
  it.effect(
    "paginates Publish list with Show more, searches beyond the 50-row window, and resets on filter/search/workspace changes",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ postCount: 120 });
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        scene.given((model) => ({ ...model, snapshot }));
        scene.loaded("persistedWorkspace", snapshot);

        // Initial bounded window shows first 50 posts, hides post 75, and exposes accessible Show more control.
        scene.expectLazyReused();
        scene.expect(Locator.text("Bulk Post 000")).toExist();
        scene.expect(Locator.text("Bulk Post 049")).toExist();
        scene.expect(Locator.text("Bulk Post 050")).toBeAbsent();
        scene.expect(Locator.text("Bulk Post 075")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }))
          .toExist();

        // Clicking Show more loads the next 50 posts, then the final 20.
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }));
        scene.expect(Locator.text("Bulk Post 075")).toExist();
        scene.expect(Locator.text("Bulk Post 099")).toExist();
        scene.expect(Locator.text("Bulk Post 100")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 100 of 120)" }))
          .toExist();

        scene.click(HtmlLocator.role("button", { name: "Show more (showing 100 of 120)" }));
        scene.expect(Locator.text("Bulk Post 119")).toExist();
        scene.expect(HtmlLocator.role("button", { name: /^Show more/u })).toBeAbsent();

        // Search finds a post beyond row 50 immediately and clearing search resets back to 50.
        const searchBox = HtmlLocator.role("searchbox", { name: "Search posts" });
        scene.type(searchBox, "Bulk Post 115");
        scene.expect(Locator.text("Bulk Post 115")).toExist();
        scene.expect(Locator.text("Bulk Post 000")).toBeAbsent();

        scene.type(searchBox, "");
        scene.expect(Locator.text("Bulk Post 000")).toExist();
        scene.expect(Locator.text("Bulk Post 115")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }))
          .toExist();

        // Compact Rows density also respects the bounded window and Show more control.
        scene.click(HtmlLocator.role("button", { name: "Display" }));
        scene.click(HtmlLocator.role("button", { name: "Rows" }));
        scene.click(HtmlLocator.role("button", { name: "Display" }));
        scene.expectLazyReused();
        scene.expect(Locator.text("Bulk Post 000")).toExist();
        scene.expect(Locator.text("Bulk Post 075")).toBeAbsent();
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }));
        scene.expect(Locator.text("Bulk Post 075")).toExist();

        // Changing a status filter resets the expanded window cleanly (96 scheduled posts -> 50 shown).
        scene.click(HtmlLocator.role("button", { name: "Filter" }));
        scene.click(HtmlLocator.role("option", { name: /^Status/u }));
        scene.click(HtmlLocator.role("option", { name: /^Scheduled/u }));
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 96)" }))
          .toExist();

        // Expand then switch workspace via the workspace switcher -> resets back to 50.
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 96)" }));
        scene.expect(HtmlLocator.role("button", { name: /^Show more/u })).toBeAbsent();
        scene.click(HtmlLocator.role("button", { name: "Clear filters" }));
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }));
        scene.expect(Locator.text("Bulk Post 075")).toExist();

        const secondWorkspace = snapshot.workspaces[1];
        if (secondWorkspace === undefined) {
          throw new Error("Expected second sample workspace");
        }
        scene.click(firstOf(HtmlLocator.role("button", { name: /Northstar/u })));
        scene.click(
          firstOf(HtmlLocator.role("menuitem", { name: new RegExp(secondWorkspace.name, "u") })),
        );
        scene.resolve(
          appNav.Publish.push({
            params: { workspace: secondWorkspace.slug },
            search: { view: "list" },
          }),
          "navigated",
        );
        scene.loaded("persistedWorkspace", snapshot);
        scene.expect(Locator.text("Second WS Bulk Post 000")).toExist();
        scene.expect(Locator.text("Second WS Bulk Post 075")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 120)" }))
          .toExist();
      }),
  );

  it.effect(
    "never serves stale h.lazy output on row menus, post duplication, or display toggles",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ postCount: 80 });
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        scene.given((model) => ({ ...model, snapshot }));
        scene.loaded("persistedWorkspace", snapshot);

        // Opening a row menu reflects immediately (not blocked by h.lazy memoization).
        scene.expectLazyReused();
        scene.childEmit(
          Menu,
          "post-menu-post_bulk_000",
          MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null }),
        );
        scene.expectLazyReused();

        // Duplicating creates a draft (which sorts after all 80 scheduled posts) yet stays visible via pinning.
        scene.childEmit(Menu, "post-menu-post_bulk_000", MenuEvents.Picked({ value: "duplicate" }));
        scene.expect(Locator.text("Bulk Post 000 (Copy)")).toExist();
        scene.expectLazyReused();

        // Toggling Display property (Preview) hides preview copy across lazy cards immediately.
        scene.expect(Locator.text("Synthetic fleet update body number 001")).toExist();
        scene.click(HtmlLocator.role("button", { name: "Display" }));
        scene.click(HtmlLocator.role("button", { name: "Preview" }));
        scene.expect(Locator.text("Synthetic fleet update body number 001")).toBeAbsent();
        scene.click(HtmlLocator.role("button", { name: "Preview" }));
        scene.expect(Locator.text("Synthetic fleet update body number 001")).toExist();
      }),
  );

  it.effect(
    "updates lazy Publish cards behind the open Composer immediately when saving edits",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ postCount: 80 });
        const primary = snapshot.workspaces[0];
        const targetPost = primary?.posts[1];
        if (primary === undefined || targetPost === undefined) {
          throw new Error("Expected primary workspace and target post");
        }
        const draft = postToDraft(targetPost, primary.timezone, primary.mediaAssets);
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: targetPost.id, workspace: "northstar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/northstar/publish/${targetPost.id}`)));

        scene.given((model) => ({
          ...model,
          composerBaselineDraft: draft,
          composerDraft: draft,
          snapshot,
        }));
        scene.loaded("persistedWorkspace", snapshot);

        scene.expectLazyReused();
        scene.expect(Locator.text("Bulk Post 001")).toExist();

        scene.type(Locator.attr("id", "composer-title"), "Updated Fleet Headline");
        scene.expectLazyReused();

        scene.click(HtmlLocator.role("button", { name: "Save draft" }));
        scene.expect(Locator.text("Updated Fleet Headline")).toExist();
        scene.expectLazyReused();
      }),
  );

  it.effect(
    "paginates Media grid and list, finds items beyond the window via search, and updates alt text immediately",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ mediaCount: 80 });
        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.Media({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/media")));

        scene.given((model) => ({ ...model, snapshot }));
        scene.loaded("persistedWorkspace", snapshot);

        // Initial grid shows 50 assets, hides asset-075.jpg.
        scene.expectLazyReused();
        scene.expect(Locator.text("asset-000.jpg")).toExist();
        scene.expect(Locator.text("asset-075.jpg")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 80)" }))
          .toExist();

        // Search finds asset-075.jpg immediately beyond the 50-item window.
        const searchBox = HtmlLocator.role("searchbox", { name: "Search media" });
        scene.type(searchBox, "asset-075");
        scene.expect(Locator.text("asset-075.jpg")).toExist();
        scene.expect(Locator.text("asset-000.jpg")).toBeAbsent();

        // Clearing search resets window back to 50; Show more expands to all 80.
        scene.type(searchBox, "");
        scene.expect(Locator.text("asset-075.jpg")).toBeAbsent();
        scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 80)" }));
        scene.expect(Locator.text("asset-075.jpg")).toExist();
        scene.expect(HtmlLocator.role("button", { name: /^Show more/u })).toBeAbsent();

        // Alt text edit updates immediately on lazy card.
        const altInput = Locator.attr("id", "alt-text-med_bulk_000");
        scene.type(altInput, "Fresh warehouse drone photo");
        scene.expect(altInput).toHaveValue("Fresh warehouse drone photo");

        // Changing sort resets window and List layout also paginates cleanly.
        scene.click(HtmlLocator.role("button", { name: "Display" }));
        scene.change(Locator.attr("id", "media-sort"), "largest");
        scene.click(HtmlLocator.role("button", { name: "List" }));
        scene.expectLazyReused();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 80)" }))
          .toExist();
      }),
  );

  it.effect(
    "keeps attached media visible in Composer media picker even when beyond the 50-item window",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ mediaCount: 80, postCount: 10 });
        const withAttachedMedia: WorkspaceSnapshot = {
          ...snapshot,
          workspaces: snapshot.workspaces.map((ws, idx) =>
            idx === 0
              ? {
                  ...ws,
                  posts: ws.posts.map((post, postIdx) =>
                    postIdx === 0 ? { ...post, mediaIds: ["med_bulk_075"] } : post,
                  ),
                }
              : ws,
          ),
        };
        const primary = withAttachedMedia.workspaces[0];
        const firstPost = primary?.posts[0];
        if (primary === undefined || firstPost === undefined) {
          throw new Error("Expected workspace and post");
        }
        const attachedDraft = postToDraft(firstPost, primary.timezone, primary.mediaAssets);

        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: "post_bulk_000", workspace: "northstar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish/post_bulk_000")));

        scene.given((model) => ({
          ...model,
          composerBaselineDraft: attachedDraft,
          composerDraft: attachedDraft,
          snapshot: withAttachedMedia,
        }));
        scene.loaded("persistedWorkspace", withAttachedMedia);

        // Attached asset #75 stays visible and marked Attached immediately while picker remains bounded.
        scene.expectLazyReused();
        scene.expect(Locator.text("asset-075.jpg")).toExist();
        scene.expect(Locator.text("asset-070.jpg")).toBeAbsent();
        scene
          .expect(HtmlLocator.role("button", { name: "Show more (showing 51 of 80)" }))
          .toExist();

        scene.click(HtmlLocator.role("button", { name: "Show more (showing 51 of 80)" }));
        scene.expect(Locator.text("asset-070.jpg")).toExist();
        scene.expect(HtmlLocator.role("button", { name: /^Show more/u })).toBeAbsent();
      }),
  );

  it.effect("paginates Analytics rows while computing totals across all matching metrics", () =>
    Effect.gen(function* () {
      const snapshot = makeLargeWorkspaceSnapshot({ metricCount: 80 });
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Analytics({ params: { workspace: "northstar" } }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/analytics")));

      scene.given((model) => ({ ...model, snapshot }));
      scene.loaded("persistedWorkspace", snapshot);

      // Totals include all 80 metrics (80 * 1,000 = 80k impressions; 80 posts), while table shows 50.
      scene.expectLazyReused();
      scene.expect(Locator.text("80k")).toExist();
      scene.expect(Locator.text("Analytics Row 000")).toExist();
      scene.expect(Locator.text("Analytics Row 075")).toBeAbsent();
      scene.expect(HtmlLocator.role("button", { name: "Show more (showing 50 of 80)" })).toExist();

      scene.click(HtmlLocator.role("button", { name: "Show more (showing 50 of 80)" }));
      scene.expect(Locator.text("Analytics Row 075")).toExist();
      scene.expect(HtmlLocator.role("button", { name: /^Show more/u })).toBeAbsent();
    }),
  );

  it.effect(
    "refreshes lazy Calendar Week and Month today highlight after crossing midnight",
    () => {
      const CalendarProbeMsg = UiSchema.TaggedEnum({
        ChangedRange: { range: Schema.Literals(["week", "month"]) },
        Noop: {},
        Stepped: { delta: Schema.Literals([-1, 0, 1]) },
      });

      const CalendarProbeModel = Schema.Struct({
        offset: Schema.Int,
        range: Schema.Literals(["week", "month"]),
        tick: Schema.Int,
      });

      const snapshot = makeInitialWorkspaceSnapshot();
      const workspace = snapshot.workspaces[0];
      if (workspace === undefined) {
        throw new Error("Expected initial sample workspace");
      }
      const noop = CalendarProbeMsg.Noop();
      const noopFn = () => noop;
      const onCalendarStep = (delta: -1 | 0 | 1) => CalendarProbeMsg.Stepped({ delta });
      const onSelectCalendarRange = (range: "week" | "month") =>
        CalendarProbeMsg.ChangedRange({ range });
      const defaultDraft = makeDefaultComposerDraft(workspace.connections, "UTC");

      const CalendarProbe = Html.component({
        message: CalendarProbeMsg,
        model: CalendarProbeModel,
        name: "CalendarMidnightProbe",
      }).make({
        init: ($) => $.set({ offset: 0, range: "week", tick: 0 }),
        update: {
          ChangedRange: ($, { range }) => $.evolve({ offset: 0, range }),

          Noop: ($) => $.model,

          Stepped: ($, { delta }) =>
            $.evolve({
              offset: delta === 0 ? 0 : $.model.offset + delta,
              tick: $.model.tick + 1,
            }),
        },
        view: (h, model) =>
          PublishView(h, {
            activeFilterCategory: null,
            calendarPeriodOffset: model.offset,
            calendarRange: model.range,
            composer: {
              connections: workspace.connections,
              draft: defaultDraft,
              mediaAssets: workspace.mediaAssets,
              onChangeFirstComment: noopFn,
              onChangeInstagramFormat: noopFn,
              onChangeScheduledAt: noopFn,
              onChangeText: noopFn,
              onChangeThreadFollowUp: noopFn,
              onChangeTiktokMode: noopFn,
              onChangeTitle: noopFn,
              onChangeXOverride: noopFn,
              onMoveXLinkToReply: noop,
              onRemoveXLinksForCloud: noop,
              onSaveDraft: noop,
              onSchedulePost: noop,
              onSelectPreviewPlatform: noopFn,
              onSubmitForReview: noop,
              onToggleMedia: noopFn,
              onTogglePlatform: noopFn,
              onToggleXLinkCapConfirmed: noopFn,
              previewPlatform: null,
              savedNotice: null,
              timeZone: "UTC",
              xLinkPostsBlockedOnCloud: false,
            },
            composerOpen: false,
            density: "cards",
            displayProps: defaultPublishDisplayProps,
            filterQuery: "",
            onBackFilterCategory: noop,
            onBoostPost: noopFn,
            onCalendarStep,
            onChangeDensity: noopFn,
            onChangeFilterQuery: noopFn,
            onChangePlatformFilter: noopFn,
            onChangeSearchQuery: noopFn,
            onChangeSort: noopFn,
            onChangeStatusFilter: noopFn,
            onClearFilters: noop,
            onCloseComposer: noop,
            onCloseMenus: noop,
            onCreateForDate: noopFn,
            onCreatePost: noop,
            onDeletePost: noopFn,
            onDuplicatePost: noopFn,
            onOpenFilterCategory: noopFn,
            onOpenPost: noopFn,
            onResetDisplay: noop,
            onRetryFailedPost: noopFn,
            onSelectCalendarRange,
            onSelectViewMode: noopFn,
            onToggleDisplayProp: noopFn,
            onToggleFilterBarMenu: noopFn,
            onToggleRowMenu: noopFn,
            onToggleShowPublished: noopFn,
            openFilterBarMenu: null,
            openRowMenuId: null,
            platformFilter: "all",
            posts: workspace.posts,
            searchQuery: "",
            showPublished: true,
            sort: "soonest",
            statusFilter: "all",
            timezone: "UTC",
            useCurrentDate: true,
            viewMode: "calendar",
          }),
      });

      const originalDateNow = Date.now;
      let fakeNowMs = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-20T23:55:00Z"));
      const setClock = (iso: string) => {
        fakeNowMs = DateTime.toEpochMillis(DateTime.makeUnsafe(iso));
      };

      return Effect.gen(function* () {
        Date.now = () => fakeNowMs;
        setClock("2026-12-20T23:55:00Z");
        const scene = yield* HtmlScene.make(CalendarProbe, {});

        // Sunday night before midnight: Week of Dec 14-20, today highlight on 2026-12-20.
        scene.expect(Locator.text("Week of Dec 14–20, 2026")).toExist();
        scene
          .expect(
            Locator.inside(
              Locator.attr("aria-current", "date"),
              HtmlLocator.role("button", { name: "Schedule post on 2026-12-20" }),
            ),
          )
          .toExist();
        scene.expectLazyReused();

        // Advance past midnight into Monday 2026-12-21 and click "Today" at offset 0.
        setClock("2026-12-21T00:05:00Z");
        scene.click(HtmlLocator.role("button", { name: "Today" }));
        scene.expect(Locator.text("Week of Dec 21–27, 2026")).toExist();
        scene
          .expect(
            Locator.inside(
              Locator.attr("aria-current", "date"),
              HtmlLocator.role("button", { name: "Schedule post on 2026-12-21" }),
            ),
          )
          .toExist();
        scene.expectLazyReused();

        // Switch to Month view and advance past midnight from Dec 21 to Dec 22.
        scene.click(HtmlLocator.role("tab", { name: "Month" }));
        scene
          .expect(
            Locator.inside(
              Locator.attr("aria-current", "date"),
              HtmlLocator.role("button", { name: "Add post on December 2026 21" }),
            ),
          )
          .toExist();
        scene.expectLazyReused();

        setClock("2026-12-22T00:05:00Z");
        scene.click(HtmlLocator.role("button", { name: "Today" }));
        scene
          .expect(
            Locator.inside(
              Locator.attr("aria-current", "date"),
              HtmlLocator.role("button", { name: "Add post on December 2026 22" }),
            ),
          )
          .toExist();
        scene
          .expect(
            Locator.inside(
              Locator.attr("aria-current", "date"),
              HtmlLocator.role("button", { name: "Add post on December 2026 21" }),
            ),
          )
          .toBeAbsent();
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            Date.now = originalDateNow;
          }),
        ),
      );
    },
  );
});
