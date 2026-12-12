import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  SelectionBar,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  parseFilters,
  pruneSelection,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { formatShortDate } from "#lib/intl-cache";
import { AppRoute } from "#routes";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { Avatar } from "#ui/avatar";
import { Badge, BadgeDot } from "#ui/badge";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { Separator } from "#ui/separator";

const PostStatusSchema = Schema.Literals(["draft", "scheduled", "approval", "published"]);
type PostStatus = typeof PostStatusSchema.Type;

export interface PreviewPost {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly body: string;
  readonly status: PostStatus;
  readonly channel: "instagram" | "linkedin" | "x" | "youtube" | "bluesky";
  readonly tags: ReadonlyArray<string>;
  readonly author: string;
  readonly scheduledAt: string;
}

const statusMeta: Readonly<Record<PostStatus, { readonly label: string; readonly color: string }>> =
  {
    approval: { label: t("posts.status.approval"), color: "#e5a93c" },
    scheduled: { label: t("posts.status.scheduled"), color: "#5874ff" },
    draft: { label: t("posts.status.draft"), color: "#9699a3" },
    published: { label: t("posts.status.published"), color: "#36b37e" },
  };

const channelMeta: Readonly<
  Record<PreviewPost["channel"], { readonly label: string; readonly color: string }>
> = {
  instagram: { label: "Instagram", color: "#e1306c" },
  linkedin: { label: "LinkedIn", color: "#0a66c2" },
  x: { label: "X", color: "#71767b" },
  youtube: { label: "YouTube", color: "#ff3b30" },
  bluesky: { label: "Bluesky", color: "#1185fe" },
};

const tagOptions = [
  { value: "launch", label: "Launch", color: "#5874ff" },
  { value: "product", label: "Product", color: "#36b37e" },
  { value: "community", label: "Community", color: "#e5a93c" },
  { value: "changelog", label: "Changelog", color: "#b9a6ff" },
] as const;

export const demoPosts: ReadonlyArray<PreviewPost> = [
  {
    id: "post-1",
    code: "PEAL-104",
    title: "Spring product launch carousel across channels",
    body: "Six-slide visual walkthrough highlighting scheduled queues, instant team approvals, and cross-channel previews.",
    status: "approval",
    channel: "instagram",
    tags: ["launch", "product"],
    author: "Alex Martin",
    scheduledAt: "2026-12-15T14:00:00Z",
  },
  {
    id: "post-2",
    code: "PEAL-105",
    title: "How our engineering team cut web boot latency below 120ms",
    body: "Technical breakdown covering local IndexedDB hydration, strict bundle splitting, and zero-blast-radius shell state.",
    status: "approval",
    channel: "linkedin",
    tags: ["product", "changelog"],
    author: "Camille Laurent",
    scheduledAt: "2026-12-16T09:30:00Z",
  },
  {
    id: "post-3",
    code: "PEAL-106",
    title: "Release notes thread: keyboard-first scheduling & bulk actions",
    body: "Short 4-post thread showcasing command palette navigation, multi-select workflows, and saved collection views.",
    status: "scheduled",
    channel: "x",
    tags: ["changelog", "launch"],
    author: "Alex Martin",
    scheduledAt: "2026-12-17T16:00:00Z",
  },
  {
    id: "post-4",
    code: "PEAL-107",
    title: "Customer spotlight: running 14 brand accounts from one inbox",
    body: "2-minute interview clip with captions and localized chapter timestamps ready for Friday afternoon publish.",
    status: "scheduled",
    channel: "youtube",
    tags: ["community"],
    author: "Nadia Benali",
    scheduledAt: "2026-12-18T15:00:00Z",
  },
  {
    id: "post-5",
    code: "PEAL-108",
    title: "Open-source roadmap Q1 preview & community poll",
    body: "Drafting options for the next two social platform adapters and inviting contributors to vote on priorities.",
    status: "draft",
    channel: "bluesky",
    tags: ["community", "product"],
    author: "Samira Okafor",
    scheduledAt: "2026-12-20T11:00:00Z",
  },
  {
    id: "post-6",
    code: "PEAL-109",
    title: "Behind-the-scenes reel: studio photography setup for product shots",
    body: "Vertical 30-second reel with lighting checklist and clean lower-third typography.",
    status: "draft",
    channel: "instagram",
    tags: ["community"],
    author: "Nadia Benali",
    scheduledAt: "2026-12-21T13:00:00Z",
  },
  {
    id: "post-7",
    code: "PEAL-101",
    title: "December changelog: faster media uploads and video thumbnails",
    body: "Shipped direct multipart uploads with instant preview frames across Instagram, LinkedIn, and YouTube.",
    status: "published",
    channel: "linkedin",
    tags: ["changelog"],
    author: "Camille Laurent",
    scheduledAt: "2026-12-10T10:00:00Z",
  },
  {
    id: "post-8",
    code: "PEAL-102",
    title: "Welcome to our self-hostable social scheduling workspace",
    body: "Zero external lock-in, single-command local boot, and full REST + SDK coverage for automation pipelines.",
    status: "published",
    channel: "bluesky",
    tags: ["launch"],
    author: "Alex Martin",
    scheduledAt: "2026-12-09T12:00:00Z",
  },
];

const postFacets: ReadonlyArray<FacetSpec<PreviewPost> & { readonly icon: CollectionIcon }> = [
  {
    id: "status",
    label: t("posts.facet.status"),
    icon: "status",
    options: (["approval", "scheduled", "draft", "published"] as const).map((key) => ({
      value: key,
      label: statusMeta[key].label,
      color: statusMeta[key].color,
    })),
    extract: (post) => [post.status],
  },
  {
    id: "channel",
    label: t("posts.facet.channel"),
    icon: "channel",
    options: (["instagram", "linkedin", "x", "youtube", "bluesky"] as const).map((key) => ({
      value: key,
      label: channelMeta[key].label,
      color: channelMeta[key].color,
    })),
    extract: (post) => [post.channel],
  },
  {
    id: "tag",
    label: t("posts.facet.label"),
    icon: "tag",
    options: [...tagOptions],
    extract: (post) => post.tags,
  },
];

const postGroups: ReadonlyArray<GroupSpec<PreviewPost>> = [
  {
    id: "status",
    label: t("posts.facet.status"),
    buckets: (["approval", "scheduled", "draft", "published"] as const).map((key) => ({
      id: key,
      label: statusMeta[key].label,
      color: statusMeta[key].color,
    })),
    bucketOf: (post) => post.status,
  },
  {
    id: "channel",
    label: t("posts.facet.channel"),
    buckets: (["instagram", "linkedin", "x", "youtube", "bluesky"] as const).map((key) => ({
      id: key,
      label: channelMeta[key].label,
      color: channelMeta[key].color,
    })),
    bucketOf: (post) => post.channel,
  },
];

const postSorts: ReadonlyArray<SortSpec<PreviewPost>> = [
  {
    id: "scheduledAt",
    label: t("posts.sort.scheduledAt"),
    compare: (a, b) => a.scheduledAt.localeCompare(b.scheduledAt),
  },
  {
    id: "title",
    label: t("posts.sort.title"),
    compare: (a, b) => a.title.localeCompare(b.title),
  },
  {
    id: "code",
    label: t("posts.sort.code"),
    compare: (a, b) => a.code.localeCompare(b.code),
  },
];

const viewTabs = [
  { id: "all", label: t("posts.tab.all") },
  { id: "approval", label: t("posts.status.approval") },
  { id: "scheduled", label: t("posts.status.scheduled") },
  { id: "drafts", label: t("nav.drafts") },
] as const;

const layoutOptions = [
  { id: "list", label: t("posts.layout.list"), icon: "list" as const },
  { id: "board", label: t("posts.layout.board"), icon: "board" as const },
];

const propertyOptions = [
  { id: "code", label: t("posts.prop.code") },
  { id: "channel", label: t("posts.prop.channel") },
  { id: "tags", label: t("posts.prop.tags") },
  { id: "author", label: t("posts.prop.author") },
  { id: "date", label: t("posts.prop.date") },
];

const rowContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("posts.action.inspect") },
  { value: "approve", label: t("posts.action.markScheduled") },
  { value: "delete", label: t("posts.action.delete"), destructive: true, separatorBefore: true },
];

const PostsPreviewProps = Schema.Struct({
  workspace: Schema.String,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const PostsPreviewModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: Schema.String,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  inspectorTab: Schema.String,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  selectedIds: Schema.Array(Schema.String),
  deletedIds: Schema.Array(Schema.String),
  statusOverrides: Schema.Record(Schema.String, PostStatusSchema),
});

type PostsPreviewState = typeof PostsPreviewModel.Type;

const PostsPreviewMsg = UiSchema.TaggedEnum({
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInspector: {},
  ClosedInspector: {},
  SelectedInspectorTab: { id: Schema.String },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  ToggledSelectRow: { id: Schema.String },
  ClearedSelection: {},
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  ToggledActiveRowSelection: {},
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  DeletedSelected: {},
  OpenedPalette: {},
});

const filterByTab = (
  items: ReadonlyArray<PreviewPost>,
  tab: string,
): ReadonlyArray<PreviewPost> => {
  switch (tab) {
    case "approval":
      return items.filter((p) => p.status === "approval");
    case "scheduled":
      return items.filter((p) => p.status === "scheduled");
    case "drafts":
      return items.filter((p) => p.status === "draft");
    default:
      return items;
  }
};

const computeView = (model: PostsPreviewState) => {
  const livePosts = demoPosts
    .filter((post) => !model.deletedIds.includes(post.id))
    .map((post) => {
      const override = model.statusOverrides[post.id];
      return override === undefined ? post : { ...post, status: override };
    });
  const tabPosts = filterByTab(livePosts, model.activeTab);
  const filteredPosts = applyFilters(tabPosts, model.rules, postFacets);
  const groups = groupAndSortItems(filteredPosts, {
    display: model.display,
    groups: postGroups,
    sorts: postSorts,
  });
  const flattened = flattenGroupedRows(
    groups,
    model.display.layout === "board" ? [] : model.collapsedGroups,
    (post) => post.id,
  );
  return { livePosts, tabPosts, filteredPosts, groups, flattened };
};

/**
 * Reconciles `selectedIds` and `activeId` strictly against currently visible
 * rows whenever filters, tabs, collapsed groups, or deletions change.
 */
const reconcileVisibility = (next: PostsPreviewState): PostsPreviewState => {
  const { flattened } = computeView(next);
  const visibleIds = flattened.visibleItemIds;
  const prunedSelected = [...pruneSelection(next.selectedIds, visibleIds)];
  const nextActive =
    next.activeId !== null && visibleIds.includes(next.activeId)
      ? next.activeId
      : (visibleIds[0] ?? null);
  return { ...next, selectedIds: prunedSelected, activeId: nextActive };
};

const syncSearchUrl = (workspace: string, activeTab: string, rules: ReadonlyArray<FilterRule>) => {
  const filter = serializeFilters(rules);
  return Router.replace(
    AppRoute,
    AppRoute.WorkspacePosts({
      params: { workspace },
      search: {
        ...(activeTab === "all" ? {} : { view: activeTab }),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
};

/**
 * Interactive Posts collection workspace demonstrating the full reusable
 * `#collection/*` engine (replaced by live `@alchemy.run/domain` queries in PR #6).
 */
export const PostsPreviewScreen = Html.component({
  name: "PostsPreviewScreen",
  props: PostsPreviewProps,
  model: PostsPreviewModel,
  message: PostsPreviewMsg,
}).make({
  init: ({ props }) => {
    const base: PostsPreviewState = {
      favorite: false,
      activeTab:
        props.initialView !== undefined && viewTabs.some((tab) => tab.id === props.initialView)
          ? props.initialView
          : "all",
      filterOpen: false,
      displayOpen: false,
      inspectorOpen: false,
      inspectorTab: "details",
      rules: [...parseFilters(props.initialFilter, postFacets)],
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: "scheduledAt",
        orderDirection: "asc",
        showEmptyGroups: false,
        properties: ["code", "channel", "tags", "author", "date"],
      },
      collapsedGroups: [],
      activeId: demoPosts[0]?.id ?? null,
      scrollSeq: 0,
      selectedIds: [],
      deletedIds: [],
      statusOverrides: {},
    };
    return reconcileVisibility(base);
  },
  update: {
    ToggledFavorite: ($) => $.evolve({ favorite: (v) => !v }),
    SelectedTab: ($, { id }) => {
      const next = reconcileVisibility({ ...$.model, activeTab: id, selectedIds: [] });
      return $.set(next).run(syncSearchUrl($.props.workspace, next.activeTab, next.rules));
    },
    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),
    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),
    ToggledInspector: ($) => $.evolve({ inspectorOpen: (open) => !open }),
    ClosedInspector: ($) => $.evolve({ inspectorOpen: false }),
    SelectedInspectorTab: ($, { id }) => $.evolve({ inspectorTab: id }),
    ToggledFilterValue: ($, { facet, value }) => {
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      const next = reconcileVisibility({ ...$.model, rules });
      return $.set(next).run(syncSearchUrl($.props.workspace, next.activeTab, next.rules));
    },
    ToggledFilterOperator: ($, { facet }) => {
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      const next = reconcileVisibility({ ...$.model, rules });
      return $.set(next).run(syncSearchUrl($.props.workspace, next.activeTab, next.rules));
    },
    RemovedFilterFacet: ($, { facet }) => {
      const rules = [...removeFilterFacet($.model.rules, facet)];
      const next = reconcileVisibility({ ...$.model, rules });
      return $.set(next).run(syncSearchUrl($.props.workspace, next.activeTab, next.rules));
    },
    ClearedFilters: ($) => {
      const next = reconcileVisibility({ ...$.model, rules: [] });
      return $.set(next).run(syncSearchUrl($.props.workspace, next.activeTab, next.rules));
    },
    ChangedLayout: ($, { layout }) =>
      $.set(
        reconcileVisibility({
          ...$.model,
          display: { ...$.model.display, layout },
        }),
      ),
    ChangedGroupBy: ($, { groupBy }) =>
      $.set(
        reconcileVisibility({
          ...$.model,
          display: { ...$.model.display, groupBy },
          collapsedGroups: [],
        }),
      ),
    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: (d) => ({ ...d, orderBy }) }),
    ToggledOrderDirection: ($) =>
      $.evolve({
        display: (d) => ({
          ...d,
          orderDirection: d.orderDirection === "asc" ? "desc" : "asc",
        }),
      }),
    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: (d) => ({ ...d, showEmptyGroups: show }) }),
    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: (d) => ({ ...d, properties: [...toggleArrayValue(d.properties, property)] }),
      }),
    ToggledGroup: ($, { groupId }) =>
      $.set(
        reconcileVisibility({
          ...$.model,
          collapsedGroups: [...toggleArrayValue($.model.collapsedGroups, groupId)],
        }),
      ),
    ActivatedRow: ($, { id }) => $.evolve({ activeId: id, inspectorOpen: true }),
    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        selectedIds: (selected) => [...toggleArrayValue(selected, id)],
      }),
    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),
    SteppedRow: ($, { delta }) => {
      const { flattened } = computeView($.model);
      const next = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (next === null || next === $.model.activeId) {
        return $.model;
      }
      return $.evolve({ activeId: next, scrollSeq: (seq) => seq + 1 });
    },
    ToggledActiveRowSelection: ($) => {
      const { flattened } = computeView($.model);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.model;
      }
      return $.evolve({
        activeId: target,
        selectedIds: (selected) => [...toggleArrayValue(selected, target)],
      });
    },
    OpenedActiveRowInspector: ($) => {
      const { flattened } = computeView($.model);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      return $.evolve({ activeId: target, inspectorOpen: true });
    },
    PickedContextAction: ($, { id, action }) => {
      if (action === "inspect") {
        return $.evolve({ activeId: id, inspectorOpen: true });
      }
      if (action === "approve") {
        return $.set(
          reconcileVisibility({
            ...$.model,
            statusOverrides: { ...$.model.statusOverrides, [id]: "scheduled" },
          }),
        );
      }
      if (action === "delete") {
        return $.set(
          reconcileVisibility({
            ...$.model,
            deletedIds: $.model.deletedIds.includes(id)
              ? $.model.deletedIds
              : [...$.model.deletedIds, id],
            selectedIds: $.model.selectedIds.filter((item) => item !== id),
          }),
        );
      }
      return $.model;
    },
    DeletedSelected: ($) => {
      if ($.model.selectedIds.length === 0) {
        return $.model;
      }
      const removed = new Set($.model.selectedIds);
      return $.set(
        reconcileVisibility({
          ...$.model,
          deletedIds: [
            ...$.model.deletedIds,
            ...$.model.selectedIds.filter((id) => !$.model.deletedIds.includes(id)),
          ],
          selectedIds: [],
          activeId:
            $.model.activeId !== null && removed.has($.model.activeId) ? null : $.model.activeId,
        }),
      );
    },
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        { key: "j", message: PostsPreviewMsg.SteppedRow({ delta: 1 }) },
        { key: "k", message: PostsPreviewMsg.SteppedRow({ delta: -1 }) },
        { key: "x", message: PostsPreviewMsg.ToggledActiveRowSelection() },
        { key: "o", message: PostsPreviewMsg.OpenedActiveRowInspector() },
        { key: "f", message: PostsPreviewMsg.SetFilterOpen({ open: true }) },
        {
          key: "i",
          mod: true,
          whileModal: model.inspectorOpen,
          whileTyping: true,
          message: PostsPreviewMsg.ToggledInspector(),
        },
        ...(model.selectedIds.length > 0 && !model.filterOpen && !model.displayOpen
          ? [{ key: "Escape", message: PostsPreviewMsg.ClearedSelection() }]
          : []),
      ],
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const { tabPosts, filteredPosts, groups, flattened } = computeView(model);
    const hiddenByFilters = tabPosts.length - filteredPosts.length;
    const visibleSelected = model.selectedIds;
    const facetViews = buildFacetViews(tabPosts, model.rules, postFacets);
    const visibleProps = new Set(model.display.properties);
    const visibleIdSet = new Set(flattened.visibleItemIds);
    const inspectedPost =
      model.activeId !== null && visibleIdSet.has(model.activeId)
        ? filteredPosts.find((p) => p.id === model.activeId)
        : undefined;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      CollectionHeader(h, {
        title: t("posts.title"),
        count: filteredPosts.length,
        favorite: model.favorite,
        onToggleFavorite: PostsPreviewMsg.ToggledFavorite(),
        onNotifications: PostsPreviewMsg.OpenedPalette(),
        primaryAction: {
          label: t("posts.new"),
          onPress: PostsPreviewMsg.OpenedPalette(),
        },
        tabs: [...viewTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => PostsPreviewMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: "posts-filter-menu",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => PostsPreviewMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => PostsPreviewMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) =>
              PostsPreviewMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "posts-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: layoutOptions,
            groupOptions: postGroups.map((g) => ({ id: g.id, label: g.label })),
            sortOptions: postSorts.map((s) => ({ id: s.id, label: s.label })),
            propertyOptions,
          },
          onEmit: {
            RequestedOpen: () => PostsPreviewMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => PostsPreviewMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => PostsPreviewMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => PostsPreviewMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => PostsPreviewMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => PostsPreviewMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => PostsPreviewMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => PostsPreviewMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: PostsPreviewMsg.ToggledInspector(),
        onOpenAgent: PostsPreviewMsg.OpenedPalette(),
      }),
      // Body below header: List / Board pane + collapsible Desktop Inset SplitInspector
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          ActiveFilterCard(h, {
            key: "posts-active-filters",
            props: {
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              ToggledOperator: ({ facet }) => PostsPreviewMsg.ToggledFilterOperator({ facet }),
              ToggledValue: ({ facet, value }) =>
                PostsPreviewMsg.ToggledFilterValue({ facet, value }),
              RemovedFacet: ({ facet }) => PostsPreviewMsg.RemovedFilterFacet({ facet }),
              ClearedAll: () => PostsPreviewMsg.ClearedFilters(),
            },
          }),
          flattened.rows.length === 0
            ? h.div.class("flex flex-1 flex-col overflow-y-auto").children(
                Empty(h, {
                  illustration: EmptyPostsIllustration(h),
                  title:
                    hiddenByFilters > 0 ? t("posts.filteredEmpty.title") : t("posts.empty.title"),
                  description:
                    hiddenByFilters > 0
                      ? t("posts.filteredEmpty.description")
                      : t("posts.empty.description"),
                }),
                FilteredFooter(h, {
                  hiddenCount: hiddenByFilters,
                  onClear: PostsPreviewMsg.ClearedFilters(),
                }),
              )
            : model.display.layout === "board"
              ? h.div
                  .attrs({ role: "region", "aria-label": t("posts.layout.board") })
                  .class("flex min-h-0 flex-1 gap-2 overflow-x-auto px-2 pb-20 tablet:pb-6")
                  .children(
                    ...groups.map((group) =>
                      h.section
                        .key(`board-col-${group.id}`)
                        .attr("aria-label", group.label || t("posts.title"))
                        .class(
                          "flex w-[280px] shrink-0 flex-col rounded-control border-[0.5px] " +
                            "border-hairline bg-surface-subtle p-2",
                        )
                        .children(
                          h.div
                            .class("mb-2 flex items-center gap-2 px-1 py-0.5")
                            .children(
                              group.color === undefined
                                ? undefined
                                : h.span
                                    .attr("aria-hidden", "true")
                                    .class("size-2 shrink-0 rounded-full")
                                    .style({ backgroundColor: group.color }),
                              h.h2
                                .class("m-0 truncate text-xs font-medium text-ink-primary")
                                .children(group.label || t("posts.title")),
                              h.span
                                .class("text-xs text-ink-tertiary tabular-nums")
                                .children(String(group.items.length)),
                            ),
                          h.div.class("flex flex-1 flex-col gap-1.5 overflow-y-auto").children(
                            ...group.items.map((post) => {
                              const channel = channelMeta[post.channel];
                              const active = model.activeId === post.id;
                              return h.button
                                .key(`board-card-${post.id}`)
                                .attrs({ type: "button" })
                                .class(
                                  cn(
                                    "flex w-full cursor-pointer flex-col gap-2 rounded-control " +
                                      "border-[0.5px] border-hairline bg-canvas p-2.5 text-left " +
                                      "transition-[background-color,border-color] duration-120 hover:bg-surface-active/60",
                                    active && "border-brand",
                                  ),
                                )
                                .on("click", PostsPreviewMsg.ActivatedRow({ id: post.id }))
                                .children(
                                  visibleProps.has("code")
                                    ? h.span
                                        .class("text-[11px] text-ink-tertiary tabular-nums")
                                        .children(post.code)
                                    : undefined,
                                  h.span
                                    .class("line-clamp-2 text-[13px] font-medium text-ink-primary")
                                    .children(post.title),
                                  h.div.class("flex items-center justify-between gap-2").children(
                                    visibleProps.has("channel")
                                      ? Badge(h).children(BadgeDot(h, channel.color), channel.label)
                                      : undefined,
                                    visibleProps.has("author")
                                      ? Avatar(h, {
                                          key: `board-author-${post.id}`,
                                          name: post.author,
                                        })
                                      : undefined,
                                  ),
                                );
                            }),
                          ),
                        ),
                    ),
                  )
              : CollectionList(h, {
                  key: "posts-virtual-list",
                  flattened,
                  activeId: model.activeId,
                  selectedIds: visibleSelected,
                  scrollSeq: model.scrollSeq,
                  listLabel: t("posts.title"),
                  getRowLabel: (post) => post.title,
                  onToggleGroup: (groupId) => PostsPreviewMsg.ToggledGroup({ groupId }),
                  onQuickAddInGroup: () => PostsPreviewMsg.OpenedPalette(),
                  onActivateRow: (id) => PostsPreviewMsg.ActivatedRow({ id }),
                  onToggleSelectRow: (id) => PostsPreviewMsg.ToggledSelectRow({ id }),
                  contextActions: rowContextActions,
                  onContextAction: (id, action) =>
                    PostsPreviewMsg.PickedContextAction({ id, action }),
                  footer: FilteredFooter(h, {
                    hiddenCount: hiddenByFilters,
                    onClear: PostsPreviewMsg.ClearedFilters(),
                  }),
                  renderRow: (rh, post) => {
                    const status = statusMeta[post.status];
                    const channel = channelMeta[post.channel];
                    return rh.div
                      .class("flex min-w-0 flex-1 items-center justify-between gap-3")
                      .children(
                        rh.div
                          .class("flex min-w-0 flex-1 items-center gap-2.5")
                          .children(
                            visibleProps.has("code")
                              ? rh.span
                                  .class(
                                    "hidden shrink-0 text-[13px] font-[450] tracking-[-0.02em] " +
                                      "text-ink-tertiary tabular-nums tablet:inline",
                                  )
                                  .children(post.code)
                              : undefined,
                            rh.span
                              .attr("aria-hidden", "true")
                              .class("size-2 shrink-0 rounded-full")
                              .style({ backgroundColor: status.color }),
                            rh.span
                              .class("min-w-0 truncate text-[13px] font-medium text-ink-primary")
                              .children(post.title),
                          ),
                        rh.div.class("flex shrink-0 items-center gap-2").children(
                          visibleProps.has("channel")
                            ? Badge(rh, { class: "hidden tablet:inline-flex" }).children(
                                BadgeDot(rh, channel.color),
                                channel.label,
                              )
                            : undefined,
                          visibleProps.has("tags")
                            ? rh.div.class("hidden items-center gap-1 desktop:flex").children(
                                ...post.tags.slice(0, 2).map((tag) => {
                                  const meta = tagOptions.find((opt) => opt.value === tag);
                                  return Badge(rh).children(
                                    meta === undefined ? undefined : BadgeDot(rh, meta.color),
                                    meta?.label ?? tag,
                                  );
                                }),
                              )
                            : undefined,
                          visibleProps.has("author")
                            ? Avatar(rh, { key: `author-${post.id}`, name: post.author })
                            : undefined,
                          visibleProps.has("date")
                            ? rh.span
                                .class(
                                  "hidden w-14 shrink-0 text-right text-xs text-ink-tertiary " +
                                    "tabular-nums tablet:inline",
                                )
                                .children(formatShortDate(Date.parse(post.scheduledAt)))
                            : undefined,
                        ),
                      );
                  },
                }),
          SelectionBar(h, {
            count: visibleSelected.length,
            actions: [
              {
                id: "delete",
                label: t("common.delete"),
                destructive: true,
                onPress: PostsPreviewMsg.DeletedSelected(),
              },
            ],
            onClear: PostsPreviewMsg.ClearedSelection(),
          }),
        ),
        SplitInspector(h, {
          key: "posts-split-inspector",
          props: {
            open: model.inspectorOpen,
            title: inspectedPost?.title ?? t("collection.inspector.title"),
            ...(inspectedPost === undefined ? {} : { subtitle: inspectedPost.code }),
            tabs: [
              { id: "details", label: t("common.inspector") },
              { id: "preview", label: t("posts.inspector.preview") },
            ],
            activeTab: model.inspectorTab,
          },
          onEmit: {
            RequestedClose: () => PostsPreviewMsg.ClosedInspector(),
            SelectedTab: ({ id }) => PostsPreviewMsg.SelectedInspectorTab({ id }),
          },
          slots: {
            body:
              inspectedPost === undefined
                ? h.p
                    .class("m-0 py-8 text-center text-xs text-ink-tertiary")
                    .children(t("collection.inspector.empty"))
                : model.inspectorTab === "preview"
                  ? h.div
                      .class(
                        "flex flex-col gap-3 rounded-control border-[0.5px] border-hairline bg-canvas p-3.5",
                      )
                      .children(
                        h.div.class("flex items-center justify-between gap-2").children(
                          h.div.class("flex items-center gap-2").children(
                            Avatar(h, {
                              key: `prev-author-${inspectedPost.id}`,
                              name: inspectedPost.author,
                              size: "md",
                            }),
                            h.div
                              .class("flex flex-col")
                              .children(
                                h.span
                                  .class("text-xs font-medium text-ink-primary")
                                  .children(inspectedPost.author),
                                h.span
                                  .class("text-[11px] text-ink-tertiary tabular-nums")
                                  .children(formatShortDate(Date.parse(inspectedPost.scheduledAt))),
                              ),
                          ),
                          Badge(h).children(
                            BadgeDot(h, channelMeta[inspectedPost.channel].color),
                            channelMeta[inspectedPost.channel].label,
                          ),
                        ),
                        h.p
                          .class("m-0 text-[13px] font-medium text-ink-primary")
                          .children(inspectedPost.title),
                        h.p
                          .class("m-0 text-[13px] leading-relaxed text-ink-secondary")
                          .children(inspectedPost.body),
                      )
                  : h.div.class("flex flex-col gap-3").children(
                      h.div
                        .class("flex flex-wrap items-center gap-1.5")
                        .children(
                          Badge(h).children(
                            BadgeDot(h, statusMeta[inspectedPost.status].color),
                            statusMeta[inspectedPost.status].label,
                          ),
                          Badge(h).children(
                            BadgeDot(h, channelMeta[inspectedPost.channel].color),
                            channelMeta[inspectedPost.channel].label,
                          ),
                        ),
                      h.p
                        .class("m-0 text-[13px] leading-relaxed text-ink-secondary")
                        .children(inspectedPost.body),
                      Separator(h),
                      h.dl.class("m-0 grid grid-cols-[92px_1fr] gap-y-2 text-xs").children(
                        h.dt.class("text-ink-tertiary").children(t("posts.inspector.author")),
                        h.dd.class("m-0 flex items-center gap-1.5 text-ink-primary").children(
                          Avatar(h, {
                            key: `insp-author-${inspectedPost.id}`,
                            name: inspectedPost.author,
                          }),
                          inspectedPost.author,
                        ),
                        h.dt.class("text-ink-tertiary").children(t("posts.inspector.scheduled")),
                        h.dd
                          .class("m-0 text-ink-primary tabular-nums")
                          .children(formatShortDate(Date.parse(inspectedPost.scheduledAt))),
                        h.dt.class("text-ink-tertiary").children(t("posts.inspector.labels")),
                        h.dd.class("m-0 flex flex-wrap gap-1").children(
                          ...inspectedPost.tags.map((tag) => {
                            const meta = tagOptions.find((opt) => opt.value === tag);
                            return Badge(h).children(
                              meta === undefined ? undefined : BadgeDot(h, meta.color),
                              meta?.label ?? tag,
                            );
                          }),
                        ),
                      ),
                    ),
          },
        }),
      ),
    );
  },
});
