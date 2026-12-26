import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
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

const OpenMenuProps = Schema.Struct({ open: Schema.Boolean });
const isOpenMenuProps = Schema.is(OpenMenuProps);

const findElement = <M>(
  root: View.Node<M, unknown>,
  predicate: (node: View.Element<M, unknown>) => boolean,
): View.Element<M, unknown> | undefined => {
  for (const node of View.nodes(root)) {
    if (node._tag === "Element" && predicate(node)) {
      return node;
    }
  }

  return undefined;
};

const findChildByKey = <M>(
  root: View.Node<M, unknown>,
  key: string,
): View.Child<M, unknown> | undefined => {
  for (const node of View.nodes(root)) {
    if (node._tag === "Child" && node.key === key) {
      return node;
    }
  }

  return undefined;
};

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
    "never serves stale h.lazy output across persistent cache on row menus, post duplication, or display toggles",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ postCount: 80 });
        const route = AppRoute.Publish({ params: { workspace: "northstar" } });
        const props = { route };
        const story = yield* Story.make(App, props).pipe(
          Effect.provide(makeTestAppLayer("/northstar/publish")),
        );

        story.given((model) => ({ ...model, snapshot }));
        story.loaded("persistedWorkspace", snapshot);

        // One persistent LazyStore shared across every render, matching the live browser host.
        const lazyStore: View.LazyStore = { lazy: undefined };
        const render = () =>
          App.view(
            story.current.model,
            props,
            undefined,
            undefined,
            undefined,
            undefined,
            lazyStore,
          );

        const initialTree = render();
        const menuBefore = findChildByKey(initialTree, "post-menu-post_bulk_000");
        assert.isDefined(menuBefore);
        assert.isTrue(isOpenMenuProps(menuBefore.props) && !menuBefore.props.open);
        const siblingCardBefore = findElement(
          initialTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
        );
        assert.isDefined(siblingCardBefore);
        assert.include(View.textOf(initialTree), "Synthetic fleet update body number 001");

        // Opening row 0's menu updates row 0 immediately while reusing row 1 from the shared h.lazy cache.
        story.send(AppMessage.ToggledRowMenu({ rowId: "post-post_bulk_000" }));
        const menuOpenTree = render();
        const menuAfter = findChildByKey(menuOpenTree, "post-menu-post_bulk_000");
        assert.isDefined(menuAfter);
        assert.isTrue(isOpenMenuProps(menuAfter.props) && menuAfter.props.open);
        const siblingCardAfterMenu = findElement(
          menuOpenTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
        );
        assert.strictEqual(siblingCardAfterMenu, siblingCardBefore);

        // Duplicating creates a draft (which sorts after all 80 scheduled posts) yet renders immediately via pinning.
        story.send(AppMessage.DuplicatedPost({ postId: "post_bulk_000" }));
        const duplicatedTree = render();
        assert.include(View.textOf(duplicatedTree), "Bulk Post 000 (Copy)");

        // Toggling Display property (Preview) invalidates cached lazy cards immediately across the shared store.
        story.send(AppMessage.ToggledPublishDisplayProp({ propId: "preview" }));
        const hiddenPreviewTree = render();
        assert.notInclude(View.textOf(hiddenPreviewTree), "Synthetic fleet update body number 001");

        story.send(AppMessage.ToggledPublishDisplayProp({ propId: "preview" }));
        const restoredPreviewTree = render();
        assert.include(View.textOf(restoredPreviewTree), "Synthetic fleet update body number 001");
      }),
  );

  it.effect(
    "reuses lazy Publish cards while typing in Composer and updates the edited card immediately on save",
    () =>
      Effect.gen(function* () {
        const snapshot = makeLargeWorkspaceSnapshot({ postCount: 80 });
        const primary = snapshot.workspaces[0];
        const targetPost = primary?.posts[1];
        if (primary === undefined || targetPost === undefined) {
          throw new Error("Expected primary workspace and target post");
        }
        const draft = postToDraft(targetPost, primary.timezone, primary.mediaAssets);
        const route = AppRoute.PublishPost({
          params: { postId: targetPost.id, workspace: "northstar" },
        });
        const props = { route };
        const story = yield* Story.make(App, props).pipe(
          Effect.provide(makeTestAppLayer(`/northstar/publish/${targetPost.id}`)),
        );

        story.given((model) => ({
          ...model,
          composerBaselineDraft: draft,
          composerDraft: draft,
          snapshot,
        }));
        story.loaded("persistedWorkspace", snapshot);

        const lazyStore: View.LazyStore = { lazy: undefined };
        const render = () =>
          App.view(
            story.current.model,
            props,
            undefined,
            undefined,
            undefined,
            undefined,
            lazyStore,
          );

        const initialTree = render();
        const card0Before = findElement(
          initialTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_000",
        );
        const card1Before = findElement(
          initialTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
        );
        assert.isDefined(card0Before);
        assert.isDefined(card1Before);
        assert.include(View.textOf(card1Before), "Bulk Post 001");

        // Typing in Composer reuses the entire lazy Publish list behind the drawer.
        story.send(AppMessage.ChangedComposerTitle({ value: "Updated Fleet Headline" }));
        const typingTree = render();
        assert.strictEqual(
          findElement(
            typingTree,
            (node) => node.tag === "article" && node.elementKey === "post_bulk_000",
          ),
          card0Before,
        );
        assert.strictEqual(
          findElement(
            typingTree,
            (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
          ),
          card1Before,
        );

        // Saving updates the edited card immediately (never serving stale cached output).
        story.send(AppMessage.SavedComposerPost({ status: "draft" }));
        const savedTree = render();
        const card0AfterSave = findElement(
          savedTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_000",
        );
        const card1AfterSave = findElement(
          savedTree,
          (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
        );
        assert.isDefined(card0AfterSave);
        assert.isDefined(card1AfterSave);
        assert.notStrictEqual(card1AfterSave, card1Before);
        assert.include(View.textOf(card1AfterSave), "Updated Fleet Headline");

        // Subsequent Composer keystrokes reuse the freshly updated Publish list from the shared store.
        story.send(AppMessage.ChangedComposerText({ value: "Follow-up copy after save" }));
        const afterSaveTypingTree = render();
        assert.strictEqual(
          findElement(
            afterSaveTypingTree,
            (node) => node.tag === "article" && node.elementKey === "post_bulk_000",
          ),
          card0AfterSave,
        );
        assert.strictEqual(
          findElement(
            afterSaveTypingTree,
            (node) => node.tag === "article" && node.elementKey === "post_bulk_001",
          ),
          card1AfterSave,
        );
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

        // Share ONE persistent LazyStore across every before/after-midnight render (matching live runtime).
        const lazyStore: View.LazyStore = { lazy: undefined };
        const render = (model: {
          readonly offset: number;
          readonly range: "week" | "month";
          readonly tick: number;
        }) => CalendarProbe.view(model, {}, undefined, undefined, undefined, undefined, lazyStore);

        const findTodayCell = (tree: View.Node<typeof CalendarProbeMsg.Type, never>) =>
          findElement(tree, (node) => node.attrs["aria-current"] === "date");

        // Sunday night before midnight: Week of Dec 14-20, today highlight on 2026-12-20.
        const weekBefore1 = render({ offset: 0, range: "week", tick: 0 });
        assert.include(View.textOf(weekBefore1), "Week of Dec 14–20, 2026");
        const weekTodayBefore = findTodayCell(weekBefore1);
        assert.isDefined(weekTodayBefore);
        assert.isDefined(
          findElement(
            weekTodayBefore,
            (node) => node.attrs["aria-label"] === "Schedule post on 2026-12-20",
          ),
        );

        // Repeat render before midnight MUST hit the shared h.lazy cache (same section reference).
        const weekBefore2 = render({ offset: 0, range: "week", tick: 1 });
        assert.strictEqual(findTodayCell(weekBefore2), weekTodayBefore);

        // Advance past midnight into Monday 2026-12-21 and re-render at offset 0 (same as clicking Today).
        setClock("2026-12-21T00:05:00Z");
        const weekAfter = render({ offset: 0, range: "week", tick: 2 });
        assert.include(View.textOf(weekAfter), "Week of Dec 21–27, 2026");
        const weekTodayAfter = findTodayCell(weekAfter);
        assert.isDefined(weekTodayAfter);
        assert.notStrictEqual(weekTodayAfter, weekTodayBefore);
        assert.isDefined(
          findElement(
            weekTodayAfter,
            (node) => node.attrs["aria-label"] === "Schedule post on 2026-12-21",
          ),
        );

        // Switch to Month view on Dec 21, verify cache hit before midnight, then advance to Dec 22.
        const monthBefore1 = render({ offset: 0, range: "month", tick: 3 });
        const monthTodayBefore = findTodayCell(monthBefore1);
        assert.isDefined(monthTodayBefore);
        assert.isDefined(
          findElement(
            monthTodayBefore,
            (node) => node.attrs["aria-label"] === "Add post on December 2026 21",
          ),
        );

        const monthBefore2 = render({ offset: 0, range: "month", tick: 4 });
        assert.strictEqual(findTodayCell(monthBefore2), monthTodayBefore);

        setClock("2026-12-22T00:05:00Z");
        const monthAfter = render({ offset: 0, range: "month", tick: 5 });
        const monthTodayAfter = findTodayCell(monthAfter);
        assert.isDefined(monthTodayAfter);
        assert.notStrictEqual(monthTodayAfter, monthTodayBefore);
        assert.isDefined(
          findElement(
            monthTodayAfter,
            (node) => node.attrs["aria-label"] === "Add post on December 2026 22",
          ),
        );
        assert.isUndefined(
          findElement(
            monthTodayAfter,
            (node) => node.attrs["aria-label"] === "Add post on December 2026 21",
          ),
        );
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
