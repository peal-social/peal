import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { BookOpen, Search, X } from "lucide";
import { ArticleId } from "peal-domain-blogs/Article/Article.id";
import type { ArticleRow, Listed } from "peal-domain-blogs/Article/ArticleIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  SelectionBar,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import { ActiveFilterCard, buildFacetViews, FilterMenuPopover } from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  parseFilters,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type CollectionDisplay,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import {
  collectionShortcuts,
  extendSelectionStep,
  selectAllVisibleIds,
  SelectionActionsBridge,
  selectRangeIds,
  toggleSelectedId,
} from "#collection/selection";
import { SplitInspector } from "#collection/SplitInspector";
import { PlatformLogo } from "#lib/brand-logos";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { platformMeta } from "#lib/platforms";
import { AppRoute, sectionHref } from "#routes";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { BlogsUI, SocialAccountsUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Badge } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
import { Empty } from "#ui/empty";
import { AlertBanner } from "#ui/feedback";
import { Input } from "#ui/input";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import { ArticleInspector } from "./blogs/ArticleInspector.ts";
import { NewArticleDialog, type BlogSiteOption } from "./blogs/NewArticleDialog.ts";
import {
  articleDateOf,
  blogStatusMeta,
  blogStatusOrder,
  decodeBlogDomainFailure,
  formatBlogDomainError,
  formatShortArticleDate,
  isSitePlatform,
  SITE_PLATFORMS,
} from "./blogs/shared.ts";

const viewTabs = [
  { id: "all", label: t("blogs.view.all") },
  { id: "draft", label: t("blogs.view.drafts") },
  { id: "scheduled", label: t("blogs.view.scheduled") },
  { id: "published", label: t("blogs.view.published") },
  { id: "failed", label: t("blogs.view.failed") },
] as const;

const displayLayouts: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly icon: CollectionIcon;
}> = [{ id: "list", label: t("posts.layout.list"), icon: "list" }];

const displayGroupOptions = [
  { id: "status", label: t("blogs.group.status") },
  { id: "platform", label: t("blogs.group.platform") },
  { id: "none", label: t("blogs.group.none") },
] as const;

const displaySortOptions = [
  { id: "date", label: t("blogs.sort.newest") },
  { id: "title", label: t("blogs.sort.title") },
] as const;

const displayPropertyOptions = [
  { id: "platform", label: t("blogs.prop.platform") },
  { id: "date", label: t("blogs.prop.date") },
  { id: "status", label: t("blogs.prop.status") },
] as const;

const defaultDisplay: CollectionDisplay = {
  layout: "list",
  groupBy: "status",
  orderBy: "date",
  orderDirection: "desc",
  showEmptyGroups: false,
  properties: ["platform", "date", "status"],
};

const rowContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("blogs.inspector.title") },
  { value: "unschedule", label: t("blogs.action.unschedule") },
  { value: "retry", label: t("blogs.action.retry") },
  {
    value: "delete",
    label: t("blogs.action.delete"),
    destructive: true,
    separatorBefore: true,
  },
];

const statusFacetSpec: FacetSpec<ArticleRow> & { readonly icon: CollectionIcon } = {
  id: "status",
  label: t("blogs.facet.status"),
  icon: "status",
  options: blogStatusOrder.map((key) => ({
    value: key,
    label: t(blogStatusMeta[key].labelKey),
    color: blogStatusMeta[key].color,
  })),
  extract: (row) => [row.status],
};

const platformFacetSpec: FacetSpec<ArticleRow> & { readonly icon: CollectionIcon } = {
  id: "platform",
  label: t("blogs.facet.platform"),
  icon: "channel",
  options: SITE_PLATFORMS.map((key) => ({
    value: key,
    label: platformMeta[key].label,
    color: platformMeta[key].color,
  })),
  extract: (row) => [row.platform],
};

const blogFacets: ReadonlyArray<FacetSpec<ArticleRow> & { readonly icon: CollectionIcon }> = [
  statusFacetSpec,
  platformFacetSpec,
];

const blogGroups: ReadonlyArray<GroupSpec<ArticleRow>> = [
  {
    id: "status",
    label: t("blogs.group.status"),
    buckets: blogStatusOrder.map((key) => ({
      id: key,
      label: t(blogStatusMeta[key].labelKey),
      color: blogStatusMeta[key].color,
    })),
    bucketOf: (row) => row.status,
  },
  {
    id: "platform",
    label: t("blogs.group.platform"),
    buckets: SITE_PLATFORMS.map((key) => ({
      id: key,
      label: platformMeta[key].label,
      color: platformMeta[key].color,
    })),
    bucketOf: (row) => row.platform,
  },
];

const blogSorts: ReadonlyArray<SortSpec<ArticleRow>> = [
  {
    id: "date",
    label: t("blogs.sort.newest"),
    compare: (a, b) =>
      DateTime.toEpochMillis(articleDateOf(a)) - DateTime.toEpochMillis(articleDateOf(b)),
  },
  {
    id: "title",
    label: t("blogs.sort.title"),
    compare: (a, b) => a.title.localeCompare(b.title),
  },
];

const normalizeBlogsTab = (raw: string | null | undefined): string =>
  raw !== undefined && raw !== null && viewTabs.some((tab) => tab.id === raw) ? raw : "all";

const syncBlogsUrl = (
  workspace: string,
  activeTab: string,
  searchQuery: string,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  const trimmedQ = searchQuery.trim();
  return Router.replace(
    AppRoute,
    AppRoute.WorkspaceBlogs({
      params: { workspace },
      search: {
        ...(activeTab === "all" ? {} : { view: activeTab }),
        ...(trimmedQ === "" ? {} : { q: trimmedQ }),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
};

const siteLabelOf = (entry: RosterEntry): string =>
  entry.label ?? entry.displayName ?? entry.handle ?? platformMeta[entry.platform].label;

const filterByTab = (items: ReadonlyArray<ArticleRow>, activeTab: string): Array<ArticleRow> => {
  if (activeTab === "all") {
    return [...items];
  }
  if (activeTab === "failed") {
    return items.filter((row) => row.status === "failed" || row.status === "unconfirmed");
  }
  return items.filter((row) => row.status === (activeTab as Listed));
};

const filterBySearch = (
  items: ReadonlyArray<ArticleRow>,
  query: string,
  siteLabels: ReadonlyMap<string, string>,
): Array<ArticleRow> => {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return [...items];
  }
  return items.filter((row) => {
    const title = row.title.toLowerCase();
    const site = (siteLabels.get(row.socialAccountId) ?? "").toLowerCase();
    const platform = platformMeta[row.platform].label.toLowerCase();
    return title.includes(needle) || site.includes(needle) || platform.includes(needle);
  });
};

const BlogsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialQuery: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const BlogsScreenModel = Schema.Struct({
  activeTab: Schema.String,
  searchQuery: Schema.String,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  selectedIds: Schema.Array(Schema.String),
  scrollSeq: Schema.Finite,
  inspectorOpen: Schema.Boolean,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  newArticleOpen: Schema.Boolean,
  newArticleSeq: Schema.Int,
  documentArticleId: Schema.NullOr(ArticleId),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const BlogsScreenMsg = UiSchema.TaggedEnum({
  SelectedTab: { id: Schema.String },
  ChangedSearch: { value: Schema.String },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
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
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  ExtendedSelection: { delta: Schema.Literals([1, -1]) },
  SelectedAll: {},
  ToggledSelectRow: { id: Schema.String },
  SelectedRowRange: { id: Schema.String },
  ToggledActiveSelect: {},
  ClearedSelection: {},
  OpenedDetails: {},
  ToggledInspector: {},
  ClosedInspector: {},
  OpenedNewArticle: {},
  ClosedNewArticle: {},
  OpenedDocument: { articleId: ArticleId },
  ClosedDocument: {},
  CreatedArticle: { articleId: ArticleId },
  DeletedArticleFromInspector: { articleId: ArticleId },
  TriggeredRowContextAction: { id: Schema.String, action: Schema.String },
  TriggeredBulkAction: { actionId: Schema.String },
  OpenedPalette: {},
  HandledEscape: {},
  MutationSettled: {
    ok: Schema.Boolean,
    message: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
  },
  DismissedError: {},
  DetectedDenial: { tag: DenialTagSchema },
  WorkspaceRevokedFromChild: { workspaceId: WorkspaceId },
});

const BlogsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const matchBlogMutation = <R, A, E>(cmd: Command.Unmatched<A, E, R, "Effect">, toastMsg: string) =>
  Command.match(cmd, {
    onSuccess: () => BlogsScreenMsg.MutationSettled({ ok: true, message: toastMsg, denial: null }),
    onFailure: (failure) => {
      const denial = extractDenialTagFromFailure(failure);
      return BlogsScreenMsg.MutationSettled({
        ok: false,
        message: formatBlogDomainError(denial, decodeBlogDomainFailure(failure)),
        denial,
      });
    },
  });

const computeVisibleIds = (
  allItems: ReadonlyArray<ArticleRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  model: typeof BlogsScreenModel.Type,
): ReadonlyArray<string> => {
  const labels = new Map<string, string>(
    Object.entries(roster).map(([id, entry]) => [id, siteLabelOf(entry)]),
  );
  const filtered = applyFilters(
    filterBySearch(filterByTab(allItems, model.activeTab), model.searchQuery, labels),
    model.rules,
    blogFacets,
  );
  const groups = groupAndSortItems(filtered, {
    display: model.display,
    groups: blogGroups,
    sorts: blogSorts,
  });
  return flattenGroupedRows(groups, model.collapsedGroups, (item) => item.articleId).visibleItemIds;
};

/**
 * Workspace Blogs screen (`/:workspace/blogs`):
 * - Unified `CollectionHeader` (All / Drafts / Scheduled / Published / Failed + `+ New article` + Display popover + Inspector toggle)
 * - Live search + `FilterMenuPopover` + `ActiveFilterCard`
 * - Virtualized `CollectionList` with status/platform grouping, `Cmd+A` selection + `SelectionBar` + `SelectionActionsBridge`
 * - Shared `SplitInspector` mounting `ArticleInspector` for live editing, scheduling, publishing, updating, and unpublishing
 */
export const BlogsScreen = Html.component({
  name: "BlogsScreen",
  restore: (model) => ({
    ...model,
    filterOpen: false,
    displayOpen: false,
    newArticleOpen: false,
    newArticleSeq: 0,
    documentArticleId: null,
    errorBanner: null,
    handledDenial: null,
  }),
  props: BlogsScreenProps,
  model: BlogsScreenModel,
  message: BlogsScreenMsg,
  events: BlogsScreenEvents,
  queries: {
    articles: {
      query: BlogsUI.List,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        return denial === null ? undefined : BlogsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : BlogsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    activeTab: normalizeBlogsTab(props.initialView),
    searchQuery: props.initialQuery ?? "",
    rules: [...parseFilters(props.initialFilter, blogFacets)],
    display: defaultDisplay,
    collapsedGroups: [],
    activeId: null,
    selectedIds: [],
    scrollSeq: 0,
    inspectorOpen: false,
    filterOpen: false,
    displayOpen: false,
    newArticleOpen: false,
    newArticleSeq: 0,
    documentArticleId: null,
    errorBanner: null,
    handledDenial: null,
  }),
  subscriptions: ({ model }) => {
    const hasModal = model.newArticleOpen || model.filterOpen || model.displayOpen;
    return [
      HtmlSubscription.keySequences(
        collectionShortcuts<typeof BlogsScreenMsg.Type>({
          listEnabled: !hasModal,
          onStep: (delta) => BlogsScreenMsg.SteppedRow({ delta }),
          onExtendSelection: (delta) => BlogsScreenMsg.ExtendedSelection({ delta }),
          onSelectAll: BlogsScreenMsg.SelectedAll(),
          onToggleSelect: BlogsScreenMsg.ToggledActiveSelect(),
          onOpenDetails: BlogsScreenMsg.OpenedDetails(),
          onFilter: BlogsScreenMsg.SetFilterOpen({ open: true }),
          onCreate: BlogsScreenMsg.OpenedNewArticle(),
          onToggleInspector: BlogsScreenMsg.ToggledInspector(),
          inspectorWhileModal: !model.newArticleOpen,
          onEscape: BlogsScreenMsg.HandledEscape(),
        }),
      ),
    ];
  },
  update: {
    SelectedTab: ($, { id }) => {
      const nextTab = normalizeBlogsTab(id);
      if ($.model.activeTab === nextTab) {
        return $.model;
      }
      return $.evolve({ activeTab: nextTab, selectedIds: [] }).run(
        syncBlogsUrl($.props.workspace, nextTab, $.model.searchQuery, $.model.rules),
      );
    },

    ChangedSearch: ($, { value }) =>
      $.evolve({ searchQuery: value }).run(
        syncBlogsUrl($.props.workspace, $.model.activeTab, value, $.model.rules),
      ),

    SetFilterOpen: ($, { open }) => $.evolve({ filterOpen: open, displayOpen: false }),

    SetDisplayOpen: ($, { open }) => $.evolve({ displayOpen: open, filterOpen: false }),

    ToggledFilterValue: ($, { facet, value }) => {
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      return $.evolve({ rules }).run(
        syncBlogsUrl($.props.workspace, $.model.activeTab, $.model.searchQuery, rules),
      );
    },

    ToggledFilterOperator: ($, { facet }) => {
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      return $.evolve({ rules }).run(
        syncBlogsUrl($.props.workspace, $.model.activeTab, $.model.searchQuery, rules),
      );
    },

    RemovedFilterFacet: ($, { facet }) => {
      const rules = [...removeFilterFacet($.model.rules, facet)];
      return $.evolve({ rules }).run(
        syncBlogsUrl($.props.workspace, $.model.activeTab, $.model.searchQuery, rules),
      );
    },

    ClearedFilters: ($) =>
      $.evolve({ rules: [], searchQuery: "" }).run(
        syncBlogsUrl($.props.workspace, $.model.activeTab, "", []),
      ),

    ChangedLayout: ($, { layout }) => $.evolve({ display: { ...$.model.display, layout } }),

    ChangedGroupBy: ($, { groupBy }) => $.evolve({ display: { ...$.model.display, groupBy } }),

    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: { ...$.model.display, orderBy } }),

    ToggledOrderDirection: ($) =>
      $.evolve({
        display: {
          ...$.model.display,
          orderDirection: $.model.display.orderDirection === "asc" ? "desc" : "asc",
        },
      }),

    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: { ...$.model.display, showEmptyGroups: show } }),

    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: {
          ...$.model.display,
          properties: [...toggleArrayValue($.model.display.properties, property)],
        },
      }),

    ToggledGroup: ($, { groupId }) =>
      $.evolve({ collapsedGroups: [...toggleArrayValue($.model.collapsedGroups, groupId)] }),

    ActivatedRow: ($, { id }) => {
      const decoded = Schema.decodeOption(ArticleId)(id);
      return $.evolve({
        activeId: id,
        documentArticleId: Option.isSome(decoded) ? decoded.value : $.model.documentArticleId,
        inspectorOpen: false,
        filterOpen: false,
        displayOpen: false,
      });
    },

    SteppedRow: ($, { delta }) => {
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const rosterSnap = Option.getOrUndefined(AsyncResult.value($.queries.roster));
      const roster =
        rosterSnap === undefined
          ? {}
          : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
      const visibleIds = computeVisibleIds(allItems, roster, $.model);
      const nextId = stepActiveItemId(visibleIds, $.model.activeId, delta);
      if (nextId === null) {
        return $.model;
      }
      return $.evolve({ activeId: nextId, scrollSeq: $.model.scrollSeq + 1 });
    },

    ExtendedSelection: ($, { delta }) => {
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const rosterSnap = Option.getOrUndefined(AsyncResult.value($.queries.roster));
      const roster =
        rosterSnap === undefined
          ? {}
          : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
      const visibleIds = computeVisibleIds(allItems, roster, $.model);
      const result = extendSelectionStep(visibleIds, $.model.selectedIds, $.model.activeId, delta);
      return $.evolve({
        activeId: result.activeId,
        selectedIds: result.selectedIds,
        scrollSeq: $.model.scrollSeq + 1,
      });
    },

    SelectedAll: ($) => {
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const rosterSnap = Option.getOrUndefined(AsyncResult.value($.queries.roster));
      const roster =
        rosterSnap === undefined
          ? {}
          : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
      return $.evolve({
        selectedIds: selectAllVisibleIds(computeVisibleIds(allItems, roster, $.model)),
      });
    },

    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        activeId: id,
        selectedIds: toggleSelectedId($.model.selectedIds, id),
      }),

    SelectedRowRange: ($, { id }) => {
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const rosterSnap = Option.getOrUndefined(AsyncResult.value($.queries.roster));
      const roster =
        rosterSnap === undefined
          ? {}
          : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
      const visibleIds = computeVisibleIds(allItems, roster, $.model);
      return $.evolve({
        activeId: id,
        selectedIds: selectRangeIds(visibleIds, $.model.selectedIds, $.model.activeId, id),
      });
    },

    ToggledActiveSelect: ($) =>
      $.model.activeId === null
        ? $.model
        : $.evolve({ selectedIds: toggleSelectedId($.model.selectedIds, $.model.activeId) }),

    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),

    OpenedDetails: ($) => ($.model.activeId === null ? $.model : $.evolve({ inspectorOpen: true })),

    ToggledInspector: ($) => {
      if ($.model.inspectorOpen) {
        return $.evolve({ inspectorOpen: false });
      }
      if ($.model.activeId !== null) {
        return $.evolve({ inspectorOpen: true });
      }
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const rosterSnap = Option.getOrUndefined(AsyncResult.value($.queries.roster));
      const roster =
        rosterSnap === undefined
          ? {}
          : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
      const visibleIds = computeVisibleIds(allItems, roster, $.model);
      return $.evolve({ inspectorOpen: true, activeId: visibleIds[0] ?? null });
    },

    ClosedInspector: ($) => $.evolve({ inspectorOpen: false }),

    OpenedNewArticle: ($) =>
      $.evolve({
        newArticleOpen: true,
        newArticleSeq: (seq) => seq + 1,
        filterOpen: false,
        displayOpen: false,
      }),

    ClosedNewArticle: ($) => $.evolve({ newArticleOpen: false }),

    OpenedDocument: ($, { articleId }) =>
      $.evolve({
        documentArticleId: articleId,
        activeId: articleId,
        filterOpen: false,
        displayOpen: false,
      }),

    ClosedDocument: ($) => $.evolve({ documentArticleId: null }),

    CreatedArticle: ($, { articleId }) =>
      $.evolve({
        newArticleOpen: false,
        activeId: articleId,
        documentArticleId: articleId,
        inspectorOpen: false,
      }),

    DeletedArticleFromInspector: ($, { articleId }) =>
      $.evolve({
        documentArticleId:
          $.model.documentArticleId === articleId ? null : $.model.documentArticleId,
        inspectorOpen: $.model.activeId === articleId ? false : $.model.inspectorOpen,
        activeId: $.model.activeId === articleId ? null : $.model.activeId,
        selectedIds: $.model.selectedIds.filter((id) => id !== articleId),
      }),

    TriggeredRowContextAction: ($, { id, action }) => {
      if (action === "inspect") {
        return $.evolve({ activeId: id, inspectorOpen: true });
      }
      const articleId = ArticleId.make(id);
      if (action === "unschedule") {
        return $.run(
          matchBlogMutation(
            BlogsUI.UnscheduleArticle.make({ input: { articleId } }),
            t("blogs.toast.unscheduled"),
          ),
        );
      }
      if (action === "retry") {
        return $.run(
          matchBlogMutation(
            BlogsUI.RetryArticle.make({ input: { articleId } }),
            t("blogs.toast.retried"),
          ),
        );
      }
      if (action === "delete") {
        return $.evolve({
          activeId: $.model.activeId === id ? null : $.model.activeId,
          inspectorOpen: $.model.activeId === id ? false : $.model.inspectorOpen,
          selectedIds: $.model.selectedIds.filter((item) => item !== id),
        }).run(
          matchBlogMutation(
            BlogsUI.DeleteArticle.make({ input: { articleId } }),
            t("blogs.toast.deleted"),
          ),
        );
      }
      return $.model;
    },

    TriggeredBulkAction: ($, { actionId }) => {
      if (actionId === "clear") {
        return $.evolve({ selectedIds: [] });
      }
      const allItems = Option.getOrUndefined(AsyncResult.value($.queries.articles))?.items ?? [];
      const selectedSet = new Set($.model.selectedIds);
      const targets = allItems.filter((row) => selectedSet.has(row.articleId));
      if (targets.length === 0) {
        return $.model;
      }

      if (actionId === "unschedule") {
        const eligible = targets.filter((row) => row.status === "scheduled");
        if (eligible.length === 0) {
          return $.model;
        }
        return $.evolve({ selectedIds: [] }).run(
          ...eligible.map((row) =>
            matchBlogMutation(
              BlogsUI.UnscheduleArticle.make({ input: { articleId: row.articleId } }),
              t("blogs.toast.unscheduled"),
            ),
          ),
        );
      }

      if (actionId === "retry") {
        const eligible = targets.filter(
          (row) => row.status === "failed" || row.status === "unconfirmed",
        );
        if (eligible.length === 0) {
          return $.model;
        }
        return $.evolve({ selectedIds: [] }).run(
          ...eligible.map((row) =>
            matchBlogMutation(
              BlogsUI.RetryArticle.make({ input: { articleId: row.articleId } }),
              t("blogs.toast.retried"),
            ),
          ),
        );
      }

      if (actionId === "delete") {
        const eligible = targets.filter((row) => row.status !== "publishing");
        if (eligible.length === 0) {
          return $.model;
        }
        const deletedSet = new Set(eligible.map((row) => row.articleId));
        return $.evolve({
          selectedIds: [],
          activeId:
            $.model.activeId !== null && deletedSet.has(ArticleId.make($.model.activeId))
              ? null
              : $.model.activeId,
          inspectorOpen:
            $.model.activeId !== null && deletedSet.has(ArticleId.make($.model.activeId))
              ? false
              : $.model.inspectorOpen,
        }).run(
          ...eligible.map((row) =>
            matchBlogMutation(
              BlogsUI.DeleteArticle.make({ input: { articleId: row.articleId } }),
              t("blogs.toast.deleted"),
            ),
          ),
        );
      }

      return $.model;
    },

    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),

    HandledEscape: ($) => {
      if ($.model.documentArticleId !== null) {
        return $.evolve({ documentArticleId: null });
      }
      if ($.model.selectedIds.length > 0) {
        return $.evolve({ selectedIds: [] });
      }
      if ($.model.inspectorOpen) {
        return $.evolve({ inspectorOpen: false });
      }
      return $.model;
    },

    MutationSettled: ($, { ok, message, denial }) => {
      if (denial === "Unauthorized") {
        return $.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (denial === "WorkspaceNotFound") {
        return $.emit(BlogsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      if (ok && message !== null) {
        return $.send(ToastProvider, toastSuccess(`blogs-op-${message}`, message));
      }
      if (!ok && message !== null) {
        return $.evolve({ errorBanner: message }).send(
          ToastProvider,
          toastError(`blogs-err-${message}`, message),
        );
      }
      return $.model;
    },

    DismissedError: ($) => $.evolve({ errorBanner: null }),

    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const marked = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return marked.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return marked.emit(
          BlogsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return marked.evolve({ errorBanner: t("common.secondStepRequired") });
    },

    WorkspaceRevokedFromChild: ($, { workspaceId }) =>
      $.emit(BlogsScreenEvents.WorkspaceRevoked({ workspaceId })),
  },
  view: (h, model) => {
    const articlesLoading = AsyncResult.isInitial(h.queries.articles);
    const allArticles: ReadonlyArray<ArticleRow> =
      Option.getOrUndefined(AsyncResult.value(h.queries.articles))?.items ?? [];

    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const rosterAccounts: Readonly<Record<string, RosterEntry>> =
      rosterSnap === undefined
        ? {}
        : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;

    const siteOptions: Array<BlogSiteOption> = [];
    const siteLabels = new Map<string, string>();
    for (const [accountId, entry] of Object.entries(rosterAccounts)) {
      const label = siteLabelOf(entry);
      siteLabels.set(accountId, label);
      if (isSitePlatform(entry.platform) && entry.status === "active") {
        siteOptions.push({
          accountId: SocialAccountId.make(accountId),
          platform: entry.platform,
          label,
        });
      }
    }

    const tabFiltered = filterByTab(allArticles, model.activeTab);
    const searchFiltered = filterBySearch(tabFiltered, model.searchQuery, siteLabels);
    const facetViews = buildFacetViews(searchFiltered, model.rules, blogFacets);
    const filtered = applyFilters(searchFiltered, model.rules, blogFacets);
    const groups = groupAndSortItems(filtered, {
      display: model.display,
      groups: blogGroups,
      sorts: blogSorts,
    });
    const flattened = flattenGroupedRows(groups, model.collapsedGroups, (item) => item.articleId);

    const visibleSet = new Set(flattened.visibleItemIds);
    const visibleSelected = model.selectedIds.filter((id) => visibleSet.has(id));
    const inspectedRow =
      model.activeId === null
        ? undefined
        : allArticles.find((row) => row.articleId === model.activeId);

    const showPlatform = model.display.properties.includes("platform");
    const showDate = model.display.properties.includes("date");
    const showStatus = model.display.properties.includes("status");

    const renderListBody = () => {
      if (articlesLoading && allArticles.length === 0) {
        return h.div
          .class("flex flex-col gap-1.5 p-3")
          .children(
            h.div.class("h-10 w-full animate-pulse rounded-control bg-surface-subtle"),
            h.div.class("h-10 w-full animate-pulse rounded-control bg-surface-subtle/80"),
            h.div.class("h-10 w-full animate-pulse rounded-control bg-surface-subtle/60"),
          );
      }

      if (allArticles.length === 0) {
        const hasSites = siteOptions.length > 0;
        return h.div.class("flex min-h-0 flex-1 items-center justify-center p-6").children(
          Empty(h, {
            illustration: h.div
              .class(
                "flex size-10 items-center justify-center rounded-full border-[0.5px] border-hairline bg-surface-subtle",
              )
              .children(icon(h, BookOpen, { class: "size-5 text-ink-tertiary" })),
            title: hasSites ? t("blogs.empty.title") : t("blogs.empty.noSitesTitle"),
            description: hasSites
              ? t("blogs.empty.description")
              : t("blogs.empty.noSitesDescription"),
            action: hasSites
              ? Button(h, {
                  variant: "pill",
                  size: "pill",
                  onPress: BlogsScreenMsg.OpenedNewArticle(),
                }).children(t("blogs.newArticle"))
              : h.a
                  .attrs({ href: sectionHref(h.props.workspace, "channels") })
                  .class(buttonVariants({ variant: "pill", size: "pill" }))
                  .children(t("blogs.empty.connectSite")),
          }),
        );
      }

      if (flattened.rows.length === 0) {
        return h.div.class("flex min-h-0 flex-1 items-center justify-center p-6").children(
          Empty(h, {
            illustration: h.div
              .class(
                "flex size-10 items-center justify-center rounded-full border-[0.5px] border-hairline bg-surface-subtle",
              )
              .children(icon(h, Search, { class: "size-5 text-ink-tertiary" })),
            title: t("blogs.empty.filteredTitle"),
            description: t("blogs.empty.filteredDescription"),
            action: Button(h, {
              variant: "pill",
              size: "pill",
              onPress: BlogsScreenMsg.ClearedFilters(),
            }).children(t("collection.filterClearFilters")),
          }),
        );
      }

      return CollectionList(h, {
        key: "blogs-collection-list",
        flattened,
        activeId: model.activeId,
        selectedIds: visibleSelected,
        scrollSeq: model.scrollSeq,
        listLabel: t("blogs.title"),
        getRowLabel: (item) => item.title.trim() || t("blogs.untitled"),
        onToggleGroup: (groupId) => BlogsScreenMsg.ToggledGroup({ groupId }),
        onActivateRow: (id) => BlogsScreenMsg.ActivatedRow({ id }),
        onToggleSelectRow: (id) => BlogsScreenMsg.ToggledSelectRow({ id }),
        onSelectRowRange: (id) => BlogsScreenMsg.SelectedRowRange({ id }),
        contextActions: rowContextActions,
        onContextAction: (id, action) => BlogsScreenMsg.TriggeredRowContextAction({ id, action }),
        renderRow: (rh, row) => {
          const statusInfo = blogStatusMeta[row.status];
          const siteName = siteLabels.get(row.socialAccountId) ?? platformMeta[row.platform].label;
          return rh.div.class("flex min-w-0 flex-1 items-center justify-between gap-3").children(
            rh.div
              .class("flex min-w-0 flex-1 items-center gap-2.5")
              .children(
                rh.span
                  .attr("aria-hidden", "true")
                  .class("size-2 shrink-0 rounded-full")
                  .style({ backgroundColor: statusInfo.color }),
                rh.span
                  .class("truncate text-[13px] font-medium text-ink-primary")
                  .children(row.title.trim() || t("blogs.untitled")),
                row.unpublished &&
                  Badge(rh, { variant: "neutral" })
                    .key(`row-unpub-${row.articleId}`)
                    .children(t("blogs.status.unpublished")),
              ),
            rh.div.class("flex shrink-0 items-center gap-2").children(
              showStatus &&
                model.display.groupBy !== "status" &&
                Badge(rh, { variant: statusInfo.badgeVariant })
                  .key(`row-status-${row.articleId}`)
                  .children(t(statusInfo.labelKey)),
              showPlatform &&
                rh.span
                  .key(`row-platform-${row.articleId}`)
                  .class("hidden tablet:inline-flex")
                  .children(
                    Badge(rh).children(
                      PlatformLogo(rh, row.platform, { class: "size-3 shrink-0" }),
                      rh.span.class("max-w-[160px] truncate").children(siteName),
                    ),
                  ),
              showDate &&
                rh.span
                  .key(`row-date-${row.articleId}`)
                  .class("w-[52px] text-right text-[11.5px] text-ink-tertiary tabular-nums")
                  .children(formatShortArticleDate(articleDateOf(row))),
            ),
          );
        },
      });
    };

    const searchInput = h.div
      .class("relative flex w-[180px] items-center tablet:w-[220px]")
      .children(
        icon(h, Search, {
          class: "pointer-events-none absolute left-2 size-3 text-ink-tertiary",
        }),
        Input(h, {
          props: { value: model.searchQuery },
          onUpdate: ({ value }) => BlogsScreenMsg.ChangedSearch({ value }),
          class: "h-7 pl-6.5 pr-6 text-xs",
        }).attrs({
          id: "blogs-search",
          name: "blogs-search",
          type: "search",
          placeholder: t("blogs.searchPlaceholder"),
          "aria-label": t("blogs.searchPlaceholder"),
        }),
        model.searchQuery !== "" &&
          Button(h, {
            variant: "ghost",
            size: "icon-xs",
            onPress: BlogsScreenMsg.ChangedSearch({ value: "" }),
            class: "absolute right-0.5 size-6",
          })
            .key("clear-blogs-search")
            .attr("aria-label", t("common.clear"))
            .children(icon(h, X, { class: "size-3" })),
      );

    if (model.documentArticleId !== null) {
      const docRow = allArticles.find((row) => row.articleId === model.documentArticleId);
      const docSiteLabel =
        docRow !== undefined
          ? (siteLabels.get(docRow.socialAccountId) ?? platformMeta[docRow.platform].label)
          : t("blogs.title");
      return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
        ArticleInspector(h, {
          key: `article-document-${model.documentArticleId}`,
          props: {
            workspaceId: h.props.workspaceId,
            articleId: model.documentArticleId,
            siteLabel: docSiteLabel,
            layout: "document",
          },
          onEmit: {
            Deleted: ({ articleId }) => BlogsScreenMsg.DeletedArticleFromInspector({ articleId }),
            WorkspaceRevoked: ({ workspaceId }) =>
              BlogsScreenMsg.WorkspaceRevokedFromChild({ workspaceId }),
            RequestedExpandDocument: () => undefined,
            RequestedCloseDocument: () => BlogsScreenMsg.ClosedDocument(),
          },
        }),
      );
    }

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CollectionHeader(h, {
        title: t("blogs.title"),
        count: filtered.length,
        primaryAction: {
          label: t("blogs.newArticle"),
          onPress: BlogsScreenMsg.OpenedNewArticle(),
        },
        tabs: [...viewTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => BlogsScreenMsg.SelectedTab({ id }),
        filterControl: h.div.class("flex items-center gap-1.5").children(
          searchInput,
          FilterMenuPopover(h, {
            key: "blogs-filter-popover",
            props: {
              open: model.filterOpen,
              triggerMode: "header",
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              RequestedOpen: () => BlogsScreenMsg.SetFilterOpen({ open: true }),
              RequestedClose: () => BlogsScreenMsg.SetFilterOpen({ open: false }),
              ToggledValue: ({ facet, value }) =>
                BlogsScreenMsg.ToggledFilterValue({ facet, value }),
            },
          }),
        ),
        displayControl: DisplayPopover(h, {
          key: "blogs-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: [...displayLayouts],
            groupOptions: [...displayGroupOptions],
            sortOptions: [...displaySortOptions],
            propertyOptions: [...displayPropertyOptions],
          },
          onEmit: {
            RequestedOpen: () => BlogsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => BlogsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => BlogsScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => BlogsScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => BlogsScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => BlogsScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => BlogsScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => BlogsScreenMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: BlogsScreenMsg.ToggledInspector(),
      }),

      AlertBanner(h, {
        message: model.errorBanner,
        onDismiss: model.errorBanner !== null ? BlogsScreenMsg.DismissedError() : undefined,
        class: "mx-2 mt-1.5",
      }),

      h.div.class("relative flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          ActiveFilterCard(h, {
            key: "blogs-active-filters",
            props: {
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              ToggledOperator: ({ facet }) => BlogsScreenMsg.ToggledFilterOperator({ facet }),
              ToggledValue: ({ facet, value }) =>
                BlogsScreenMsg.ToggledFilterValue({ facet, value }),
              RemovedFacet: ({ facet }) => BlogsScreenMsg.RemovedFilterFacet({ facet }),
              ClearedAll: () => BlogsScreenMsg.ClearedFilters(),
            },
          }),
          renderListBody(),
          SelectionActionsBridge(h, {
            key: "blogs-selection-actions-bridge",
            props: {
              context:
                visibleSelected.length === 0
                  ? null
                  : {
                      section: "blogs",
                      count: visibleSelected.length,
                      groupLabel: `${visibleSelected.length} ${t("blogs.title").toLowerCase()}`,
                      actions: [
                        { id: "unschedule", label: t("blogs.bulk.unschedule") },
                        { id: "retry", label: t("blogs.bulk.retry") },
                        { id: "delete", label: t("blogs.bulk.delete"), destructive: true },
                        {
                          id: "clear",
                          label: t("collection.selection.clear"),
                          shortcut: ["Esc"],
                        },
                      ],
                    },
            },
            onEmit: {
              Triggered: ({ actionId }) => BlogsScreenMsg.TriggeredBulkAction({ actionId }),
            },
          }),
          SelectionBar(h, {
            count: visibleSelected.length,
            onOpenActions: BlogsScreenMsg.OpenedPalette(),
            onClear: BlogsScreenMsg.ClearedSelection(),
          }),
        ),
        SplitInspector(h, {
          key: "blogs-split-inspector",
          props: {
            open: model.inspectorOpen,
            title:
              inspectedRow === undefined
                ? t("blogs.inspector.title")
                : inspectedRow.title.trim() || t("blogs.untitled"),
            ...(inspectedRow === undefined
              ? {}
              : {
                  subtitle:
                    siteLabels.get(inspectedRow.socialAccountId) ??
                    platformMeta[inspectedRow.platform].label,
                }),
          },
          onEmit: {
            RequestedClose: () => BlogsScreenMsg.ClosedInspector(),
            SelectedTab: () => undefined,
          },
          slots: {
            body:
              inspectedRow !== undefined
                ? ArticleInspector(h, {
                    key: `article-inspector-${inspectedRow.articleId}`,
                    props: {
                      workspaceId: h.props.workspaceId,
                      articleId: inspectedRow.articleId,
                      siteLabel:
                        siteLabels.get(inspectedRow.socialAccountId) ??
                        platformMeta[inspectedRow.platform].label,
                      layout: "inspector",
                    },
                    onEmit: {
                      Deleted: ({ articleId }) =>
                        BlogsScreenMsg.DeletedArticleFromInspector({ articleId }),
                      WorkspaceRevoked: ({ workspaceId }) =>
                        BlogsScreenMsg.WorkspaceRevokedFromChild({ workspaceId }),
                      RequestedExpandDocument: ({ articleId }) =>
                        BlogsScreenMsg.OpenedDocument({ articleId }),
                      RequestedCloseDocument: () => undefined,
                    },
                  })
                : h.p
                    .class("m-0 p-4 text-xs text-ink-tertiary")
                    .children(t("collection.inspector.empty")),
          },
        }),
      ),

      NewArticleDialog(h, {
        key: "blogs-new-article-dialog",
        props: {
          open: model.newArticleOpen,
          openSeq: model.newArticleSeq,
          workspace: h.props.workspace,
          workspaceId: h.props.workspaceId,
          sites: siteOptions,
        },
        onEmit: {
          Closed: () => BlogsScreenMsg.ClosedNewArticle(),
          Created: ({ articleId }) => BlogsScreenMsg.CreatedArticle({ articleId }),
          WorkspaceRevoked: ({ workspaceId }) =>
            BlogsScreenMsg.WorkspaceRevokedFromChild({ workspaceId }),
        },
      }),
    );
  },
});
