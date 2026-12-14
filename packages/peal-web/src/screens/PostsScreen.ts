import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, type Component, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Maximize2 } from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { type PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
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
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  pruneSelection,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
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
import { ChannelMark } from "#lib/brand-logos";
import { formatIsoDate, parseIsoDate } from "#lib/calendar";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, shortEntityCode } from "#lib/platforms";
import { AppRoute } from "#routes";
import {
  buildPostsInsightsLensPivot,
  PostsInsightsLens,
  toPostsLensPivot,
  type PostsLensSegment,
  type PostsLensSlice,
} from "#screens/analytics/PostsInsightsLens";
import {
  activeChannelsOfRoster,
  buildPostFacets,
  channelOptionsOfPosts,
  ComposeAutoOpener,
  displayStatusOf,
  formatPostDomainError,
  parsePostUrlFilters,
  PendingPostActionSchema,
  PostInspectorPanel,
  QuickPostDialog,
  rosterSummaryMapOf,
  statusMeta,
  statusOrder,
  titleOfRow,
} from "#screens/post-components";
import { PostDocumentEditor } from "#screens/posts/PostDocumentEditor";
import {
  CalendarViewModeSchema,
  normalizeCalendarView,
  PostsCalendarPane,
  type CalendarViewMode,
} from "#screens/PostsCalendarPane";
import {
  ComposeUiMessage,
  ComposeUiProvider,
  ShellUiMessage,
  ShellUiProvider,
} from "#shell/providers";
import {
  PostPreviewMessage,
  PostPreviewProvider,
  PublishingUI,
  SocialAccountsUI,
} from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Badge } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";

const shortPostCode = shortEntityCode;

const viewTabs = [
  { id: "all", label: t("posts.tab.all") },
  { id: "approval", label: t("posts.status.approval") },
  { id: "scheduled", label: t("posts.status.scheduled") },
  { id: "drafts", label: t("posts.tab.drafts") },
] as const;

const layoutOptions = [
  { id: "list", label: t("posts.layout.list"), icon: "list" as const },
  { id: "board", label: t("posts.layout.board"), icon: "board" as const },
  { id: "calendar", label: t("posts.layout.calendar"), icon: "calendar" as const },
];

const normalizeLayout = (raw: string | null | undefined): "list" | "board" | "calendar" =>
  raw === "board" || raw === "calendar" ? raw : "list";

const normalizeDateParam = (raw: string | null | undefined): string | null => {
  const parsed = parseIsoDate(raw);
  return parsed === null ? null : formatIsoDate(parsed);
};

const propertyOptions = [
  { id: "code", label: t("posts.prop.code") },
  { id: "channel", label: t("posts.prop.channel") },
  { id: "date", label: t("posts.prop.date") },
];

const rowContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("posts.action.inspect") },
  { value: "unschedule", label: t("posts.action.unschedule") },
  { value: "cancel", label: t("posts.action.cancel") },
  { value: "delete", label: t("posts.action.delete"), destructive: true, separatorBefore: true },
];

const UrlSearchSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  layout: Schema.NullOr(Schema.String),
  calView: Schema.NullOr(Schema.String),
  date: Schema.NullOr(Schema.String),
  filter: Schema.NullOr(Schema.String),
});

const UrlSearchSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    layout: Schema.NullOr(Schema.String),
    calView: Schema.NullOr(Schema.String),
    date: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

/**
 * Keyed observer syncing external URL search-param navigations (e.g. clicking
 * the sidebar `"Posts"` link while on `/posts?view=drafts` or `?layout=calendar`)
 * into `PostsScreen` without remounting the screen or losing local queries.
 */
const UrlSearchSync = Html.component({
  name: "PostsUrlSearchSync",
  restore: false,
  props: UrlSearchSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: UrlSearchSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(
      UrlSearchSyncEvents.Changed({
        view: $.props.view,
        layout: $.props.layout,
        calView: $.props.calView,
        date: $.props.date,
        filter: $.props.filter,
      }),
    ),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const PostsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialLayout: Schema.optionalKey(Schema.String),
  initialCalView: Schema.optionalKey(Schema.String),
  initialDate: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const PostsScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: Schema.String,
  calView: CalendarViewModeSchema,
  calDate: Schema.NullOr(Schema.String),
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  insightsOpen: Schema.Boolean,
  insightsSlice: Schema.Literals(["status", "platform", "account"]),
  insightsSegment: Schema.Literals(["none", "platform", "status"]),
  inspectorOpen: Schema.Boolean,
  documentPostId: Schema.NullOr(PostId),
  composerOpen: Schema.Boolean,
  composerSeq: Schema.Finite,
  composerDefaultScheduleAt: Schema.NullOr(Schema.String),
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  activeCalendarTitle: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  selectedIds: Schema.Array(Schema.String),
  pendingInspectorActions: Schema.Array(PendingPostActionSchema),
  pendingActionSeq: Schema.Finite,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

type PostsScreenState = typeof PostsScreenModel.Type;

const PostsScreenMsg = UiSchema.TaggedEnum({
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    layout: Schema.NullOr(Schema.String),
    calView: Schema.NullOr(Schema.String),
    date: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInsights: {},
  ChangedInsightsSlice: { slice: Schema.Literals(["status", "platform", "account"]) },
  ChangedInsightsSegment: { segment: Schema.Literals(["none", "platform", "status"]) },
  ExpandedInsightsToAnalytics: {},
  ToggledInspector: {},
  ClosedInspector: {},
  OpenedDocument: { postId: PostId },
  ClosedDocument: {},
  DeletedPostFromDocument: { postId: PostId },
  OpenedComposer: { defaultScheduleAt: Schema.optionalKey(Schema.NullOr(Schema.String)) },
  ClosedComposer: {},
  CreatedPost: { postId: PostId },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedCalendarPeriod: { calView: CalendarViewModeSchema, date: Schema.NullOr(Schema.String) },
  ActivatedCalendarPost: { postId: PostId, title: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  ToggledSelectRow: { id: Schema.String },
  SelectedRowRange: { id: Schema.String },
  SelectedAllVisible: {},
  ExtendedRowSelection: { delta: Schema.Literals([1, -1]) },
  ClearedSelection: {},
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  ToggledActiveRowSelection: {},
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  DeletedSelected: {},
  LoadedMore: {},
  InspectorRequestedApprove: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  InspectorRequestedReject: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  InspectorRequestedUnschedule: { postId: PostId },
  InspectorRequestedCancel: { postId: PostId },
  InspectorRequestedDelete: { postId: PostId },
  MutationSettled: {
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
    pending: Schema.NullOr(PendingPostActionSchema),
  },
  DismissedError: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
  OpenedPalette: {},
});

const PostsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const filterByTab = (items: ReadonlyArray<PostRow>, tab: string): ReadonlyArray<PostRow> => {
  if (tab === "approval") {
    return items.filter((row) => row.status === "pendingApproval");
  }
  if (tab === "scheduled") {
    return items.filter((row) => row.status === "scheduled" || row.status === "publishing");
  }
  if (tab === "drafts") {
    return items.filter((row) => row.status === "draft");
  }
  return items;
};

const buildDynamicGroups = (
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<GroupSpec<PostRow>> => {
  const channelBuckets = [
    ...channelOptionsOfPosts(rows, roster),
    { id: "__unassigned__", label: t("posts.group.noChannel"), color: "#9699a3" },
  ];

  return [
    {
      id: "status",
      label: t("posts.facet.status"),
      buckets: statusOrder.map((key) => ({
        id: key,
        label: statusMeta[key].label,
        color: statusMeta[key].color,
      })),
      bucketOf: (row) => row.status,
    },
    {
      id: "channel",
      label: t("posts.facet.channel"),
      buckets: channelBuckets,
      bucketOf: (row) => row.socialAccountIds[0] ?? "__unassigned__",
    },
  ];
};

const postSorts: ReadonlyArray<SortSpec<PostRow>> = [
  {
    id: "scheduledAt",
    label: t("posts.sort.scheduledAt"),
    compare: (a, b) =>
      DateTime.toEpochMillis(a.scheduledAt ?? a.createdAt) -
      DateTime.toEpochMillis(b.scheduledAt ?? b.createdAt),
  },
  {
    id: "createdAt",
    label: t("posts.sort.createdAt"),
    compare: (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
  },
  {
    id: "title",
    label: t("posts.sort.title"),
    compare: (a, b) => titleOfRow(a).localeCompare(titleOfRow(b)),
  },
  {
    id: "code",
    label: t("posts.sort.code"),
    compare: (a, b) => a.postId.localeCompare(b.postId),
  },
];

const computePostsView = (
  model: PostsScreenState,
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
) => {
  const facets = buildPostFacets(rows, roster, model.rules);
  const groupsSpec = buildDynamicGroups(rows, roster);
  const tabPosts = filterByTab(rows, model.activeTab);
  const filteredPosts = applyFilters(tabPosts, model.rules, facets);
  const groups = groupAndSortItems(filteredPosts, {
    display: model.display,
    groups: groupsSpec,
    sorts: postSorts,
  });
  const flattened = flattenGroupedRows(
    groups,
    model.display.layout === "board" ? [] : model.collapsedGroups,
    (row) => row.postId,
  );
  return { facets, groupsSpec, tabPosts, filteredPosts, groups, flattened };
};

type PreviewSyncAction =
  | { readonly _tag: "None" }
  | { readonly _tag: "Clear" }
  | { readonly _tag: "Set"; readonly post: PostRow };

interface ReconciledVisibility {
  readonly state: PostsScreenState;
  readonly previewAction: PreviewSyncAction;
}

const withPreviewSync = <M, Msg, Ev, R, L>(
  step: Component.Step<M, Msg, Ev, R, L>,
  action: PreviewSyncAction,
) =>
  Match.valueTags(action, {
    Clear: () => step.send(PostPreviewProvider, PostPreviewMessage.Cleared()),
    Set: ({ post }) => step.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post })),
    None: () => step,
  });

const reconcileVisibility = (
  prevActiveId: string | null,
  next: PostsScreenState,
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReconciledVisibility => {
  if (next.display.layout === "calendar") {
    return {
      state: { ...next, selectedIds: [] },
      previewAction: { _tag: "None" },
    };
  }
  const { flattened } = computePostsView(next, rows, roster);
  const visibleIds = flattened.visibleItemIds;
  const selectedIds = [...pruneSelection(next.selectedIds, visibleIds)];
  let activeId: string | null = null;
  if (next.activeId !== null && visibleIds.includes(next.activeId)) {
    activeId = next.activeId;
  } else if (next.inspectorOpen) {
    activeId = visibleIds[0] ?? null;
  }
  const state: PostsScreenState = { ...next, selectedIds, activeId };

  if (activeId === null && prevActiveId !== null) {
    return { state, previewAction: { _tag: "Clear" } };
  }
  if (state.inspectorOpen && activeId !== null && activeId !== prevActiveId) {
    const row = rows.find((item) => item.postId === activeId);
    return {
      state,
      previewAction: row === undefined ? { _tag: "Clear" } : { _tag: "Set", post: row },
    };
  }
  return { state, previewAction: { _tag: "None" } };
};

const extractRowsAndRoster = (queries: {
  readonly list: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<PostRow> }, unknown>;
  readonly roster: AsyncResult.AsyncResult<
    { readonly state: Option.Option<{ readonly accounts: Readonly<Record<string, RosterEntry>> }> },
    unknown
  >;
}) => {
  const listVal = Option.getOrUndefined(AsyncResult.value(queries.list));
  const rows = listVal?.items ?? [];
  const rosterSnap = Option.getOrUndefined(AsyncResult.value(queries.roster));
  const roster: Readonly<Record<string, RosterEntry>> =
    rosterSnap === undefined
      ? {}
      : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
  return { rows, roster };
};

const syncSearchUrl = (
  workspace: string,
  activeTab: string,
  layout: string,
  calView: CalendarViewMode,
  calDate: string | null,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  return Router.replace(
    AppRoute,
    AppRoute.WorkspacePosts({
      params: { workspace },
      search: {
        ...(activeTab === "all" ? {} : { view: activeTab }),
        ...(layout === "list" ? {} : { layout }),
        ...(layout === "calendar" && calView !== "month" ? { calView } : {}),
        ...(layout === "calendar" && calDate !== null ? { date: calDate } : {}),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
};

const matchPostMutation = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  pending: typeof PendingPostActionSchema.Type | null = null,
) =>
  Command.match(cmd, {
    onSuccess: () =>
      PostsScreenMsg.MutationSettled({ ok: true, error: null, denial: null, pending }),
    onFailure: (failure) =>
      PostsScreenMsg.MutationSettled({
        ok: false,
        error: formatPostDomainError(failure),
        denial: extractDenialTagFromFailure(failure),
        pending,
      }),
  });

const normalizeTab = (raw: string | null | undefined): string =>
  raw !== undefined && raw !== null && viewTabs.some((tab) => tab.id === raw) ? raw : "all";

/**
 * Flagship live Posts workspace backed by `@alchemy.run/domain`
 * (`PublishingUI.List`, `PublishingUI.Details`, `SocialAccountsUI.Roster`),
 * IndexedDB offline persistence, optimistic updates, and the reusable
 * `#collection/*` engine.
 */
export const PostsScreen = Html.component({
  name: "PostsScreen",
  restore: (model) => ({
    ...model,
    filterOpen: false,
    displayOpen: false,
    insightsOpen: false,
    composerOpen: false,
    composerDefaultScheduleAt: null,
    activeCalendarTitle: null,
    pendingInspectorActions: [],
    errorBanner: null,
    handledDenial: null,
  }),
  props: PostsScreenProps,
  model: PostsScreenModel,
  message: PostsScreenMsg,
  events: PostsScreenEvents,
  reads: {
    compose: { provider: ComposeUiProvider, optional: true },
  },
  queries: {
    list: {
      query: PublishingUI.List,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return PostsScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return PostsScreenMsg.ListRecovered();
        }
        return undefined;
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
        return denial === null ? undefined : PostsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    favorite: false,
    activeTab: normalizeTab(props.initialView),
    calView: normalizeCalendarView(props.initialCalView),
    calDate: normalizeDateParam(props.initialDate),
    filterOpen: false,
    displayOpen: false,
    insightsOpen: false,
    insightsSlice: "status",
    insightsSegment: "platform",
    inspectorOpen: false,
    documentPostId: null,
    composerOpen: false,
    composerSeq: 0,
    composerDefaultScheduleAt: null,
    rules: [...parsePostUrlFilters(props.initialFilter)],
    display: {
      layout: normalizeLayout(props.initialLayout),
      groupBy: "status",
      orderBy: "createdAt",
      orderDirection: "desc",
      showEmptyGroups: false,
      properties: ["code", "channel", "date"],
    },
    collapsedGroups: [],
    activeId: null,
    activeCalendarTitle: null,
    scrollSeq: 0,
    selectedIds: [],
    pendingInspectorActions: [],
    pendingActionSeq: 0,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    ToggledFavorite: ($) => $.evolve({ favorite: (v) => !v }),

    SelectedTab: ($, { id }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, activeTab: id, selectedIds: [] },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            state.rules,
          ),
        ),
        previewAction,
      );
    },

    SyncedExternalSearch: ($, { view, layout, calView, date, filter }) => {
      const nextTab = normalizeTab(view);
      const nextLayout = normalizeLayout(layout);
      const nextCalView = normalizeCalendarView(calView);
      const nextDate = normalizeDateParam(date);
      const nextRules = [...parsePostUrlFilters(filter ?? undefined)];
      const normalizedNextFilter = serializeFilters(nextRules) ?? null;
      const currentFilter = serializeFilters($.model.rules) ?? null;
      if (
        nextTab === $.model.activeTab &&
        nextLayout === $.model.display.layout &&
        nextCalView === $.model.calView &&
        nextDate === $.model.calDate &&
        normalizedNextFilter === currentFilter
      ) {
        return $.model;
      }
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        {
          ...$.model,
          documentPostId: null,
          activeTab: nextTab,
          calView: nextCalView,
          calDate: nextDate,
          activeCalendarTitle: nextLayout === "calendar" ? $.model.activeCalendarTitle : null,
          display: { ...$.model.display, layout: nextLayout },
          rules: nextRules,
          selectedIds: [],
        },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },

    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),

    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),

    ToggledInsights: ($) => {
      const nextOpen = !$.model.insightsOpen;
      const next = $.evolve({
        insightsOpen: nextOpen,
        ...(nextOpen ? { inspectorOpen: false } : {}),
      });
      return nextOpen && $.model.inspectorOpen
        ? next.send(PostPreviewProvider, PostPreviewMessage.Cleared())
        : next;
    },

    ChangedInsightsSlice: ($, { slice }) => $.evolve({ insightsSlice: slice }),

    ChangedInsightsSegment: ($, { segment }) => $.evolve({ insightsSegment: segment }),

    ExpandedInsightsToAnalytics: ($) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceAnalytics({
            params: { workspace: $.props.workspace },
            search: {},
          }),
        ).pipe(Command.asNoop),
      ),

    ToggledInspector: ($) => {
      const nextOpen = !$.model.inspectorOpen;
      if (!nextOpen) {
        return $.evolve({ inspectorOpen: false, activeCalendarTitle: null }).send(
          PostPreviewProvider,
          PostPreviewMessage.Cleared(),
        );
      }
      if ($.model.display.layout === "calendar") {
        return $.evolve({ inspectorOpen: true, insightsOpen: false });
      }
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const targetId =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      const targetRow = rows.find((row) => row.postId === targetId) ?? null;
      const base = $.evolve({ inspectorOpen: true, insightsOpen: false, activeId: targetId });
      return targetRow !== null
        ? base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: targetRow }))
        : base;
    },

    ClosedInspector: ($) =>
      $.evolve({
        inspectorOpen: false,
        insightsOpen: false,
        activeCalendarTitle: null,
      }).send(PostPreviewProvider, PostPreviewMessage.Cleared()),

    OpenedDocument: ($, { postId }) =>
      $.evolve({
        documentPostId: postId,
        activeId: postId,
        inspectorOpen: false,
        insightsOpen: false,
        filterOpen: false,
        displayOpen: false,
      }),

    ClosedDocument: ($) => $.evolve({ documentPostId: null }),

    DeletedPostFromDocument: ($, { postId }) =>
      $.evolve({
        documentPostId: $.model.documentPostId === postId ? null : $.model.documentPostId,
        activeId: $.model.activeId === postId ? null : $.model.activeId,
        selectedIds: $.model.selectedIds.filter((id) => id !== postId),
      }),

    OpenedComposer: ($, { defaultScheduleAt }) => {
      const step = $.evolve({
        composerOpen: true,
        composerSeq: (seq) => seq + 1,
        composerDefaultScheduleAt: defaultScheduleAt ?? null,
        filterOpen: false,
        displayOpen: false,
      });
      return $.reads.compose === true
        ? step.send(ComposeUiProvider, ComposeUiMessage.Consumed())
        : step;
    },

    ClosedComposer: ($) => $.evolve({ composerOpen: false, composerDefaultScheduleAt: null }),

    CreatedPost: ($, { postId }) =>
      $.evolve({
        activeId: postId,
        documentPostId: postId,
        composerOpen: false,
        inspectorOpen: false,
        insightsOpen: false,
        activeCalendarTitle: null,
        errorBanner: null,
      }),

    ToggledFilterValue: ($, { facet, value }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            state.rules,
          ),
        ),
        previewAction,
      );
    },

    ToggledFilterOperator: ($, { facet }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            state.rules,
          ),
        ),
        previewAction,
      );
    },

    RemovedFilterFacet: ($, { facet }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...removeFilterFacet($.model.rules, facet)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            state.rules,
          ),
        ),
        previewAction,
      );
    },

    ClearedFilters: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules: [] },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            [],
          ),
        ),
        previewAction,
      );
    },

    ChangedLayout: ($, { layout }) => {
      const nextLayout = normalizeLayout(layout);
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        {
          ...$.model,
          activeCalendarTitle: nextLayout === "calendar" ? $.model.activeCalendarTitle : null,
          display: { ...$.model.display, layout: nextLayout },
        },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(
          syncSearchUrl(
            $.props.workspace,
            state.activeTab,
            state.display.layout,
            state.calView,
            state.calDate,
            state.rules,
          ),
        ),
        previewAction,
      );
    },

    ChangedCalendarPeriod: ($, { calView, date }) => {
      const normalizedDate = normalizeDateParam(date);
      return $.evolve({ calView, calDate: normalizedDate, errorBanner: null }).run(
        syncSearchUrl(
          $.props.workspace,
          $.model.activeTab,
          $.model.display.layout,
          calView,
          normalizedDate,
          $.model.rules,
        ),
      );
    },

    ActivatedCalendarPost: ($, { postId, title }) =>
      $.evolve({
        activeId: postId,
        activeCalendarTitle: title,
        documentPostId: postId,
        inspectorOpen: false,
        insightsOpen: false,
        filterOpen: false,
        displayOpen: false,
      }),

    ChangedGroupBy: ($, { groupBy }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, display: { ...$.model.display, groupBy }, collapsedGroups: [] },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },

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

    ToggledGroup: ($, { groupId }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        {
          ...$.model,
          collapsedGroups: [...toggleArrayValue($.model.collapsedGroups, groupId)],
        },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },

    ActivatedRow: ($, { id }) => {
      const { rows } = extractRowsAndRoster($.queries);
      const row = rows.find((item) => item.postId === id) ?? null;
      const decodedId = Schema.decodeOption(PostId)(id);
      const base = $.evolve({
        activeId: id,
        activeCalendarTitle: null,
        documentPostId: Option.isSome(decodedId) ? decodedId.value : $.model.documentPostId,
        inspectorOpen: false,
        insightsOpen: false,
      });
      return row === null
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },

    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        activeId: id,
        selectedIds: (selected) => toggleSelectedId(selected, id),
      }),

    SelectedRowRange: ($, { id }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      return $.evolve({
        activeId: id,
        selectedIds: (selected) =>
          selectRangeIds(flattened.visibleItemIds, selected, $.model.activeId, id),
      });
    },

    SelectedAllVisible: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      if (flattened.visibleItemIds.length === 0) {
        return $.model;
      }
      return $.evolve({
        selectedIds: selectAllVisibleIds(flattened.visibleItemIds),
      });
    },

    ExtendedRowSelection: ($, { delta }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const extended = extendSelectionStep(
        flattened.visibleItemIds,
        $.model.selectedIds,
        $.model.activeId,
        delta,
      );
      if (extended.activeId === null) {
        return $.model;
      }
      return $.evolve({
        activeId: extended.activeId,
        selectedIds: extended.selectedIds,
        scrollSeq: (seq) => seq + 1,
      });
    },

    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),

    SteppedRow: ($, { delta }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const next = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (next === null || next === $.model.activeId) {
        return $.model;
      }
      const nextRow = rows.find((item) => item.postId === next) ?? null;
      const stepped = $.evolve({ activeId: next, scrollSeq: (seq) => seq + 1 });
      return $.model.inspectorOpen && nextRow !== null
        ? stepped.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: nextRow }))
        : stepped;
    },

    ToggledActiveRowSelection: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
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
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.evolve({ inspectorOpen: true, insightsOpen: false });
      }
      const row = rows.find((item) => item.postId === target) ?? null;
      const base = $.evolve({ activeId: target, inspectorOpen: true, insightsOpen: false });
      return row === null
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },

    PickedContextAction: ($, { id, action }) => {
      const postId = PostId.make(id);
      if (action === "inspect") {
        const { rows } = extractRowsAndRoster($.queries);
        const row = rows.find((item) => item.postId === id) ?? null;
        const base = $.evolve({ activeId: id, inspectorOpen: true, insightsOpen: false });
        return row === null
          ? base
          : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
      }
      if (action === "unschedule") {
        return $.evolve({ errorBanner: null }).run(
          matchPostMutation(PublishingUI.UnschedulePost.make({ input: { postId } })),
        );
      }
      if (action === "cancel") {
        return $.evolve({ errorBanner: null }).run(
          matchPostMutation(PublishingUI.CancelPost.make({ input: { postId } })),
        );
      }
      if (action === "delete") {
        const deletingInspected = $.model.inspectorOpen && $.model.activeId === id;
        const step = $.evolve({
          errorBanner: null,
          inspectorOpen: deletingInspected ? false : $.model.inspectorOpen,
          activeId: deletingInspected ? null : $.model.activeId,
          selectedIds: (selected) => selected.filter((item) => item !== id),
        }).run(matchPostMutation(PublishingUI.DeletePost.make({ input: { postId } })));
        return deletingInspected
          ? step.send(PostPreviewProvider, PostPreviewMessage.Cleared())
          : step;
      }
      return $.model;
    },

    DeletedSelected: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const targets = pruneSelection($.model.selectedIds, flattened.visibleItemIds);
      if (targets.length === 0) {
        return $.model;
      }
      const deletingInspected =
        $.model.inspectorOpen && $.model.activeId !== null && targets.includes($.model.activeId);
      const commands = targets.map((id) =>
        matchPostMutation(PublishingUI.DeletePost.make({ input: { postId: PostId.make(id) } })),
      );
      const step = $.evolve({
        selectedIds: [],
        errorBanner: null,
        inspectorOpen: deletingInspected ? false : $.model.inspectorOpen,
        activeId: deletingInspected ? null : $.model.activeId,
      }).run(...commands);
      return deletingInspected
        ? step.send(PostPreviewProvider, PostPreviewMessage.Cleared())
        : step;
    },

    LoadedMore: ($) => $.loadMore("list"),

    InspectorRequestedApprove: ($, { postId, requestId, subjectHash }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "approve" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchPostMutation(
          PublishingUI.ApprovePost.make({ input: { postId, requestId, subjectHash } }),
          pending,
        ),
      );
    },

    InspectorRequestedReject: ($, { postId, requestId, subjectHash }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "reject" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchPostMutation(
          PublishingUI.RejectPost.make({ input: { postId, requestId, subjectHash } }),
          pending,
        ),
      );
    },

    InspectorRequestedUnschedule: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "unschedule" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(matchPostMutation(PublishingUI.UnschedulePost.make({ input: { postId } }), pending));
    },

    InspectorRequestedCancel: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "cancel" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(matchPostMutation(PublishingUI.CancelPost.make({ input: { postId } }), pending));
    },

    InspectorRequestedDelete: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "delete" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
        inspectorOpen: false,
        activeId: $.model.activeId === postId ? null : $.model.activeId,
        activeCalendarTitle: $.model.activeId === postId ? null : $.model.activeCalendarTitle,
        selectedIds: (selected) => selected.filter((id) => id !== postId),
      })
        .send(PostPreviewProvider, PostPreviewMessage.Cleared())
        .run(matchPostMutation(PublishingUI.DeletePost.make({ input: { postId } }), pending));
    },

    MutationSettled: ($, { ok, error, denial, pending }) => {
      const nextPending =
        pending === null
          ? $.model.pendingInspectorActions
          : $.model.pendingInspectorActions.filter((entry) => entry.seq !== pending.seq);
      if (denial !== null) {
        if ($.model.handledDenial === denial) {
          return $.evolve({ pendingInspectorActions: nextPending, errorBanner: error });
        }
        const marked = $.evolve({
          pendingInspectorActions: nextPending,
          errorBanner: error,
          handledDenial: denial,
        });
        if (denial === "Unauthorized") {
          return marked.send(AuthProvider, AuthMessage.SignOutRequested());
        }
        if (denial === "WorkspaceNotFound") {
          return marked.emit(
            PostsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
          );
        }
        return marked;
      }
      return ok
        ? $.evolve({ pendingInspectorActions: nextPending, handledDenial: null })
        : $.evolve({ pendingInspectorActions: nextPending, errorBanner: error });
    },

    DismissedError: ($) => $.evolve({ errorBanner: null, handledDenial: null }),

    ListRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return next.emit(PostsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      return next.evolve({ errorBanner: t("posts.error.permission") });
    },

    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  subscriptions: ({ model }) => {
    if (model.composerOpen) {
      return [];
    }
    if (model.documentPostId !== null) {
      return [
        HtmlSubscription.shortcuts([{ key: "Escape", message: PostsScreenMsg.ClosedDocument() }], {
          preventDefault: true,
        }),
      ];
    }
    let escapeMessage: typeof PostsScreenMsg.Type | null = null;
    if (!model.filterOpen && !model.displayOpen) {
      if (model.display.layout === "calendar") {
        if (model.inspectorOpen) {
          escapeMessage = PostsScreenMsg.ClosedInspector();
        }
      } else if (model.selectedIds.length > 0) {
        escapeMessage = PostsScreenMsg.ClearedSelection();
      } else if (model.insightsOpen) {
        escapeMessage = PostsScreenMsg.ToggledInsights();
      }
    }
    return [
      HtmlSubscription.shortcuts(
        [
          ...collectionShortcuts<typeof PostsScreenMsg.Type>({
            listEnabled: model.display.layout !== "calendar",
            onStep: (delta) => PostsScreenMsg.SteppedRow({ delta }),
            onExtendSelection: (delta) => PostsScreenMsg.ExtendedRowSelection({ delta }),
            onSelectAll: PostsScreenMsg.SelectedAllVisible(),
            onToggleSelect: PostsScreenMsg.ToggledActiveRowSelection(),
            onOpenDetails: PostsScreenMsg.OpenedActiveRowInspector(),
            onFilter: PostsScreenMsg.SetFilterOpen({ open: true }),
            onCreate: PostsScreenMsg.OpenedComposer({}),
            onToggleInspector: PostsScreenMsg.ToggledInspector(),
            ...(escapeMessage === null ? {} : { onEscape: escapeMessage }),
          }),
          { key: "Mod+Shift+i", message: PostsScreenMsg.ToggledInsights() },
        ],
        { preventDefault: true },
      ),
    ];
  },
  view: (h, model) => {
    const listRes = h.queries.list;
    const listData = Option.getOrUndefined(AsyncResult.value(listRes));
    const { rows, roster } = extractRowsAndRoster(h.queries);

    const rosterSummaries = rosterSummaryMapOf(roster);
    const activeChannels = activeChannelsOfRoster(roster);

    const { facets, groupsSpec, tabPosts, filteredPosts, groups, flattened } = computePostsView(
      model,
      rows,
      roster,
    );
    const isCalendarLayout = model.display.layout === "calendar";
    const hiddenByFilters = tabPosts.length - filteredPosts.length;
    const visibleSelected = pruneSelection(model.selectedIds, flattened.visibleItemIds);
    const facetViews = buildFacetViews(tabPosts, model.rules, facets);
    const visibleProps = new Set(model.display.properties);
    const visibleIdSet = new Set(flattened.visibleItemIds);
    let activePostId: string | null;
    if (isCalendarLayout) {
      activePostId = model.activeId;
    } else if (model.activeId !== null && visibleIdSet.has(model.activeId)) {
      activePostId = model.activeId;
    } else {
      activePostId = flattened.visibleItemIds[0] ?? null;
    }
    let highlightedPostId: string | null = null;
    if (model.inspectorOpen) {
      highlightedPostId = activePostId;
    } else if (model.activeId !== null && visibleIdSet.has(model.activeId)) {
      highlightedPostId = model.activeId;
    }
    const inspectedRow =
      activePostId !== null
        ? (filteredPosts.find((row) => row.postId === activePostId) ??
          rows.find((row) => row.postId === activePostId))
        : undefined;
    const inspectedPostId =
      activePostId === null ? null : Schema.decodeOption(PostId)(activePostId);
    const resolvedInspectedPostId =
      inspectedPostId === null ? undefined : Option.getOrUndefined(inspectedPostId);

    const listFailedWithoutCache = AsyncResult.isFailure(listRes) && listData === undefined;
    const listLoadingInitial = listRes._tag === "Initial" && listRes.waiting;
    const loadMoreState = listData?.more;
    const loadMoreFailed = loadMoreState !== undefined && loadMoreState._tag === "Failed";
    const showAlertInInspector = model.inspectorOpen && resolvedInspectedPostId !== undefined;
    let listAlert: string | null = null;
    if (!isCalendarLayout) {
      if (listFailedWithoutCache) {
        listAlert = t("posts.error.load");
      } else if (loadMoreFailed) {
        listAlert = t("posts.error.loadMore");
      }
    }
    const alertText = showAlertInInspector ? listAlert : (model.errorBanner ?? listAlert);
    const alertDismissible = !showAlertInInspector && model.errorBanner !== null;
    const inspectorAlert = showAlertInInspector ? model.errorBanner : null;

    const renderListFooter = () =>
      h.div.class("flex flex-col").children(
        loadMoreState !== undefined &&
          loadMoreState._tag !== "End" &&
          h.div.class("flex justify-center py-3").children(
            Button(h, {
              variant: "pill",
              size: "pill",
              loading: loadMoreState._tag === "Loading",
              onPress: PostsScreenMsg.LoadedMore(),
            }).children(t("posts.loadMore")),
          ),
        FilteredFooter(h, {
          hiddenCount: hiddenByFilters,
          onClear: PostsScreenMsg.ClearedFilters(),
        }),
      );

    let inspectorTitle = t("collection.inspector.title");
    if (inspectedRow !== undefined) {
      inspectorTitle = titleOfRow(inspectedRow);
    } else if (resolvedInspectedPostId !== undefined && model.activeCalendarTitle !== null) {
      inspectorTitle = model.activeCalendarTitle;
    }

    const renderPostsBody = () => {
      if (isCalendarLayout) {
        return PostsCalendarPane(h, {
          key: `posts-calendar-pane-${h.props.workspaceId}`,
          props: {
            workspaceId: h.props.workspaceId,
            activeTab: model.activeTab,
            rules: [...model.rules],
            calView: model.calView,
            anchorDate: model.calDate,
            activePostId: activePostId,
            inspectorOpen: model.inspectorOpen,
            shortcutsEnabled: !model.composerOpen && !model.filterOpen && !model.displayOpen,
          },
          onEmit: {
            ChangedPeriod: ({ calView, date }) =>
              PostsScreenMsg.ChangedCalendarPeriod({ calView, date }),
            ActivatedPost: ({ postId, title }) =>
              PostsScreenMsg.ActivatedCalendarPost({ postId, title }),
            RequestedScheduleOn: ({ defaultScheduleAt }) =>
              PostsScreenMsg.OpenedComposer({ defaultScheduleAt }),
            RequestedClearFilters: () => PostsScreenMsg.ClearedFilters(),
            DetectedDenial: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
            ListRecovered: () => PostsScreenMsg.ListRecovered(),
          },
        });
      }
      if (listLoadingInitial) {
        return h.div
          .attrs({ role: "status", "aria-live": "polite" })
          .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
          .children(t("posts.loading"));
      }
      if (flattened.rows.length === 0) {
        return h.div
          .class(
            "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
          )
          .children(
            Empty(h, {
              illustration: EmptyPostsIllustration(h),
              title: hiddenByFilters > 0 ? t("posts.filteredEmpty.title") : t("posts.empty.title"),
              description:
                hiddenByFilters > 0
                  ? t("posts.filteredEmpty.description")
                  : t("posts.empty.description"),
              action:
                hiddenByFilters > 0
                  ? undefined
                  : Button(h, {
                      variant: "pill",
                      size: "pill",
                      onPress: PostsScreenMsg.OpenedComposer({}),
                    }).children(t("posts.new")),
            }),
            renderListFooter(),
          );
      }
      if (model.display.layout === "board") {
        return h.div
          .class(
            "flex min-h-0 flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
          )
          .children(
            h.div
              .attrs({ role: "region", "aria-label": t("posts.layout.board") })
              .class("flex min-h-0 flex-1 gap-2 overflow-x-auto px-2")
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
                          group.color !== undefined &&
                            h.span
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
                          const firstAccountId = post.socialAccountIds[0];
                          const channel =
                            firstAccountId === undefined
                              ? null
                              : channelSummaryOf(firstAccountId, roster);
                          const extraChannels = Math.max(0, post.socialAccountIds.length - 1);
                          const active = highlightedPostId === post.postId;
                          const dateMs = DateTime.toEpochMillis(post.scheduledAt ?? post.createdAt);
                          return h.button
                            .key(`board-card-${post.postId}`)
                            .attrs({
                              type: "button",
                              "aria-current": active ? "true" : undefined,
                            })
                            .class(
                              cn(
                                "rounded-control flex w-full cursor-pointer flex-col gap-2 " +
                                  "border-hairline bg-canvas border-[0.5px] p-2.5 text-left " +
                                  "hover:bg-surface-active/60 transition-[background-color,border-color] duration-120",
                                active && "border-brand",
                              ),
                            )
                            .on("click", PostsScreenMsg.ActivatedRow({ id: post.postId }))
                            .children(
                              visibleProps.has("code") &&
                                h.span
                                  .class("text-[11px] text-ink-tertiary tabular-nums")
                                  .children(shortPostCode(post.postId)),
                              h.span
                                .class(
                                  "line-clamp-2 break-words text-[13px] font-medium text-ink-primary",
                                )
                                .children(titleOfRow(post)),
                              h.div
                                .class("flex min-w-0 items-center justify-between gap-2")
                                .children(
                                  visibleProps.has("channel") &&
                                    channel !== null &&
                                    Badge(h, {
                                      class: "min-w-0 shrink max-w-full",
                                    }).children(
                                      ChannelMark(h, channel),
                                      h.span.class("min-w-0 truncate").children(channel.label),
                                      extraChannels > 0 &&
                                        h.span
                                          .class("shrink-0 text-ink-tertiary tabular-nums")
                                          .children(`+${extraChannels}`),
                                    ),
                                  visibleProps.has("date") &&
                                    h.span
                                      .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                                      .children(formatShortDate(dateMs)),
                                ),
                            );
                        }),
                      ),
                    ),
                ),
              ),
            renderListFooter(),
          );
      }
      return CollectionList(h, {
        key: "posts-virtual-list",
        flattened,
        activeId: highlightedPostId,
        selectedIds: visibleSelected,
        scrollSeq: model.scrollSeq,
        listLabel: t("posts.title"),
        getRowLabel: titleOfRow,
        onToggleGroup: (groupId) => PostsScreenMsg.ToggledGroup({ groupId }),
        onQuickAddInGroup: () => PostsScreenMsg.OpenedComposer({}),
        onActivateRow: (id) => PostsScreenMsg.ActivatedRow({ id }),
        onToggleSelectRow: (id) => PostsScreenMsg.ToggledSelectRow({ id }),
        onSelectRowRange: (id) => PostsScreenMsg.SelectedRowRange({ id }),
        contextActions: rowContextActions,
        onContextAction: (id, action) => PostsScreenMsg.PickedContextAction({ id, action }),
        footer: renderListFooter(),
        renderRow: (rowH, post) => {
          const status = displayStatusOf(post);
          const firstAccountId = post.socialAccountIds[0];
          const channel =
            firstAccountId === undefined ? null : channelSummaryOf(firstAccountId, roster);
          const extraChannels = Math.max(0, post.socialAccountIds.length - 1);
          const dateMs = DateTime.toEpochMillis(post.scheduledAt ?? post.createdAt);
          const isFailedOutcome =
            post.status === "finished" &&
            (post.result === "failed" || post.result === "unconfirmed");
          const showStatusPill = isFailedOutcome || model.display.groupBy !== "status";
          return rowH.div.class("flex min-w-0 flex-1 items-center justify-between gap-2").children(
            rowH.div.class("flex min-w-0 flex-1 items-center gap-2").children(
              rowH.span
                .attr("aria-hidden", "true")
                .class("inline-flex w-4 shrink-0 items-center justify-center")
                .children(
                  rowH.span.class("size-2 rounded-full").style({ backgroundColor: status.color }),
                ),
              !showStatusPill && rowH.span.class("sr-only").children(status.label),
              visibleProps.has("code") &&
                rowH.span
                  .class(
                    "hidden shrink-0 text-xs font-[450] tracking-[-0.01em] " +
                      "text-ink-tertiary tabular-nums tablet:inline",
                  )
                  .children(shortPostCode(post.postId)),
              rowH.span
                .class("min-w-0 flex-1 truncate text-[13px] font-medium text-ink-primary")
                .children(titleOfRow(post)),
            ),
            rowH.div.class("flex shrink-0 items-center gap-2").children(
              showStatusPill &&
                Badge(rowH, {
                  variant: isFailedOutcome ? "danger" : "neutral",
                }).children(status.label),
              visibleProps.has("channel") &&
                channel !== null &&
                rowH.span
                  .class("hidden tablet:inline-flex")
                  .children(
                    Badge(rowH).children(
                      ChannelMark(rowH, channel),
                      rowH.span.class("max-w-[160px] truncate").children(channel.label),
                      extraChannels > 0 &&
                        rowH.span
                          .class("shrink-0 text-ink-tertiary tabular-nums")
                          .children(`+${extraChannels}`),
                    ),
                  ),
              visibleProps.has("date") &&
                rowH.span
                  .class(
                    "min-w-[3rem] shrink-0 whitespace-nowrap text-right text-xs text-ink-tertiary tabular-nums",
                  )
                  .children(formatShortDate(dateMs)),
            ),
          );
        },
      });
    };

    const renderSplitInspector = () => {
      const showingInsights = model.insightsOpen;
      const lensPivot = showingInsights
        ? buildPostsInsightsLensPivot(
            filteredPosts,
            roster,
            model.insightsSlice,
            model.insightsSegment,
          )
        : null;

      let panelTitle = inspectorTitle;
      let panelSubtitle: string | undefined;
      if (lensPivot !== null) {
        panelTitle = lensPivot.heroFormatted;
        panelSubtitle = lensPivot.unitLabel;
      } else if (resolvedInspectedPostId !== undefined) {
        panelSubtitle = shortPostCode(resolvedInspectedPostId);
      }

      let panelBody;
      if (lensPivot !== null) {
        panelBody = PostsInsightsLens(h, {
          key: "posts-insights-lens",
          props: {
            pivot: toPostsLensPivot(lensPivot),
            slice: model.insightsSlice,
            segment: model.insightsSegment,
          },
          onEmit: {
            ChangedSlice: ({ slice }: { readonly slice: PostsLensSlice }) =>
              PostsScreenMsg.ChangedInsightsSlice({ slice }),
            ChangedSegment: ({ segment }: { readonly segment: PostsLensSegment }) =>
              PostsScreenMsg.ChangedInsightsSegment({ segment }),
            ExpandedToAnalytics: () => PostsScreenMsg.ExpandedInsightsToAnalytics(),
          },
        });
      } else if (!model.inspectorOpen || resolvedInspectedPostId === undefined) {
        panelBody = h.p
          .class("m-0 py-8 text-center text-xs text-ink-tertiary")
          .children(t("collection.inspector.empty"));
      } else {
        panelBody = h.div.class("flex flex-col gap-3").children(
          AlertBanner(h, {
            message: inspectorAlert,
            onDismiss: PostsScreenMsg.DismissedError(),
            class: "mx-0 mt-0",
          }),
          PostInspectorPanel(h, {
            key: `post-inspector-${resolvedInspectedPostId}`,
            props: {
              postId: resolvedInspectedPostId,
              roster: rosterSummaries,
              pendingAction:
                model.pendingInspectorActions.find(
                  (entry) => entry.postId === resolvedInspectedPostId,
                )?.action ?? null,
            },
            onEmit: {
              RequestedOpenEditor: ({ postId }) => PostsScreenMsg.OpenedDocument({ postId }),
              RequestedApprove: ({ postId, requestId, subjectHash }) =>
                PostsScreenMsg.InspectorRequestedApprove({
                  postId,
                  requestId,
                  subjectHash,
                }),
              RequestedReject: ({ postId, requestId, subjectHash }) =>
                PostsScreenMsg.InspectorRequestedReject({
                  postId,
                  requestId,
                  subjectHash,
                }),
              RequestedUnschedule: ({ postId }) =>
                PostsScreenMsg.InspectorRequestedUnschedule({ postId }),
              RequestedCancel: ({ postId }) => PostsScreenMsg.InspectorRequestedCancel({ postId }),
              RequestedDelete: ({ postId }) => PostsScreenMsg.InspectorRequestedDelete({ postId }),
              DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
            },
          }),
        );
      }

      return SplitInspector(h, {
        key: "posts-split-inspector",
        props: {
          open: model.inspectorOpen || showingInsights,
          title: panelTitle,
          ...(showingInsights ? { ariaLabel: t("analytics.insights"), metricHeader: true } : {}),
          ...(panelSubtitle === undefined ? {} : { subtitle: panelSubtitle }),
          ...(showingInsights ? { flushBody: true } : {}),
        },
        onEmit: {
          RequestedClose: () => PostsScreenMsg.ClosedInspector(),
          SelectedTab: () => undefined,
        },
        slots: {
          headerActions:
            showingInsights &&
            Button(h, {
              variant: "pill-ghost",
              size: "icon-xs",
              onPress: PostsScreenMsg.ExpandedInsightsToAnalytics(),
            })
              .attr("aria-label", t("analytics.lens.expand"))
              .children(icon(h, Maximize2, { class: "size-3.5" })),
          body: panelBody,
        },
      });
    };

    const urlSearchKey = `${h.props.initialView ?? ""}|${h.props.initialLayout ?? ""}|${h.props.initialCalView ?? ""}|${h.props.initialDate ?? ""}|${h.props.initialFilter ?? ""}`;
    const visibleGroupOptions = isCalendarLayout
      ? []
      : groupsSpec.map((g) => ({ id: g.id, label: g.label }));
    const visibleSortOptions = isCalendarLayout
      ? []
      : postSorts.map((s) => ({ id: s.id, label: s.label }));
    const visiblePropertyOptions = isCalendarLayout ? [] : propertyOptions;

    if (model.documentPostId !== null) {
      return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
        h.reads.compose === true &&
          ComposeAutoOpener(h, {
            key: "posts-compose-auto-opener",
            onEmit: {
              Triggered: () => PostsScreenMsg.OpenedComposer({}),
            },
          }),
        UrlSearchSync(h, {
          key: `posts-url-sync-${urlSearchKey}`,
          props: {
            view: h.props.initialView ?? null,
            layout: h.props.initialLayout ?? null,
            calView: h.props.initialCalView ?? null,
            date: h.props.initialDate ?? null,
            filter: h.props.initialFilter ?? null,
          },
          onEmit: {
            Changed: ({ view, layout, calView, date, filter }) =>
              PostsScreenMsg.SyncedExternalSearch({ view, layout, calView, date, filter }),
          },
        }),
        PostDocumentEditor(h, {
          key: `post-document-${model.documentPostId}`,
          props: {
            workspaceId: h.props.workspaceId,
            postId: model.documentPostId,
            channels: [...activeChannels],
            roster: rosterSummaries,
          },
          onEmit: {
            RequestedBack: () => PostsScreenMsg.ClosedDocument(),
            Deleted: ({ postId }) => PostsScreenMsg.DeletedPostFromDocument({ postId }),
            DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
          },
        }),
        QuickPostDialog(h, {
          key: `posts-quick-composer-${model.composerSeq}`,
          props: {
            open: model.composerOpen,
            workspaceId: h.props.workspaceId,
            channels: [...activeChannels],
            openSeq: model.composerSeq,
            ...(model.composerDefaultScheduleAt === null
              ? {}
              : { defaultScheduleAt: model.composerDefaultScheduleAt }),
          },
          onEmit: {
            RequestedClose: () => PostsScreenMsg.ClosedComposer(),
            CreatedPost: ({ postId }) => PostsScreenMsg.CreatedPost({ postId }),
            DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
          },
        }),
      );
    }

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      h.reads.compose === true &&
        ComposeAutoOpener(h, {
          key: "posts-compose-auto-opener",
          onEmit: {
            Triggered: () => PostsScreenMsg.OpenedComposer({}),
          },
        }),
      UrlSearchSync(h, {
        key: `posts-url-sync-${urlSearchKey}`,
        props: {
          view: h.props.initialView ?? null,
          layout: h.props.initialLayout ?? null,
          calView: h.props.initialCalView ?? null,
          date: h.props.initialDate ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, layout, calView, date, filter }) =>
            PostsScreenMsg.SyncedExternalSearch({ view, layout, calView, date, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("posts.title"),
        ...(isCalendarLayout ? {} : { count: filteredPosts.length }),
        favorite: model.favorite,
        onToggleFavorite: PostsScreenMsg.ToggledFavorite(),
        primaryAction: {
          label: t("posts.new"),
          onPress: PostsScreenMsg.OpenedComposer({}),
        },
        tabs: [...viewTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => PostsScreenMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: "posts-filter-menu",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => PostsScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => PostsScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) => PostsScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "posts-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: layoutOptions,
            groupOptions: visibleGroupOptions,
            sortOptions: visibleSortOptions,
            propertyOptions: visiblePropertyOptions,
          },
          onEmit: {
            RequestedOpen: () => PostsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => PostsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => PostsScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => PostsScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => PostsScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => PostsScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => PostsScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => PostsScreenMsg.ToggledProperty({ property }),
          },
        }),
        insightsOpen: model.insightsOpen,
        onToggleInsights: PostsScreenMsg.ToggledInsights(),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: PostsScreenMsg.ToggledInspector(),
      }),
      AlertBanner(h, {
        message: alertText,
        onDismiss: alertDismissible ? PostsScreenMsg.DismissedError() : undefined,
        class: "mx-2 mt-1.5",
      }),
      // Main list / board / calendar body + collapsible split inspector
      h.div.class("relative flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          ActiveFilterCard(h, {
            key: "posts-active-filters",
            props: {
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              ToggledOperator: ({ facet }) => PostsScreenMsg.ToggledFilterOperator({ facet }),
              ToggledValue: ({ facet, value }) =>
                PostsScreenMsg.ToggledFilterValue({ facet, value }),
              RemovedFacet: ({ facet }) => PostsScreenMsg.RemovedFilterFacet({ facet }),
              ClearedAll: () => PostsScreenMsg.ClearedFilters(),
            },
          }),
          renderPostsBody(),
          !isCalendarLayout &&
            SelectionActionsBridge(h, {
              key: "posts-selection-actions-bridge",
              props: {
                context:
                  visibleSelected.length === 0
                    ? null
                    : {
                        section: "posts",
                        count: visibleSelected.length,
                        groupLabel: t("collection.selection.postsGroup", {
                          count: visibleSelected.length,
                        }),
                        actions: [
                          {
                            id: "delete",
                            label: t("posts.action.delete"),
                            destructive: true,
                          },
                          {
                            id: "clear",
                            label: t("collection.selection.clear"),
                            shortcut: ["Esc"],
                          },
                        ],
                      },
              },
              onEmit: {
                Triggered: ({ actionId }) => {
                  if (actionId === "delete") {
                    return PostsScreenMsg.DeletedSelected();
                  }
                  if (actionId === "clear") {
                    return PostsScreenMsg.ClearedSelection();
                  }
                  return undefined;
                },
              },
            }),
          !isCalendarLayout &&
            SelectionBar(h, {
              count: visibleSelected.length,
              onOpenActions: PostsScreenMsg.OpenedPalette(),
              onClear: PostsScreenMsg.ClearedSelection(),
            }),
        ),
        renderSplitInspector(),
      ),
      QuickPostDialog(h, {
        key: `posts-quick-composer-${model.composerSeq}`,
        props: {
          open: model.composerOpen,
          workspaceId: h.props.workspaceId,
          channels: activeChannels,
          openSeq: model.composerSeq,
          ...(model.composerDefaultScheduleAt === null
            ? {}
            : { defaultScheduleAt: model.composerDefaultScheduleAt }),
        },
        onEmit: {
          RequestedClose: () => PostsScreenMsg.ClosedComposer(),
          CreatedPost: ({ postId }) => PostsScreenMsg.CreatedPost({ postId }),
          DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
        },
      }),
    );
  },
});
