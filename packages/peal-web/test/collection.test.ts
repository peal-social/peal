import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, TestMediaQueries } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import {
  FIRST_GROUP_HEADER_HEIGHT,
  flattenGroupedRows,
  GROUP_HEADER_HEIGHT,
  ITEM_ROW_HEIGHT,
  stepActiveItemId,
} from "../src/collection/CollectionList.ts";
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
import { DESKTOP_SPLIT_QUERY } from "../src/collection/SplitInspector.ts";
import { AppRoute } from "../src/routes.ts";
import { ShellUiProvider, ThemeProvider } from "../src/shell/providers.ts";
import { demoPosts, PostsPreviewScreen, type PreviewPost } from "./fixtures/PostsPreviewHarness.ts";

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
    // First group header and any header immediately after a collapsed group use 38px (36px card + 2px bottom gap);
    // group headers following an item row use 40px (2px top gap + 36px card + 2px bottom gap) so every boundary is 2px.
    expect(flat.sizes).toEqual([
      FIRST_GROUP_HEADER_HEIGHT,
      FIRST_GROUP_HEADER_HEIGHT,
      ITEM_ROW_HEIGHT,
      ITEM_ROW_HEIGHT,
      GROUP_HEADER_HEIGHT,
      ITEM_ROW_HEIGHT,
      ITEM_ROW_HEIGHT,
    ]);
    expect(pruneSelection(["post-1", "post-4", "post-7"], flat.visibleItemIds)).toEqual([
      "post-4",
      "post-7",
    ]);
    expect(stepActiveItemId(flat.visibleItemIds, "post-4", 1)).toBe("post-3");
    expect(stepActiveItemId(flat.visibleItemIds, "post-4", -1)).toBe("post-4");

    // Empty and ungrouped (`__all__`) lists emit zero GroupHeaders and uniform ITEM_ROW_HEIGHT rows
    const emptyFlat = flattenGroupedRows<PreviewPost>([], [], (p) => p.id);
    expect(emptyFlat.rows).toEqual([]);
    expect(emptyFlat.sizes).toEqual([]);
    expect(emptyFlat.visibleItemIds).toEqual([]);

    const ungrouped = groupAndSortItems(filtered.slice(0, 2), {
      display: {
        layout: "list",
        groupBy: "none",
        orderBy: "code",
        orderDirection: "asc",
        showEmptyGroups: false,
        properties: [],
      },
      groups: sampleGroups,
      sorts: sampleSorts,
    });
    const ungroupedFlat = flattenGroupedRows(ungrouped, [], (p) => p.id);
    expect(ungroupedFlat.rows.every((row) => row._tag === "Item")).toBe(true);
    expect(ungroupedFlat.sizes).toEqual([ITEM_ROW_HEIGHT, ITEM_ROW_HEIGHT]);
  });
});

describe("peal-web collection UI interactions", () => {
  it.effect(
    "drills down in FilterMenuPopover, resets on external close, edits compound chips, and never pops inline-add back open after removing last filter",
    () =>
      Effect.gen(function* () {
        yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
        const play = yield* HtmlPlay.make(makePostsHarness({}), {});

        // All 12 virtual rows (4 groups + 8 posts) render upfront thanks to initialCount
        expect(play.root.text()).toContain("PEAL-101");
        yield* play.expect(HtmlLocator.role("region", { name: "Filter" })).toHaveCount(0);

        // Open Filter popover via `f`, drill into Status, search, then close externally via Display button
        yield* play.press("f");
        yield* play.click(HtmlLocator.role("button", { name: "Status" }));
        const statusSearch = HtmlLocator.role("textbox", { name: "Status" });
        yield* play.expect(statusSearch).toBeFocused();
        yield* play.type(statusSearch, "dra");
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));

        // Reopening Filter via `f` resets back to Level 1 with empty query
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
        const rootSearch = HtmlLocator.role("textbox", { name: "Add filter…" });
        yield* play.expect(rootSearch).toHaveValue("");

        // Drill into Status -> select Draft using valid role="checkbox", then close header filter menu
        yield* play.click(HtmlLocator.role("button", { name: "Status" }));
        yield* play.click(HtmlLocator.role("checkbox", { name: /Draft/u }));
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));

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

        // Open inline `+` filter menu inside ActiveFilterCard, then remove the last filter chip
        yield* play.click(HtmlLocator.role("button", { name: "Add filter…" }));
        yield* play.expect(HtmlLocator.role("textbox", { name: "Add filter…" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Remove Status filter" }));
        yield* play.expect(HtmlLocator.role("region", { name: "Filter" })).toHaveCount(0);

        // Adding a new filter from the header must NOT auto-pop the inline `+` menu open
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
        yield* play.click(HtmlLocator.role("button", { name: "Status" }));
        yield* play.click(HtmlLocator.role("checkbox", { name: /Draft/u }));
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
        yield* play.expect(HtmlLocator.role("textbox", { name: "Add filter…" })).toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "configures non-modal Selects, Board layout, empty groups, and display properties via DisplayPopover and resets Selects on external close",
    () =>
      Effect.gen(function* () {
        yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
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

        // Open Display popover, open Grouping Select (modal: false), and directly click Show empty groups sibling
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));
        yield* play.click(HtmlLocator.role("combobox", { name: "Grouping" }));
        yield* play.expect(HtmlLocator.role("listbox", { name: "Grouping" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("switch", { name: "Show empty groups" }));
        yield* play
          .expect(HtmlLocator.role("button", { name: "Toggle Scheduled group" }))
          .toHaveCount(1);

        // Close Display externally by opening Filter, then reopen Display -> Grouping Select is cleanly reset
        yield* play.click(HtmlLocator.role("button", { name: "Filter" }));
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));
        yield* play.expect(HtmlLocator.role("listbox", { name: "Grouping" })).toHaveCount(0);

        // Toggle sort direction and switch to Board layout
        yield* play.click(HtmlLocator.role("button", { name: "Sort ascending" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Sort descending" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("tab", { name: "Board" }));
        yield* play.expect(HtmlLocator.role("region", { name: "Board" })).toHaveCount(1);

        // Toggle "ID" display property off -> PEAL-108 disappears
        yield* play.click(HtmlLocator.role("button", { name: "ID" }));
        expect(play.root.text()).not.toContain("PEAL-108");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "navigates with j/k, never resurrects collapsed selection, and preserves selection when Escape closes an open popover",
    () =>
      Effect.gen(function* () {
        yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
        const play = yield* HtmlPlay.make(makePostsHarness({}), {});

        // Press `x` to select active first row (post-1 inside Needs approval)
        yield* play.press("x");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(1);

        // Open Display popover while selection is active: Escape closes popover and keeps selection intact
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));
        yield* play
          .expect(HtmlLocator.role("switch", { name: "Show empty groups" }))
          .toHaveCount(1);
        yield* play.press("Escape", { modal: true });
        yield* play.expectIgnored();
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Display" }));

        // Collapse then re-expand "Needs approval": pruned selection does NOT resurrect as ghost selection
        yield* play.click(HtmlLocator.role("button", { name: "Toggle Needs approval group" }));
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Toggle Needs approval group" }));
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(0);

        // Step down (`j`), select (`x`), then clear with `Escape` when no popover is open
        yield* play.press("j");
        yield* play.press("x");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(1);
        yield* play.press("Escape");
        yield* play.expect(HtmlLocator.role("region", { name: "1 selected" })).toHaveCount(0);

        // Toolbar button focus & click works cleanly with zero Enter hijacking
        const favBtn = HtmlLocator.role("button", { name: "Toggle favorite" });
        yield* play.focus(favBtn);
        yield* play.expect(favBtn).toBeFocused();
        yield* play.click(favBtn);
        yield* play.expect(favBtn).toHaveAttribute("aria-pressed", "true");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect(
    "drives SplitInspector across Desktop (>=1280px) and Below-Laptop (<1280px) via TestMediaQueries and toggles closed with Cmd+I / Cmd+Shift+I while modal",
    () =>
      Effect.gen(function* () {
        // Start on Desktop (>=1280px): Cmd+I opens inline complementary aside, zero dialog
        yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
        const play = yield* HtmlPlay.make(makePostsHarness({}), {});

        yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);
        yield* play.press("i", { meta: true });
        yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);

        // Dragging the desktop inspector handle past collapseThreshold closes it cleanly
        yield* play.fire(
          HtmlLocator.role("separator", { name: "Resize details panel" }),
          "peal-collapse",
        );
        yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);
        yield* play.press("i", { meta: true });
        yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(1);

        // Switch viewport media query below 1280px -> transitions live to accessible Drawer dialog
        yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, false);
        yield* TestHost.settle;
        yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("complementary")).toHaveCount(0);

        // Pressing Cmd+I while the modal Drawer is open closes it cleanly
        yield* play.press("i", { meta: true, modal: true });
        yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);

        // Re-open in compact mode and confirm Cmd+Shift+I also closes the modal Drawer
        yield* play.click(HtmlLocator.role("button", { name: "Details" }));
        yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(1);
        yield* play.press("i", { meta: true, shift: true, modal: true });
        yield* play.expect(HtmlLocator.role("dialog")).toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );

  it.effect("keeps Board cards inspectable even when their group was collapsed in List view", () =>
    Effect.gen(function* () {
      yield* TestMediaQueries.set(DESKTOP_SPLIT_QUERY, true);
      const play = yield* HtmlPlay.make(makePostsHarness({}), {});

      // Collapse "Needs approval" in List view, then switch to Board layout
      yield* play.click(HtmlLocator.role("button", { name: "Toggle Needs approval group" }));
      yield* play.click(HtmlLocator.role("button", { name: "Display" }));
      yield* play.click(HtmlLocator.role("tab", { name: "Board" }));
      yield* play.click(HtmlLocator.role("button", { name: "Display" }));

      // Clicking PEAL-104 in the Board column opens SplitInspector populated with its details
      yield* play.click(
        HtmlLocator.role("button", {
          name: /Spring product launch carousel across channels/u,
        }),
      );
      yield* play
        .expect(
          HtmlLocator.role("complementary", {
            name: "Spring product launch carousel across channels",
          }),
        )
        .toHaveCount(1);
      expect(play.root.text()).toContain("Six-slide visual walkthrough");
    }).pipe(
      Effect.provide([
        TestHost.layer(),
        TestMediaQueries.layer,
        Router.memory({ routes: AppRoute, url: "/studio/posts" }),
      ]),
    ),
  );
});
