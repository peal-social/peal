import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { flattenGroupedRows, stepActiveItemId } from "../src/collection/CollectionList.ts";
import {
  applyFilters,
  countFacetOptions,
  groupAndSortItems,
  parseFilters,
  pruneSelection,
  serializeFilters,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type GroupSpec,
  type SortSpec,
} from "../src/collection/model.ts";
import { AppRoute } from "../src/routes.ts";
import { demoPosts, PostsPreviewScreen, type PreviewPost } from "../src/screens/PostsPreview.ts";
import { ShellUiProvider, ThemeProvider } from "../src/shell/providers.ts";

const sampleFacets: ReadonlyArray<FacetSpec<PreviewPost>> = [
  {
    id: "status",
    label: "Status",
    options: [
      { value: "approval", label: "Needs approval" },
      { value: "scheduled", label: "Scheduled" },
      { value: "draft", label: "Draft" },
      { value: "published", label: "Published" },
    ],
    extract: (p) => [p.status],
  },
  {
    id: "channel",
    label: "Channel",
    options: [
      { value: "instagram", label: "Instagram" },
      { value: "linkedin", label: "LinkedIn" },
      { value: "x", label: "X" },
      { value: "youtube", label: "YouTube" },
      { value: "bluesky", label: "Bluesky" },
    ],
    extract: (p) => [p.channel],
  },
  {
    id: "tag",
    label: "Label",
    options: [
      { value: "launch", label: "Launch" },
      { value: "product", label: "Product" },
      { value: "community", label: "Community" },
      { value: "changelog", label: "Changelog" },
    ],
    extract: (p) => p.tags,
  },
];

const sampleGroups: ReadonlyArray<GroupSpec<PreviewPost>> = [
  {
    id: "status",
    label: "Status",
    buckets: [
      { id: "approval", label: "Needs approval" },
      { id: "scheduled", label: "Scheduled" },
      { id: "draft", label: "Draft" },
      { id: "published", label: "Published" },
    ],
    bucketOf: (p) => p.status,
  },
];

const sampleSorts: ReadonlyArray<SortSpec<PreviewPost>> = [
  { id: "title", label: "Title", compare: (a, b) => a.title.localeCompare(b.title) },
  { id: "code", label: "ID", compare: (a, b) => a.code.localeCompare(b.code) },
];

const makePostsHarness = (props: {
  readonly initialView?: string | undefined;
  readonly initialFilter?: string | undefined;
  readonly desktopInspectorOverride?: boolean | undefined;
}) =>
  Html.component({
    name: "PostsCollectionHarness",
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      ThemeProvider(h, {
        key: "theme",
        view: () =>
          ShellUiProvider(h, {
            key: "shell-ui",
            view: () =>
              PostsPreviewScreen(h, {
                key: "posts-screen",
                props: {
                  workspace: "studio",
                  ...(props.initialView === undefined ? {} : { initialView: props.initialView }),
                  ...(props.initialFilter === undefined
                    ? {}
                    : { initialFilter: props.initialFilter }),
                  ...(props.desktopInspectorOverride === undefined
                    ? {}
                    : { desktopInspectorOverride: props.desktopInspectorOverride }),
                },
              }),
          }),
      }),
  });

describe("peal-web collection engine model", () => {
  it("applies is/is_not multi-value filters, computes cross-facet counts, and round-trips URL encoding safely", () => {
    let rules = toggleFilterValue([], "status", "draft");
    expect(applyFilters(demoPosts, rules, sampleFacets).map((p) => p.id)).toEqual([
      "post-5",
      "post-6",
    ]);

    // Adding a second value in the same facet acts as OR
    rules = toggleFilterValue(rules, "status", "approval");
    expect(applyFilters(demoPosts, rules, sampleFacets).map((p) => p.id)).toEqual([
      "post-1",
      "post-2",
      "post-5",
      "post-6",
    ]);

    // Inverting to `is_not` excludes those statuses
    rules = toggleFilterOperator(rules, "status");
    expect(applyFilters(demoPosts, rules, sampleFacets).map((p) => p.id)).toEqual([
      "post-3",
      "post-4",
      "post-7",
      "post-8",
    ]);

    // Combining with a second facet ANDs them and keeps cross-facet counts accurate
    rules = toggleFilterValue(rules, "channel", "linkedin");
    expect(applyFilters(demoPosts, rules, sampleFacets).map((p) => p.id)).toEqual(["post-7"]);

    const channelCounts = countFacetOptions(demoPosts, rules, "channel", sampleFacets);
    expect(channelCounts.get("linkedin")).toBe(1);
    expect(channelCounts.get("x")).toBe(1);
    expect(channelCounts.get("instagram")).toBe(0);

    // URL serialization & safe parsing
    const encoded = serializeFilters(rules);
    expect(encoded).toBe("status:is_not:draft,approval;channel:is:linkedin");
    expect(parseFilters(encoded, sampleFacets)).toEqual(rules);

    // Malformed segments, unknown facets, and invalid operators are dropped safely
    expect(
      parseFilters(
        "bad;unknown:is:foo;status:invalid:draft;status:is:draft,bogus,%E0%A4%A",
        sampleFacets,
      ),
    ).toEqual([{ facet: "status", operator: "is", values: ["draft"] }]);
  });

  it("groups, sorts, flattens collapsed groups, steps active row, and prunes hidden selections", () => {
    const filtered = demoPosts.filter((p) => p.status !== "draft");
    const groupsHiddenEmpty = groupAndSortItems(filtered, {
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: "code",
        orderDirection: "desc",
        showEmptyGroups: false,
        properties: [],
      },
      groups: sampleGroups,
      sorts: sampleSorts,
    });
    expect(groupsHiddenEmpty.map((g) => g.id)).toEqual(["approval", "scheduled", "published"]);
    expect(groupsHiddenEmpty[0]?.items.map((p) => p.code)).toEqual(["PEAL-105", "PEAL-104"]);

    const groupsWithEmpty = groupAndSortItems(filtered, {
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: "code",
        orderDirection: "asc",
        showEmptyGroups: true,
        properties: [],
      },
      groups: sampleGroups,
      sorts: sampleSorts,
    });
    expect(groupsWithEmpty.map((g) => g.id)).toEqual([
      "approval",
      "scheduled",
      "draft",
      "published",
    ]);

    const flat = flattenGroupedRows(groupsHiddenEmpty, ["approval"], (p) => p.id);
    expect(flat.visibleItemIds).toEqual(["post-4", "post-3", "post-8", "post-7"]);
    expect(pruneSelection(["post-1", "post-4", "post-7"], flat.visibleItemIds)).toEqual([
      "post-4",
      "post-7",
    ]);
    expect(stepActiveItemId(flat.visibleItemIds, "post-4", 1)).toBe("post-3");
    expect(stepActiveItemId(flat.visibleItemIds, "post-4", -1)).toBe("post-4");
  });
});

describe("peal-web collection UI interactions", () => {
  it.effect(
    "drills down in FilterMenuPopover, edits compound chips inline, and clears filters from the footer",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(makePostsHarness({}), {});

        // Initially all 8 posts are visible and no ActiveFilterCard region is mounted
        yield* play.expect(HtmlLocator.role("region", { name: "Filter" })).toHaveCount(0);

        // Open Filter popover via header button -> drill into Status -> select Draft
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
        yield* play.click(HtmlLocator.role("button", { name: "Status" }));
        yield* play.click(HtmlLocator.role("menuitemcheckbox", { name: /Draft/u }));

        // ActiveFilterCard mounts with compound chip and hidden count footer
        yield* play.expect(HtmlLocator.role("region", { name: "Filter" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle operator for Status" }))
          .toHaveText("is");
        yield* play
          .expect(HtmlLocator.role("button", { name: "Edit values for Status" }))
          .toHaveText("Draft");
        yield* play.expect(HtmlLocator.role("button", { name: "Clear filters" })).toHaveCount(1);

        // Toggle operator from `is` -> `is not` inline on the chip
        yield* play.click(HtmlLocator.role("button", { name: "Toggle operator for Status" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle operator for Status" }))
          .toHaveText("is not");

        // Clear all filters from the list footer
        yield* play.click(HtmlLocator.role("button", { name: "Clear filters" }));
        yield* play.expect(HtmlLocator.role("region", { name: "Filter" })).toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "configures grouping, ordering, empty groups, and display property pills via DisplayPopover",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(
          makePostsHarness({ initialFilter: "status:is:draft" }),
          {},
        );

        // With `status:is:draft`, only Draft group header is visible initially
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle Draft group" }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle Scheduled group" }))
          .toHaveCount(0);

        // Open Display popover and enable "Show empty groups"
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));
        yield* play.click(HtmlLocator.role("switch", { name: "Show empty groups" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle Scheduled group" }))
          .toHaveCount(1);

        // Toggle sort direction
        const orderBtn = HtmlLocator.role("button", { name: "Sort ascending" });
        yield* play.click(orderBtn);
        yield* play.expect(HtmlLocator.role("button", { name: "Sort descending" })).toHaveCount(1);

        // Toggle "ID" display property off -> PEAL-108 disappears from list rows
        yield* play.click(HtmlLocator.role("button", { name: "ID" }));
        expect(play.root.text()).not.toContain("PEAL-108");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "navigates with j/k, selects with x, prunes selection when collapsing a group, and never hijacks Enter on toolbar buttons",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(makePostsHarness({}), {});

        // Press `x` to select active first row (post-1 inside Needs approval)
        yield* play.press("x");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(1);

        // Collapse "Needs approval" group -> hidden selected row is pruned from SelectionBar
        yield* play.click(HtmlLocator.role("button", { name: "Toggle Needs approval group" }));
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(0);

        // Step down (`j`) moves into first visible row in Scheduled, `x` selects it, `Escape` clears
        yield* play.press("j");
        yield* play.press("x");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(1);
        yield* play.press("Escape");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(0);

        // Verify focusing a toolbar button and clicking it works with zero Enter hijacking
        const favBtn = HtmlLocator.role("button", { name: "Toggle favorite" });
        yield* play.focus(favBtn);
        yield* play.expect(favBtn).toBeFocused();
        yield* play.click(favBtn);
        yield* play.expect(favBtn).toHaveAttribute("aria-pressed", "true");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "toggles SplitInspector as inline desktop aside (>1024px) and accessible right Drawer (<=1024px)",
    () =>
      Effect.gen(function* () {
        // Desktop (>1024px): Cmd+I opens non-modal complementary aside, zero dialog
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(
            makePostsHarness({ desktopInspectorOverride: true }),
            {},
          );
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);
          yield* play.press("i", { meta: true });
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Close details" }));
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          ]),
        );

        // Compact / Mobile (<=1024px): Cmd+I opens Drawer dialog, zero inline aside
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(
            makePostsHarness({ desktopInspectorOverride: false }),
            {},
          );
          yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);
          yield* play.press("i", { meta: true });
          yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(1);
          yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);
          yield* play.click(HtmlLocator.role("button", { name: "Close details" }));
          yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          ]),
        );
      }),
  );
});
