import { Array as Arr, DateTime, Effect, Option, Order, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlCommand, HtmlFiles, HtmlSubscription } from "effect/ui/html";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Download,
  ExternalLink,
  Link2,
  List,
  ListFilter,
  ListOrdered,
  Pencil,
  PenSquare,
  Plus,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { ImportId } from "peal-domain-publishing/Import/Import.id";
import { maxImportRows } from "peal-domain-publishing/Import/Rows";
import {
  Listed,
  Result as PostResultSchema,
  Sort as PostSortSchema,
} from "peal-domain-publishing/Post/PostIndex";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptyPostsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  clearSelection,
  extendSelection,
  hideKeys,
  initialListSelection,
  ListSelectionState,
  moveCursor,
  selectAll,
  toggleSelected,
} from "peal-ui/effect/keyboard/list-selection";
import {
  initialModality,
  ModalityState,
  onKeyboardNav,
  onPointerMove,
  onPointerPress,
  shouldAllowPointerHover,
} from "peal-ui/effect/keyboard/modality";
import { uiAlertDialog, uiContextMenu, uiPopover } from "peal-ui/effect/overlays";
import type { MenuItemEntry } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFileDrop,
  uiFileInput,
  uiFilterChip,
  uiInput,
  uiKeyValueRow,
  uiLinkButton,
  uiListFrame,
  uiSearchField,
  uiSelectionBar,
  uiSkeleton,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiTextarea,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import { uiStatusDot } from "peal-ui/effect/primitives/display";
import { uiDataGroup, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import {
  propertyButtonClass,
  uiDetailPage,
  uiDetailSection,
  uiPropertyRow,
  uiPropertySection,
  uiPropertyValue,
} from "peal-ui/effect/workspace/detail-page";
import { uiInspectorPane } from "peal-ui/effect/workspace/split-pane";
import {
  uiViewBar,
  uiViewTabs,
  viewBarActionClass,
  viewBarActionLabelClass,
  viewBarSearchClass,
} from "peal-ui/effect/workspace/view-bar";
import { PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { addDays, dateKey, parseDate, renderPostsCalendar } from "#pages/posts/calendar.ts";
import { PostActions, PostActionsMsg, postActionItems } from "#pages/posts/post-actions.ts";
import { PostTargetCountsCard } from "#pages/posts/post-counts.ts";
import { PostReviewSection } from "#pages/posts/post-review.ts";
import { allOf, keptTo, mayCancel, mayUnschedule } from "#posts/bulk.ts";
import { isFiltering, listFilterOf, noFilter, withChoice } from "#posts/calendar-filter.ts";
import { CalendarViewSchema } from "#posts/calendar-query.ts";
import { duplicateFailureOf, mayDuplicate } from "#posts/duplicate.ts";
import { maxImportLength, readImportFile } from "#posts/import-file.ts";
import { NewImportKey } from "#posts/import-key.ts";
import { cellWords, importRefusalWords, unreadableWords } from "#posts/import-refusal.ts";
import type { ImportRefusalWords } from "#posts/import-refusal.ts";
import { checkResultOf, importResultOf } from "#posts/import-result.ts";
import type { ImportRowResult } from "#posts/import-result.ts";
import { importFollowFor, importReadEvery, progressWhenDone } from "#posts/import-run.ts";
import { sampleCsv } from "#posts/import-sample.ts";
import {
  canImport,
  idleImport,
  isBusy,
  nextImport,
  refusedMeanwhile,
} from "#posts/import-state.ts";
import type { ImportState } from "#posts/import-state.ts";
import {
  changesOf,
  deletionWindowPassed,
  isRemovedEverywhere,
  liveStateOf,
} from "#posts/live-post.ts";
import { isWebAddress } from "#posts/permalink.ts";
import { shortPostCode } from "#posts/post-code.ts";
import {
  filtersOf as postListFiltersOf,
  listInputOf as postListInputOf,
  postViewPath,
  postViews,
} from "#posts/post-list-filter.ts";
import type { PostView } from "#posts/post-list-filter.ts";
import { formatPostTime } from "#posts/post-time.ts";
import { layoutQuery } from "#posts/posts-layout.ts";
import { isDue } from "#posts/publish-now.ts";
import { queuedSlotFormat } from "#posts/queued-slot.ts";
import { scheduleBoundsOf, scheduledWhenOf } from "#posts/scheduled-at.ts";
import { postOf } from "#posts/shapes.ts";
import type { PostStatus } from "#posts/shapes.ts";
import { browserTimeZone } from "#posts/zoned-time.ts";
import { listPageKey } from "#publishing/listing.ts";
import { statusOf as standingStatusOf } from "#publishing/standing.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import { postFilterCommands, postFilterKey, postFilterView } from "#shell/post-filter-commands.ts";
import { workspacePath } from "#shell/workspace-path.ts";

const isDetailPlatform = Schema.is(PlatformName);

const toBulkPostStatus = (status: string): PostStatus => {
  switch (status) {
    case "pendingApproval":
    case "awaitingApproval": {
      return standingStatusOf("PendingApproval");
    }

    case "scheduled": {
      return standingStatusOf("Scheduled");
    }

    case "publishing": {
      return standingStatusOf("Publishing");
    }

    case "finished": {
      return standingStatusOf("Finished");
    }

    case "cancelled": {
      return standingStatusOf("Cancelled");
    }

    default: {
      return standingStatusOf("Draft");
    }
  }
};

const localizedPostStatus = (
  tr: ReturnType<typeof createTranslator>,
  status: string,
  result: string | null,
): string => {
  if (result !== null) {
    return tr.t("Posts.outcome", { outcome: result });
  }

  const normalized =
    status === "pendingApproval"
      ? "awaitingApproval"
      : status.charAt(0).toLowerCase() + status.slice(1);

  return tr.t("Posts.status", { status: normalized });
};

// ---------------------------------------------------------------------------
// Posts List / Drafts / Approvals / Calendar Page
// ---------------------------------------------------------------------------

const BulkActionKind = Schema.Literals(["cancel", "delete", "unschedule"]);

const BulkConfirmSchema = Schema.Struct({
  ids: Schema.Array(Schema.String),
  kind: Schema.Literals(["cancel", "delete"]),
});

/** The confirm a row menu or the selection bar opens: its popup's `id`. */
const bulkConfirmId = "posts-bulk-confirm";

const CalendarFilterSchema = Schema.Struct({
  channelIds: Schema.Array(Schema.String),
  queueIds: Schema.Array(Schema.String),
  tagIds: Schema.Array(Schema.String),
});

const PostsGroupBySchema = Schema.Literals(["status", "none"]);

export const PostsListMsg = UiSchema.TaggedEnum({
  BlurredRow: { postId: Schema.String },
  BulkItemSettled: {
    kind: BulkActionKind,
    ok: Schema.Boolean,
  },
  ChangedCalendarFilter: { filter: CalendarFilterSchema },
  ChangedCalendarMonth: { delta: Schema.Int },
  ChangedCalendarView: { view: CalendarViewSchema },
  ChangedChannelFilter: { channelId: Schema.String },
  ChangedGroupBy: { groupBy: PostsGroupBySchema },
  ChangedLayout: { layout: Schema.Literals(["calendar", "list"]) },
  ChangedOutcomeFilter: { outcome: Schema.String },
  ChangedQueueFilter: { queueId: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChangedSort: { sort: PostSortSchema },
  ChangedStatusFilter: { status: Schema.String },
  ChangedTab: { tab: Schema.String },
  ChangedTagFilter: { tagId: Schema.String },
  ClearedFilters: {},
  ClearedOutcomeFilter: {},
  ClearedSelection: {},
  ClearedStatusFilter: {},
  ClickedBulkUnschedule: { ids: Schema.Array(Schema.String) },
  ClickedCalendarToday: {},
  ClickedConfirmBulk: {},
  ClickedMore: {},
  ClickedNewPost: {},
  ClickedRetryLoad: {},
  ClickedRetryPostAction: { commandId: Schema.String, postId: Schema.String },
  ClosedBulkConfirm: {},
  ClosedContextMenu: {},
  ClosedDisplayPopover: {},
  ClosedFilterPopover: {},
  ClosedInspector: {},
  ContextAction: {
    action: Schema.String,
    keys: Schema.Array(Schema.String),
    postId: Schema.String,
  },
  ExtendedSelection: {
    direction: Schema.Literals(["next", "previous"]),
    keys: Schema.Array(Schema.String),
  },
  FollowedAddress: { outcome: Schema.String, status: Schema.String, tab: Schema.String },
  FocusedRow: { postId: Schema.String },
  HoveredRow: { postId: Schema.String },
  InspectedPost: { postId: Schema.String },
  MovedCursor: {
    direction: Schema.Literals(["next", "previous"]),
    keys: Schema.Array(Schema.String),
  },
  MovedPointer: { x: Schema.Finite, y: Schema.Finite },
  OpenedActivePost: { keys: Schema.Array(Schema.String) },
  OpenedCalendarDay: { dateKey: Schema.String },
  OpenedContextMenu: { postId: Schema.String },
  OpenedDisplayPopover: {},
  OpenedFilterPopover: {},
  PressedPointer: {},
  RequestedBulkConfirm: {
    ids: Schema.Array(Schema.String),
    kind: Schema.Literals(["cancel", "delete"]),
  },
  SelectedAllPosts: { keys: Schema.Array(Schema.String) },
  ShiftedCalendarDays: { delta: Schema.Int },
  ToggledActiveRowSelected: { keys: Schema.Array(Schema.String) },
  // `keys`: the rows shown before the toggle, in order; `groupKeys`: the
  // group's rows, which leave the selection when it folds.
  ToggledGroup: {
    group: Schema.String,
    groupKeys: Schema.Array(Schema.String),
    keys: Schema.Array(Schema.String),
  },
  ToggledPostSelected: { keys: Schema.Array(Schema.String), postId: Schema.String },
});

export const retryPostsListCmd = Command.make("PostsPage/RetryList", {}, () =>
  PublishingUI.List.invalidate(),
);

const runBulkPostItem = (kind: typeof BulkActionKind.Type, rawId: string) => {
  const postId = PostId.make(rawId);

  if (kind === "unschedule") {
    return PublishingUI.UnschedulePost.make({ input: { postId } }).pipe(
      Command.match({
        onFailure: () => PostsListMsg.BulkItemSettled({ kind, ok: false }),
        onSuccess: () => PostsListMsg.BulkItemSettled({ kind, ok: true }),
      }),
    );
  }

  if (kind === "cancel") {
    return PublishingUI.CancelPost.make({ input: { postId } }).pipe(
      Command.match({
        onFailure: () => PostsListMsg.BulkItemSettled({ kind, ok: false }),
        onSuccess: () => PostsListMsg.BulkItemSettled({ kind, ok: true }),
      }),
    );
  }

  return PublishingUI.DeletePost.make({ input: { postId } }).pipe(
    Command.match({
      onFailure: () => PostsListMsg.BulkItemSettled({ kind, ok: false }),
      onSuccess: () => PostsListMsg.BulkItemSettled({ kind, ok: true }),
    }),
  );
};

const calendarMonthPartsOf = (day: string): { readonly month: number; readonly year: number } => {
  const [y, m] = day.split("-");
  const year = Number(y);
  const month = Number(m) - 1;

  return Number.isFinite(year) && Number.isFinite(month) && month >= 0 && month <= 11
    ? { month, year }
    : { month: 0, year: 2026 };
};

const postStatusTone = (status: string, result: string | null): StatusTone => {
  if (result === "failed") {
    return "destructive";
  }

  if (result === "unconfirmed") {
    return "unconfirmed";
  }

  if (result === "partiallyPublished") {
    return "warning";
  }

  if (status === "scheduled" || status === "publishing") {
    return "brand";
  }

  if (status === "pendingApproval" || status === "awaitingApproval") {
    return "warning";
  }

  if (status === "finished" || status === "published") {
    return "success";
  }

  return "neutral";
};

const decodeListedStatus = Schema.decodeUnknownOption(Listed);
const decodeOutcomeResult = Schema.decodeUnknownOption(PostResultSchema);
const decodePostSort = Schema.decodeUnknownOption(PostSortSchema);
const decodePostsGroupBy = Schema.decodeUnknownOption(PostsGroupBySchema);

const normalizeInitialStatus = (raw: string | null | undefined): string => {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return "";
  }

  const trimmed = raw.trim();

  if (trimmed === "awaitingApproval") {
    return "pendingApproval";
  }

  return Option.isSome(decodeListedStatus(trimmed)) ? trimmed : "";
};

const normalizeInitialOutcome = (raw: string | null | undefined): string => {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return "";
  }

  const trimmed = raw.trim();

  return Option.isSome(decodeOutcomeResult(trimmed)) ? trimmed : "";
};

interface PostsAddress {
  readonly initialChannel?: string | null;
  readonly initialGroupBy?: string | null;
  readonly initialLayout: "calendar" | "list";
  readonly initialOutcome?: string | null;
  readonly initialQuery?: string | null;
  readonly initialQueue?: string | null;
  readonly initialSort?: string | null;
  readonly initialStatus?: string | null;
  readonly initialTab: string;
  readonly initialTag?: string | null;
}

/** The tab and the status and outcome filters an address opens the list on. */
const viewOfAddress = (
  address: PostsAddress,
): { readonly outcome: string; readonly status: string; readonly tab: string } => {
  const initialStatus = normalizeInitialStatus(address.initialStatus);
  const outcome = normalizeInitialOutcome(address.initialOutcome);
  const tab =
    address.initialTab !== "all"
      ? address.initialTab
      : initialStatus === "draft"
        ? "drafts"
        : initialStatus === "scheduled"
          ? "scheduled"
          : initialStatus === "pendingApproval"
            ? "approvals"
            : "all";
  const status =
    tab === "all" && initialStatus !== ""
      ? initialStatus
      : outcome !== "" && initialStatus === ""
        ? "finished"
        : "";

  return { outcome, status, tab };
};

/** A tab of the list as `postViews` names it (`approvals` is the `approval` view). */
const postViewOfTab = (tab: string): PostView =>
  tab === "approvals" ? "approval" : (postViews.find(({ view }) => view === tab)?.view ?? "all");

/**
 * The address of a view of the list: the view's status, and the rest of the
 * address the page opened on (its layout, grouping, ordering and filters),
 * so the page keeps its instance (`App.ts` keys it without the view).
 */
const postsAddressOf = (
  address: PostsAddress,
  view: PostView,
): NonNullable<Parameters<typeof AppRoute.WorkspacePosts>[0]["search"]> => {
  const status = postViews.find((listed) => listed.view === view)?.status;
  const present = (value: string | null | undefined) =>
    value === null || value === undefined || value === "" ? undefined : value;
  const entries = {
    channel: present(address.initialChannel),
    group: present(address.initialGroupBy),
    layout: address.initialLayout === "calendar" ? "calendar" : undefined,
    q: present(address.initialQuery),
    queue: present(address.initialQueue),
    sort: present(address.initialSort),
    status,
    tag: present(address.initialTag),
  };

  return Object.fromEntries(
    Object.entries(entries).filter(([, value]) => value !== undefined),
  ) as NonNullable<Parameters<typeof AppRoute.WorkspacePosts>[0]["search"]>;
};

const normalizeInitialSort = (raw: string | null | undefined): PostSortSchema =>
  Option.getOrElse(decodePostSort(raw ?? ""), () => "createdDesc" as const);

const normalizeInitialGroupBy = (raw: string | null | undefined): typeof PostsGroupBySchema.Type =>
  Option.getOrElse(decodePostsGroupBy(raw ?? ""), () => "status" as const);

const sortPostsForList = <
  T extends {
    readonly createdAt: DateTime.Utc;
    readonly postId: string;
    readonly scheduledAt: DateTime.Utc | null;
  },
>(
  items: readonly T[],
  sort: PostSortSchema,
): readonly T[] => {
  const byTime = sort === "scheduledDesc" || sort === "scheduledAsc";
  const asc = sort === "createdAsc" || sort === "scheduledAsc";
  const instantOf = (post: T): number =>
    DateTime.toEpochMillis(byTime ? (post.scheduledAt ?? post.createdAt) : post.createdAt);
  const baseOrder = Order.combine(
    Order.mapInput(Order.Number, instantOf),
    Order.mapInput(Order.String, (post: T) => post.postId),
  );
  const filtered = byTime ? items.filter((post) => post.scheduledAt !== null) : items;

  return Arr.sort(filtered, asc ? baseOrder : Order.flip(baseOrder));
};

const filterVisiblePosts = <
  T extends {
    readonly createdAt: DateTime.Utc;
    readonly postId: string;
    readonly queueId?: string | null;
    readonly result: string | null;
    readonly scheduledAt: DateTime.Utc | null;
    readonly socialAccountIds: readonly string[];
    readonly status: string;
    readonly tagIds: readonly string[];
  },
>(
  items: readonly T[],
  filter: {
    readonly channelFilter: string;
    readonly outcomeFilter: string;
    readonly queueFilter: string;
    readonly search: string;
    readonly sort: PostSortSchema;
    readonly statusFilter: string;
    readonly tab: string;
    readonly tagFilter: string;
  },
  displayTitleOf: (post: T) => string,
): readonly T[] => {
  const byTab =
    filter.statusFilter !== ""
      ? items.filter((p) => p.status === filter.statusFilter)
      : filter.tab === "drafts"
        ? items.filter((p) => p.status === "draft")
        : filter.tab === "scheduled"
          ? items.filter((p) => p.status === "scheduled" || p.status === "publishing")
          : filter.tab === "approvals"
            ? items.filter((p) => p.status === "pendingApproval")
            : items;
  const byOutcome =
    filter.outcomeFilter === "" ? byTab : byTab.filter((p) => p.result === filter.outcomeFilter);
  const byChannel =
    filter.channelFilter === ""
      ? byOutcome
      : byOutcome.filter((p) => p.socialAccountIds.includes(filter.channelFilter));
  const byTag =
    filter.tagFilter === ""
      ? byChannel
      : byChannel.filter((p) => p.tagIds.includes(filter.tagFilter));
  const byQueue =
    filter.queueFilter === ""
      ? byTag
      : byTag.filter((p) => (p.queueId ?? null) === filter.queueFilter);
  const normalizedSearch = filter.search.trim().toLowerCase();
  const searched =
    normalizedSearch === ""
      ? byQueue
      : byQueue.filter((post) => {
          const label = displayTitleOf(post).toLowerCase();

          return (
            label.includes(normalizedSearch) ||
            post.postId.toLowerCase().includes(normalizedSearch) ||
            post.status.toLowerCase().includes(normalizedSearch)
          );
        });

  return sortPostsForList(searched, filter.sort);
};

const isAttentionResult = (result: string | null): boolean =>
  result === "failed" || result === "unconfirmed" || result === "partiallyPublished";

const groupPostsForList = <T extends { readonly result: string | null; readonly status: string }>(
  items: readonly T[],
): {
  readonly approval: readonly T[];
  readonly attention: readonly T[];
  readonly cancelled: readonly T[];
  readonly draft: readonly T[];
  readonly published: readonly T[];
  readonly scheduled: readonly T[];
} => ({
  approval: items.filter((p) => p.status === "pendingApproval"),
  attention: items.filter((p) => p.status === "finished" && isAttentionResult(p.result)),
  cancelled: items.filter((p) => p.status === "cancelled" || p.result === "cancelled"),
  draft: items.filter((p) => p.status === "draft"),
  published: items.filter(
    (p) => p.status === "finished" && !isAttentionResult(p.result) && p.result !== "cancelled",
  ),
  scheduled: items.filter((p) => p.status === "scheduled" || p.status === "publishing"),
});

// The list's groups in the order they show, each with the key its header
// collapses by (`collapsedGroups`).
const listGroupsOf = <T>(grouped: {
  readonly [
    K in "approval" | "attention" | "cancelled" | "draft" | "published" | "scheduled"
  ]: readonly T[];
}) =>
  [
    { key: "pendingApproval", rows: grouped.approval },
    { key: "scheduled", rows: grouped.scheduled },
    { key: "draft", rows: grouped.draft },
    { key: "attention", rows: grouped.attention },
    { key: "published", rows: grouped.published },
    { key: "cancelled", rows: grouped.cancelled },
  ] as const;

// The rows j and k move through, in the order they show: a collapsed group's
// rows are hidden, so they are skipped.
const orderedListKeysOf = <
  T extends { readonly postId: string; readonly result: string | null; readonly status: string },
>(
  items: readonly T[],
  groupBy: typeof PostsGroupBySchema.Type,
  collapsedGroups: readonly string[] = [],
): readonly string[] => {
  if (groupBy === "none") {
    return items.map((p) => p.postId);
  }

  return listGroupsOf(groupPostsForList(items))
    .filter((group) => !collapsedGroups.includes(group.key))
    .flatMap((group) => group.rows.map((p) => p.postId));
};

// A post's row, so j and k can move keyboard focus to it (INTERACTIONS.md,
// Posts List).
const PostRow = Html.ref("PostRow", "div");

// Focus without the browser's own scroll, then the nearest scroll that shows
// the row whole, so it moves only as far as it must and stays clear of the
// selection bar (the panes' scroll padding while it shows, globals.css).
const focusPostRow = (key: string | null) =>
  key === null
    ? []
    : [
        HtmlCommand.focus(PostRow.at(key), (found) => found, { preventScroll: true }).pipe(
          Command.asNoop,
        ),
        HtmlCommand.scrollIntoView(PostRow.at(key), (found) => found, { block: "nearest" }).pipe(
          Command.asNoop,
        ),
      ];

// The row next to `key` in the order shown: the one after it, else the one
// before, else none.
const neighbourOf = (keys: readonly string[], key: string): string | null => {
  const at = keys.indexOf(key);

  return at === -1 ? null : (keys[at + 1] ?? keys[at - 1] ?? null);
};

export const PostsPageEvent = UiSchema.TaggedEnum({
  RequestedNewPost: {},
});

export const PostsPage = Html.component({
  events: PostsPageEvent,
  message: PostsListMsg,
  model: Schema.Struct({
    bulkBusy: Schema.Boolean,
    bulkConfirm: Schema.NullOr(BulkConfirmSchema),
    bulkDone: Schema.Int,
    bulkFailed: Schema.Int,
    bulkPending: Schema.Int,
    calendarDateKey: Schema.NullOr(Schema.String),
    calendarFilter: CalendarFilterSchema,
    calendarMonth: Schema.NullOr(Schema.Int),
    calendarView: CalendarViewSchema,
    calendarYear: Schema.NullOr(Schema.Int),
    channelFilter: Schema.String,
    // The list's groups folded under their header (`listGroupsOf` keys).
    collapsedGroups: Schema.Array(Schema.String),
    // The post whose row menu opened the confirm. Kept after it closes, since
    // the dialog gives focus back to the marked row once the close has
    // rendered; the selection bar's confirm clears it.
    confirmFromRow: Schema.NullOr(Schema.String),
    contextMenuPostId: Schema.NullOr(Schema.String),
    displayPopoverOpen: Schema.Boolean,
    filterPopoverOpen: Schema.Boolean,
    // The row a discard from its row menu gives focus to once the post is
    // gone: the next row shown, or the one before.
    focusAfterDiscard: Schema.NullOr(Schema.String),
    // The row keyboard focus is in, kept as the list's tab stop while the
    // pointer makes another row active.
    focusedPostId: Schema.NullOr(Schema.String),
    groupBy: PostsGroupBySchema,
    inspectedPostId: Schema.NullOr(Schema.String),
    // Kept after `bulkConfirm` clears so the alert dialog's title, body, and
    // buttons stay stable while fading out.
    lastBulkConfirm: Schema.NullOr(BulkConfirmSchema),
    layout: Schema.Literals(["calendar", "list"]),
    modality: ModalityState,
    outcomeFilter: Schema.String,
    queueFilter: Schema.String,
    search: Schema.String,
    selection: ListSelectionState,
    sort: PostSortSchema,
    statusFilter: Schema.String,
    tab: Schema.String,
    tagFilter: Schema.String,
  }),
  name: "PostsPage",
  props: Schema.Struct({
    composerModal: Schema.Boolean.pipe(Schema.optionalKey),
    initialChannel: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialGroupBy: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialLayout: Schema.Literals(["calendar", "list"]),
    initialOutcome: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialQuery: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialQueue: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialSort: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialStatus: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialTab: Schema.String,
    initialTag: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    posts: {
      args: ({ model }) => {
        if (model.layout === "calendar") {
          return { input: listFilterOf(model.calendarFilter) };
        }

        const rawStatus =
          model.statusFilter !== ""
            ? model.statusFilter === "pendingApproval"
              ? "awaitingApproval"
              : model.statusFilter
            : model.tab === "drafts"
              ? "draft"
              : model.tab === "approvals"
                ? "awaitingApproval"
                : "";
        const params = new URLSearchParams();

        if (rawStatus !== "") {
          params.set("status", rawStatus);
        }

        if (model.outcomeFilter !== "") {
          params.set("outcome", model.outcomeFilter);
        }

        if (model.channelFilter !== "") {
          params.set("channel", model.channelFilter);
        }

        if (model.tagFilter !== "") {
          params.set("tag", model.tagFilter);
        }

        if (model.queueFilter !== "") {
          params.set("queue", model.queueFilter);
        }

        if (model.sort !== "createdDesc") {
          params.set("sort", model.sort);
        }

        const parsedFilters = postListFiltersOf(params);
        const parsedStatus =
          model.statusFilter !== ""
            ? decodeListedStatus(model.statusFilter)
            : model.tab === "drafts"
              ? Option.some("draft" as const)
              : model.tab === "approvals"
                ? Option.some("pendingApproval" as const)
                : Option.none();
        const parsedOutcome =
          model.outcomeFilter !== "" ? decodeOutcomeResult(model.outcomeFilter) : Option.none();

        return {
          input: {
            ...postListInputOf(parsedFilters),
            ...(Option.isSome(parsedStatus) ? { status: parsedStatus.value } : {}),
            ...(Option.isSome(parsedOutcome) ? { result: parsedOutcome.value } : {}),
          },
        };
      },
      query: PublishingUI.List,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
  reads: {
    // The list shows every post (`postId: null`): a row's Duplicate whose
    // answer was lost shows here with its retry.
    actions: {
      optional: true,
      owner: PostActions,
      report: () => ({ busy: false, postId: null }),
    },
  },
  restore: (model) => ({
    ...model,
    bulkBusy: false,
    bulkConfirm: null,
    bulkDone: 0,
    bulkFailed: 0,
    bulkPending: 0,
    confirmFromRow: null,
    contextMenuPostId: null,
    displayPopoverOpen: false,
    filterPopoverOpen: false,
    focusAfterDiscard: null,
    focusedPostId: null,
    lastBulkConfirm: null,
    modality: initialModality,
  }),
}).make({
  init: ($) => {
    const view = viewOfAddress($.props);
    const initialChannel = $.props.initialChannel?.trim() ?? "";
    const initialTag = $.props.initialTag?.trim() ?? "";
    const initialQueue = $.props.initialQueue?.trim() ?? "";

    return {
      bulkBusy: false,
      bulkConfirm: null,
      bulkDone: 0,
      bulkFailed: 0,
      bulkPending: 0,
      calendarDateKey: null,
      calendarFilter: {
        channelIds: initialChannel === "" ? [] : [initialChannel],
        queueIds: initialQueue === "" ? [] : [initialQueue],
        tagIds: initialTag === "" ? [] : [initialTag],
      },
      calendarMonth: null,
      calendarView: "month" as const,
      calendarYear: null,
      channelFilter: initialChannel,
      collapsedGroups: [],
      confirmFromRow: null,
      contextMenuPostId: null,
      displayPopoverOpen: false,
      filterPopoverOpen: false,
      focusAfterDiscard: null,
      focusedPostId: null,
      groupBy: normalizeInitialGroupBy($.props.initialGroupBy),
      inspectedPostId: null,
      lastBulkConfirm: null,
      layout: $.props.initialLayout,
      modality: initialModality,
      outcomeFilter: view.outcome,
      queueFilter: initialQueue,
      search: $.props.initialQuery ?? "",
      selection: initialListSelection,
      sort: normalizeInitialSort($.props.initialSort),
      statusFilter: view.status,
      tab: view.tab,
      tagFilter: initialTag,
    };
  },
  subscriptions: ({ model, props, queries }) => {
    // The address's view, followed while the page stays mounted: a tab
    // replaces the address in place, and G then D or the command menu push
    // a view's address without remounting the page (DESIGN.md, Tabs and segmented controls).
    const view = viewOfAddress(props);
    const followAddress = Subscription.make(
      "posts-view-address",
      `${view.tab}|${view.status}|${view.outcome}`,
      () => Stream.make(PostsListMsg.FollowedAddress(view)),
    );

    if (model.layout !== "list" || model.bulkConfirm !== null) {
      return [followAddress];
    }

    const accountsById = Option.match(AsyncResult.value(queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });
    const tr = createTranslator(props.locale);
    const postDisplayTitle = (post: {
      readonly postId: string;
      readonly socialAccountIds: readonly string[];
    }): string => {
      const names = post.socialAccountIds
        .map((id) => {
          const acc = accountsById.get(id);

          return acc !== undefined ? channelTitle(acc) : null;
        })
        .filter((name): name is string => name !== null);

      return names.length > 0
        ? names.join(" · ")
        : `${tr.t("WorkspaceShell.pages.post")} ${post.postId.slice(-6)}`;
    };

    const keys = Option.match(AsyncResult.value(queries.posts), {
      onNone: () => [],
      onSome: (value) =>
        orderedListKeysOf(
          filterVisiblePosts(value.items, model, postDisplayTitle),
          model.groupBy,
          model.collapsedGroups,
        ),
    });

    const hasDismissibleState =
      model.filterPopoverOpen ||
      model.displayPopoverOpen ||
      model.contextMenuPostId !== null ||
      model.selection.selectedKeys.length > 0 ||
      model.inspectedPostId !== null;

    const rowBindings = [
      {
        key: "J",
        message: PostsListMsg.ExtendedSelection({ direction: "next", keys }),
        shift: true,
      },
      {
        key: "j",
        message: PostsListMsg.ExtendedSelection({ direction: "next", keys }),
        shift: true,
      },
      {
        key: "K",
        message: PostsListMsg.ExtendedSelection({ direction: "previous", keys }),
        shift: true,
      },
      {
        key: "k",
        message: PostsListMsg.ExtendedSelection({ direction: "previous", keys }),
        shift: true,
      },
      {
        key: "j",
        message: PostsListMsg.MovedCursor({ direction: "next", keys }),
        shift: false,
      },
      {
        key: "J",
        message: PostsListMsg.MovedCursor({ direction: "next", keys }),
        shift: false,
      },
      {
        key: "k",
        message: PostsListMsg.MovedCursor({ direction: "previous", keys }),
        shift: false,
      },
      {
        key: "K",
        message: PostsListMsg.MovedCursor({ direction: "previous", keys }),
        shift: false,
      },
      {
        key: "x",
        message: PostsListMsg.ToggledActiveRowSelected({ keys }),
        shift: false,
      },
      {
        key: "X",
        message: PostsListMsg.ToggledActiveRowSelected({ keys }),
        shift: false,
      },
      {
        key: "o",
        message: PostsListMsg.OpenedActivePost({ keys }),
        shift: false,
      },
      {
        key: "O",
        message: PostsListMsg.OpenedActivePost({ keys }),
        shift: false,
      },
      {
        key: "a",
        message: PostsListMsg.SelectedAllPosts({ keys }),
        mod: true,
      },
    ];

    // With no row shown (every group folded, or no post) only Escape stays
    // bound: it still unwinds the selection and the inspector.
    const bindings = [
      ...(keys.length === 0 ? [] : rowBindings),
      ...(hasDismissibleState ? [{ key: "Escape", message: PostsListMsg.ClearedSelection() }] : []),
    ];

    return bindings.length === 0
      ? [followAddress]
      : [followAddress, HtmlSubscription.keySequences(bindings, { preventDefault: true })];
  },
  update: {
    // Focus left the row (not for a control inside it).
    BlurredRow: ($, { postId }) =>
      $.model.focusedPostId === postId ? $.evolve({ focusedPostId: null }) : $.model,
    BulkItemSettled: ($, { kind, ok }) => {
      const done = $.model.bulkDone + (ok ? 1 : 0);
      const failed = $.model.bulkFailed + (ok ? 0 : 1);
      const remaining = Math.max(0, $.model.bulkPending - 1);

      if (remaining > 0) {
        return $.evolve({
          bulkDone: done,
          bulkFailed: failed,
          bulkPending: remaining,
        });
      }

      const tr = createTranslator($.props.locale);
      const title =
        failed > 0
          ? tr.t("Posts.Selection.partly", { done, failed })
          : kind === "unschedule"
            ? tr.t("Posts.Selection.done.unscheduled", { count: done })
            : kind === "cancel"
              ? tr.t("Posts.Selection.done.cancelled", { count: done })
              : tr.t("Posts.Composer.discarded");

      // A post discarded from its row menu takes its row away, and focus
      // with it: it moves to the row next to it (INTERACTIONS.md, Posts
      // List).
      const focusAfter =
        kind === "delete" && done > 0 && $.model.confirmFromRow !== null
          ? $.model.focusAfterDiscard
          : null;

      return $.evolve({
        bulkBusy: false,
        bulkConfirm: null,
        bulkDone: 0,
        bulkFailed: 0,
        bulkPending: 0,
        focusAfterDiscard: null,
        inspectedPostId: null,
        selection: { ...initialListSelection, activeKey: focusAfter },
      }).run(
        ...focusPostRow(focusAfter),
        retryPostsListCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: `posts-bulk-${kind}-${String(done)}-${String(failed)}`,
          title,
          type: failed > 0 ? "warning" : "success",
        }).pipe(Command.asNoop),
      );
    },
    ChangedCalendarFilter: ($, { filter }) => $.evolve({ calendarFilter: filter }),
    ChangedCalendarMonth: ($, { delta }) => {
      const fallback = $.queries.today.pipe(
        AsyncResult.value,
        Option.getOrElse(() => "2026-01-01"),
        calendarMonthPartsOf,
      );
      const baseYear = $.model.calendarYear ?? fallback.year;
      const baseMonth = $.model.calendarMonth ?? fallback.month;
      const next = DateTime.add(
        DateTime.makeUnsafe({ day: 1, month: baseMonth + 1, year: baseYear }),
        { months: delta },
      );
      const nextYear = DateTime.getPartUtc(next, "year");
      const nextMonth = DateTime.getPartUtc(next, "month") - 1;

      return $.evolve({
        calendarDateKey: dateKey({ day: 1, month: nextMonth + 1, year: nextYear }),
        calendarMonth: nextMonth,
        calendarYear: nextYear,
      });
    },
    ChangedCalendarView: ($, { view }) => $.evolve({ calendarView: view }),
    ChangedChannelFilter: ($, { channelId }) =>
      $.evolve({
        calendarFilter: (prev) => ({
          ...prev,
          channelIds: channelId === "" ? [] : [channelId],
        }),
        channelFilter: channelId,
        selection: initialListSelection,
      }),
    ChangedGroupBy: ($, { groupBy }) => $.evolve({ groupBy }),
    ChangedLayout: ($, { layout }) => {
      if (layout === "calendar") {
        const nextQuery = layoutQuery(
          new URLSearchParams([
            ...($.model.channelFilter === "" ? [] : [["channel", $.model.channelFilter]]),
            ...($.model.tagFilter === "" ? [] : [["tag", $.model.tagFilter]]),
            ...($.model.queueFilter === "" ? [] : [["queue", $.model.queueFilter]]),
          ]),
          layout,
        );

        return $.evolve({
          calendarFilter: {
            channelIds: $.model.channelFilter === "" ? [] : [$.model.channelFilter],
            queueIds: $.model.queueFilter === "" ? [] : [$.model.queueFilter],
            tagIds: $.model.tagFilter === "" ? [] : [$.model.tagFilter],
          },
          calendarDateKey: nextQuery === "" ? $.model.calendarDateKey : $.model.calendarDateKey,
          displayPopoverOpen: false,
          layout,
        });
      }

      return $.evolve({
        channelFilter: $.model.calendarFilter.channelIds[0] ?? $.model.channelFilter,
        displayPopoverOpen: false,
        layout,
        queueFilter: $.model.calendarFilter.queueIds[0] ?? $.model.queueFilter,
        tagFilter: $.model.calendarFilter.tagIds[0] ?? $.model.tagFilter,
      });
    },
    ChangedOutcomeFilter: ($, { outcome }) =>
      $.evolve({
        outcomeFilter: outcome,
        selection: initialListSelection,
        statusFilter: outcome === "" ? $.model.statusFilter : "finished",
        tab: outcome === "" ? $.model.tab : "all",
      }),
    ChangedQueueFilter: ($, { queueId }) =>
      $.evolve({
        calendarFilter: (prev) => ({
          ...prev,
          queueIds: queueId === "" ? [] : [queueId],
        }),
        queueFilter: queueId,
        selection: initialListSelection,
      }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value, selection: initialListSelection }),
    ChangedSort: ($, { sort }) => $.evolve({ selection: initialListSelection, sort }),
    ChangedStatusFilter: ($, { status }) =>
      $.evolve({
        outcomeFilter: status === "finished" ? $.model.outcomeFilter : "",
        selection: initialListSelection,
        statusFilter: status,
        tab: status === "" ? $.model.tab : "all",
      }),
    // A view tab filters in place and replaces the address with the view's
    // (no history entry), so a reload or a shared link opens the same view.
    ChangedTab: ($, { tab }) =>
      $.evolve({
        inspectedPostId: null,
        outcomeFilter: "",
        selection: initialListSelection,
        statusFilter: "",
        tab,
      }).run(
        Router.replace(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePosts({
              params: { workspaceId: $.props.workspaceId },
              search: postsAddressOf($.props, postViewOfTab(tab)),
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    ChangedTagFilter: ($, { tagId }) =>
      $.evolve({
        calendarFilter: (prev) => ({
          ...prev,
          tagIds: tagId === "" ? [] : [tagId],
        }),
        selection: initialListSelection,
        tagFilter: tagId,
      }),
    ClearedFilters: ($) =>
      $.evolve({
        calendarFilter: noFilter,
        channelFilter: "",
        filterPopoverOpen: false,
        inspectedPostId: null,
        outcomeFilter: "",
        queueFilter: "",
        search: "",
        selection: initialListSelection,
        statusFilter: "",
        tab: "all",
        tagFilter: "",
      }),
    ClearedOutcomeFilter: ($) => $.evolve({ outcomeFilter: "", selection: initialListSelection }),
    ClearedSelection: ($) =>
      $.model.filterPopoverOpen
        ? $.evolve({ filterPopoverOpen: false })
        : $.model.displayPopoverOpen
          ? $.evolve({ displayPopoverOpen: false })
          : $.model.contextMenuPostId !== null
            ? $.evolve({ contextMenuPostId: null })
            : $.model.selection.selectedKeys.length > 0
              ? $.evolve({ selection: clearSelection($.model.selection) })
              : $.evolve({ inspectedPostId: null }),
    ClearedStatusFilter: ($) =>
      $.evolve({ outcomeFilter: "", selection: initialListSelection, statusFilter: "" }),
    ClickedBulkUnschedule: ($, { ids }) =>
      $.model.bulkBusy || ids.length === 0
        ? $.model
        : $.evolve({
            bulkBusy: true,
            bulkDone: 0,
            bulkFailed: 0,
            bulkPending: ids.length,
          }).run(...ids.map((id) => runBulkPostItem("unschedule", id))),
    ClickedCalendarToday: ($) => {
      const todayStr = $.queries.today.pipe(
        AsyncResult.value,
        Option.getOrElse(() => "2026-01-01"),
      );
      const parts = calendarMonthPartsOf(todayStr);

      return $.evolve({
        calendarDateKey: todayStr,
        calendarMonth: parts.month,
        calendarYear: parts.year,
      });
    },
    ClickedConfirmBulk: ($) => {
      const confirm = $.model.bulkConfirm;

      if ($.model.bulkBusy || confirm === null || confirm.ids.length === 0) {
        return $.evolve({ bulkConfirm: null });
      }

      return $.evolve({
        bulkBusy: true,
        bulkConfirm: null,
        bulkDone: 0,
        bulkFailed: 0,
        bulkPending: confirm.ids.length,
      }).run(...confirm.ids.map((id) => runBulkPostItem(confirm.kind, id)));
    },
    ClickedMore: ($) => $.loadMore("posts"),
    ClickedNewPost: ($) => $.emit(PostsPageEvent.RequestedNewPost()),
    ClickedRetryLoad: ($) => $.run(retryPostsListCmd.make().pipe(Command.asNoop)),
    ClickedRetryPostAction: ($, { commandId, postId }) =>
      $.send(PostActions, PostActionsMsg.RetriedAction({ commandId, postId })),
    ClosedBulkConfirm: ($) => $.evolve({ bulkConfirm: null }),
    ClosedContextMenu: ($) => $.evolve({ contextMenuPostId: null }),
    ClosedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: false }),
    ClosedFilterPopover: ($) => $.evolve({ filterPopoverOpen: false }),
    ClosedInspector: ($) => $.evolve({ inspectedPostId: null }),
    ContextAction: ($, { action, keys, postId }) => {
      if (action === "open") {
        return $.evolve({ contextMenuPostId: null }).run(
          Router.push(
            AppRoute,
            localizedRouteOf(
              AppRoute.WorkspacePostDetail({
                params: { postId, workspaceId: $.props.workspaceId },
              }),
              $.props.locale,
            ),
          ).pipe(Command.asNoop),
        );
      }

      if (action === "duplicate") {
        return $.send(PostActions, PostActionsMsg.RequestedCopy({ postId })).evolve({
          contextMenuPostId: null,
        });
      }

      if (action === "select") {
        return $.evolve({
          contextMenuPostId: null,
          selection: (sel) => toggleSelected(sel, keys, postId),
        });
      }

      if (action === "unschedule") {
        return $.model.bulkBusy
          ? $.evolve({ contextMenuPostId: null })
          : $.evolve({
              bulkBusy: true,
              bulkDone: 0,
              bulkFailed: 0,
              bulkPending: 1,
              contextMenuPostId: null,
            }).run(runBulkPostItem("unschedule", postId));
      }

      if (action === "cancel") {
        const nextConfirm = { ids: [postId], kind: "cancel" as const };

        return $.evolve({
          bulkConfirm: nextConfirm,
          confirmFromRow: postId,
          contextMenuPostId: null,
          lastBulkConfirm: nextConfirm,
        });
      }

      if (action === "delete") {
        const nextConfirm = { ids: [postId], kind: "delete" as const };

        return $.evolve({
          bulkConfirm: nextConfirm,
          confirmFromRow: postId,
          contextMenuPostId: null,
          focusAfterDiscard: neighbourOf(keys, postId),
          lastBulkConfirm: nextConfirm,
        });
      }

      return $.evolve({ contextMenuPostId: null });
    },
    ExtendedSelection: ($, { direction, keys }) => {
      const selection = extendSelection($.model.selection, keys, direction);

      return $.evolve({ modality: onKeyboardNav, selection }).run(
        ...focusPostRow(selection.activeKey),
      );
    },
    FollowedAddress: ($, { outcome, status, tab }) =>
      $.model.tab === tab && $.model.statusFilter === status && $.model.outcomeFilter === outcome
        ? $.model
        : $.evolve({
            inspectedPostId: null,
            outcomeFilter: outcome,
            selection: initialListSelection,
            statusFilter: status,
            tab,
          }),
    // Tab, or a click, put focus in a row: it becomes the active row, so it
    // draws the cursor's ring and `x` and `o` act on it.
    FocusedRow: ($, { postId }) =>
      $.model.contextMenuPostId !== null || $.model.selection.activeKey === postId
        ? $.evolve({ focusedPostId: postId })
        : $.evolve({
            focusedPostId: postId,
            selection: (sel) => ({ ...sel, activeKey: postId }),
          }),
    HoveredRow: ($, { postId }) =>
      $.model.contextMenuPostId !== null ||
      !shouldAllowPointerHover($.model.modality) ||
      $.model.selection.activeKey === postId
        ? $.model
        : $.evolve({
            selection: (sel) => ({ ...sel, activeKey: postId }),
          }),
    InspectedPost: ($, { postId }) =>
      $.evolve({
        inspectedPostId: $.model.inspectedPostId === postId ? null : postId,
        modality: () => onPointerPress(),
        selection: (sel) => ({ ...sel, activeKey: postId }),
      }),
    MovedCursor: ($, { direction, keys }) => {
      const selection = moveCursor($.model.selection, keys, direction);

      return $.evolve({ modality: onKeyboardNav, selection }).run(
        ...focusPostRow(selection.activeKey),
      );
    },
    MovedPointer: ($, { x, y }) =>
      $.evolve({
        modality: (current) => onPointerMove(current, x, y),
      }),
    OpenedActivePost: ($, { keys }) => {
      const targetId =
        $.model.selection.activeKey !== null && keys.includes($.model.selection.activeKey)
          ? $.model.selection.activeKey
          : (keys[0] ?? null);

      if (targetId === null) {
        return $.model;
      }

      return $.run(
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePostDetail({
              params: { postId: targetId, workspaceId: $.props.workspaceId },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      );
    },
    OpenedCalendarDay: ($, { dateKey: key }) => {
      const parts = calendarMonthPartsOf(key);

      return $.evolve({
        calendarDateKey: key,
        calendarMonth: parts.month,
        calendarYear: parts.year,
        calendarView: "day" as const,
      });
    },
    OpenedContextMenu: ($, { postId }) =>
      $.evolve({
        contextMenuPostId: postId,
        selection: (sel) => ({ ...sel, activeKey: postId }),
      }),
    OpenedDisplayPopover: ($) => $.evolve({ displayPopoverOpen: true, filterPopoverOpen: false }),
    OpenedFilterPopover: ($) => $.evolve({ displayPopoverOpen: false, filterPopoverOpen: true }),
    PressedPointer: ($) => $.evolve({ modality: () => onPointerPress() }),
    RequestedBulkConfirm: ($, { ids, kind }) => {
      if (ids.length === 0) {
        return $.model;
      }

      const nextConfirm = { ids, kind };

      return $.evolve({
        bulkConfirm: nextConfirm,
        confirmFromRow: null,
        lastBulkConfirm: nextConfirm,
      });
    },
    SelectedAllPosts: ($, { keys }) => {
      const bulkAll = allOf(keys);

      return $.evolve({ selection: (sel) => selectAll(sel, [...bulkAll.ids]) });
    },
    ShiftedCalendarDays: ($, { delta }) => {
      const todayStr = $.queries.today.pipe(
        AsyncResult.value,
        Option.getOrElse(() => "2026-01-01"),
      );
      const base = Option.getOrElse(parseDate($.model.calendarDateKey ?? todayStr), () => ({
        day: 1,
        month: 1,
        year: 2026,
      }));
      const next = addDays(base, delta);

      return $.evolve({
        calendarDateKey: dateKey(next),
        calendarMonth: next.month - 1,
        calendarYear: next.year,
      });
    },
    ToggledActiveRowSelected: ($, { keys }) => {
      const targetId =
        $.model.selection.activeKey !== null && keys.includes($.model.selection.activeKey)
          ? $.model.selection.activeKey
          : (keys[0] ?? null);

      return targetId === null
        ? $.model
        : $.evolve({ selection: (sel) => toggleSelected(sel, keys, targetId) });
    },
    // Folding a group takes its rows out of the selection and moves the
    // cursor off them (`hideKeys`); unfolding it selects nothing.
    ToggledGroup: ($, { group, groupKeys, keys }) =>
      $.model.collapsedGroups.includes(group)
        ? $.evolve({ collapsedGroups: (groups) => groups.filter((key) => key !== group) })
        : $.evolve({
            collapsedGroups: (groups) => [...groups, group],
            selection: (sel) => hideKeys(sel, keys, groupKeys),
          }),
    ToggledPostSelected: ($, { keys, postId }) =>
      $.evolve({
        modality: () => onPointerPress(),
        selection: (sel) => toggleSelected(sel, keys, postId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const newPostHref = localizePath(`/${ws}/posts/new`, h.props.locale);

    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
            readonly reconnectNeeded?: boolean;
            readonly status?: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
                readonly reconnectNeeded?: boolean;
                readonly status?: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });

    const postDisplayTitle = (post: {
      readonly postId: string;
      readonly socialAccountIds: readonly string[];
      readonly status: string;
    }): string => {
      const names = post.socialAccountIds
        .map((id) => {
          const acc = accountsById.get(id);

          return acc !== undefined ? channelTitle(acc) : null;
        })
        .filter((name): name is string => name !== null);

      if (names.length > 0) {
        return names.join(" · ");
      }

      return `${tr.t("WorkspaceShell.pages.post")} ${post.postId.slice(-6)}`;
    };

    // A row's action whose answer was lost (`PostActions` keeps it for the
    // list only then), shown with a retry that sends the same command id.
    const actions = h.reads.actions;
    const lostAction =
      actions !== undefined &&
      actions.postId !== null &&
      actions.failedAction !== null &&
      actions.failure?._tag === "Unknown"
        ? { failure: actions.failure, postId: actions.postId }
        : null;
    const hasSearch = model.search.trim() !== "";
    const activeFilterCount =
      (model.statusFilter !== "" ? 1 : 0) +
      (model.outcomeFilter !== "" ? 1 : 0) +
      (model.channelFilter !== "" ? 1 : 0) +
      (model.tagFilter !== "" ? 1 : 0) +
      (model.queueFilter !== "" ? 1 : 0);
    const hasChipFilters = hasSearch || activeFilterCount > 0;
    const hasExtraFilter = hasChipFilters || model.tab !== "all";
    const sortByTime = model.sort === "scheduledDesc" || model.sort === "scheduledAsc";
    const sortDirection =
      model.sort === "createdAsc" || model.sort === "scheduledAsc" ? "asc" : "desc";
    const isCustomDisplay = model.sort !== "createdDesc" || model.groupBy !== "status";
    const channelEntries = [...accountsById.entries()];
    // The calendar reads its own filter: several channels at once, chosen
    // in the Filter popover (the channels it no longer has left out).
    const inCalendar = model.layout === "calendar";
    const calendarFilter = {
      ...model.calendarFilter,
      channelIds: model.calendarFilter.channelIds.filter((id) => accountsById.has(id)),
    };
    const calendarFilterContent = h.div.class("flex flex-col gap-3").children(
      h.div.class("flex flex-col gap-1.5").children(
        h.span
          .class("text-ui-xs font-medium text-ink-tertiary")
          .children(
            tr.t("Posts.Calendar.filterChannels", { count: calendarFilter.channelIds.length }),
          ),
        channelEntries.length > 0 &&
          h.div
            .attrs({
              "aria-label": tr.t("Posts.Calendar.filterChannelsLabel"),
              "data-slot": "calendar-channel-filter",
              role: "group",
            })
            .class("flex max-h-36 flex-wrap gap-1 overflow-y-auto")
            .children(
              ...channelEntries.map(([id, acc]) => {
                const chosen = calendarFilter.channelIds.includes(id);

                return uiButton(h, {
                  className: "rounded-full",
                  onPress: PostsListMsg.ChangedCalendarFilter({
                    filter: {
                      ...calendarFilter,
                      channelIds: withChoice(calendarFilter.channelIds, id, !chosen),
                    },
                  }),
                  pressed: chosen,
                  size: "xs",
                  variant: "ghost",
                })
                  .key(`cal-ch-${id}`)
                  .children(platformMark(h, acc.platform, "size-3 shrink-0"), channelTitle(acc));
              }),
            ),
      ),
      isFiltering(calendarFilter) &&
        h.div.class("hairline-t flex justify-end pt-2").children(
          uiButton(h, {
            className: "rounded-full",
            onPress: PostsListMsg.ChangedCalendarFilter({ filter: noFilter }),
            size: "xs",
            variant: "ghost",
          }).children(tr.t("Posts.Calendar.clearFilters")),
        ),
    );
    const activeChannel =
      model.channelFilter !== "" ? accountsById.get(model.channelFilter) : undefined;
    const activeChannelLabel =
      activeChannel !== undefined ? channelTitle(activeChannel) : tr.t("Posts.List.unknownChannel");

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          uiViewTabs(h, {
            ariaLabel: tr.t("Posts.List.views"),
            className: "shrink-0",
            tabs: (
              [
                { label: tr.t("Posts.List.title"), value: "all" },
                { label: tr.t("Posts.List.view", { view: "drafts" }), value: "drafts" },
                { label: tr.t("Posts.List.view", { view: "scheduled" }), value: "scheduled" },
                { label: tr.t("Posts.List.view", { view: "approval" }), value: "approvals" },
              ] as const
            ).map((item) => {
              const matchingCmd = postFilterCommands.find(
                (cmd) =>
                  postFilterView(cmd) === (item.value === "approvals" ? "approval" : item.value),
              );
              const shortcut = matchingCmd === undefined ? null : postFilterKey(matchingCmd);

              // A link to the view's own address (opened in a new tab with a
              // modifier); a plain click filters the list in place, keeping
              // its layout, grouping and ordering.
              return {
                attrs: { "data-view": item.value },
                current: model.tab === item.value && model.statusFilter === "",
                href: localizePath(
                  workspacePath(ws, postViewPath(postViewOfTab(item.value))),
                  h.props.locale,
                ),
                key: item.value,
                label: item.label,
                onSelect: PostsListMsg.ChangedTab({ tab: item.value }),
                ...(shortcut !== null ? { title: `G ${shortcut.toUpperCase()}` } : {}),
              };
            }),
          }),
          uiSearchField(h, {
            ariaLabel: tr.t("Lists.filter"),
            className: viewBarSearchClass(hasSearch),
            name: "posts-search",
            onUpdate: (value) => PostsListMsg.ChangedSearch({ value }),
            placeholder: tr.t("Lists.filterPlaceholder"),
            value: model.search,
          }),
          IconPopover(h, {
            key: "posts-filter-popover",
            onEmit: {
              RequestedClose: () => PostsListMsg.ClosedFilterPopover(),
              RequestedOpen: () => PostsListMsg.OpenedFilterPopover(),
            },
            props: {
              align: "start",
              className: "w-80 p-3",
              label: tr.t("Posts.List.filters"),
              marked: inCalendar ? isFiltering(calendarFilter) : activeFilterCount > 0,
              open: model.filterPopoverOpen,
            },
            slots: {
              icon: icon(h, ListFilter, "size-3.5"),
              content: inCalendar
                ? calendarFilterContent
                : h.div.class("flex flex-col gap-3").children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.span
                        .class("text-ui-xs font-medium text-ink-tertiary")
                        .children(tr.t("Posts.List.status")),
                      h.div.class("flex flex-wrap gap-1").children(
                        ...(
                          [
                            { label: tr.t("Posts.List.anyStatus"), value: "" },
                            { label: tr.t("Posts.status", { status: "draft" }), value: "draft" },
                            {
                              label: tr.t("Posts.status", { status: "awaitingApproval" }),
                              value: "pendingApproval",
                            },
                            {
                              label: tr.t("Posts.status", { status: "scheduled" }),
                              value: "scheduled",
                            },
                            {
                              label: tr.t("Posts.status", { status: "publishing" }),
                              value: "publishing",
                            },
                            {
                              label: tr.t("Posts.status", { status: "finished" }),
                              value: "finished",
                            },
                            {
                              label: tr.t("Posts.status", { status: "cancelled" }),
                              value: "cancelled",
                            },
                          ] as const
                        ).map((opt) =>
                          uiButton(h, {
                            className: "rounded-full",
                            onPress: PostsListMsg.ChangedStatusFilter({ status: opt.value }),
                            pressed: model.statusFilter === opt.value,
                            size: "xs",
                            variant: "ghost",
                          })
                            .key(`st-${opt.value || "any"}`)
                            .children(opt.label),
                        ),
                      ),
                    ),
                    h.div.class("flex flex-col gap-1.5").children(
                      h.span
                        .class("text-ui-xs font-medium text-ink-tertiary")
                        .children(tr.t("Posts.List.outcome")),
                      h.div.class("flex flex-wrap gap-1").children(
                        ...(
                          [
                            { label: tr.t("Posts.List.anyOutcome"), value: "" },
                            {
                              label: tr.t("Posts.outcome", { outcome: "published" }),
                              value: "published",
                            },
                            {
                              label: tr.t("Posts.outcome", { outcome: "partiallyPublished" }),
                              value: "partiallyPublished",
                            },
                            {
                              label: tr.t("Posts.outcome", { outcome: "unconfirmed" }),
                              value: "unconfirmed",
                            },
                            {
                              label: tr.t("Posts.outcome", { outcome: "failed" }),
                              value: "failed",
                            },
                            {
                              label: tr.t("Posts.outcome", { outcome: "cancelled" }),
                              value: "cancelled",
                            },
                          ] as const
                        ).map((opt) =>
                          uiButton(h, {
                            className: "rounded-full",
                            onPress: PostsListMsg.ChangedOutcomeFilter({ outcome: opt.value }),
                            pressed: model.outcomeFilter === opt.value,
                            size: "xs",
                            variant: "ghost",
                          })
                            .key(`out-${opt.value || "any"}`)
                            .children(opt.label),
                        ),
                      ),
                    ),
                    channelEntries.length > 0 &&
                      h.div.class("flex flex-col gap-1.5").children(
                        h.span
                          .class("text-ui-xs font-medium text-ink-tertiary")
                          .children(tr.t("Posts.List.channel")),
                        h.div.class("flex max-h-36 flex-wrap gap-1 overflow-y-auto").children(
                          uiButton(h, {
                            className: "rounded-full",
                            onPress: PostsListMsg.ChangedChannelFilter({ channelId: "" }),
                            pressed: model.channelFilter === "",
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Posts.List.anyChannel")),
                          ...channelEntries.map(([id, acc]) =>
                            uiButton(h, {
                              className: "rounded-full",
                              onPress: PostsListMsg.ChangedChannelFilter({ channelId: id }),
                              pressed: model.channelFilter === id,
                              size: "xs",
                              variant: "ghost",
                            })
                              .key(`ch-${id}`)
                              .children(
                                platformMark(h, acc.platform, "size-3 shrink-0"),
                                channelTitle(acc),
                              ),
                          ),
                        ),
                      ),
                    hasExtraFilter &&
                      h.div.class("hairline-t flex justify-end pt-2").children(
                        uiButton(h, {
                          className: "rounded-full",
                          onPress: PostsListMsg.ClearedFilters(),
                          size: "xs",
                          variant: "ghost",
                        }).children(tr.t("Lists.clear")),
                      ),
                  ),
            },
          }),
        ],
        right: [
          IconPopover(h, {
            key: "posts-display-popover",
            onEmit: {
              RequestedClose: () => PostsListMsg.ClosedDisplayPopover(),
              RequestedOpen: () => PostsListMsg.OpenedDisplayPopover(),
            },
            props: {
              align: "end",
              className: "w-84 p-3",
              label: tr.t("Lists.display"),
              marked: isCustomDisplay,
              open: model.displayPopoverOpen,
            },
            slots: {
              icon: icon(h, SlidersHorizontal, "size-3.5"),
              content: h.div.class("flex flex-col gap-3").children(
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children(tr.t("Lists.layout")),
                  uiToggleGroup(h, {
                    ariaLabel: tr.t("Lists.layout"),
                    items: [
                      { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
                      {
                        icon: Calendar,
                        label: tr.t("Posts.List.layoutCalendar"),
                        value: "calendar",
                      },
                    ],
                    key: "posts-display-layout",
                    onChange: (values) =>
                      PostsListMsg.ChangedLayout({
                        layout: values[0] === "calendar" ? "calendar" : "list",
                      }),
                    value: [model.layout],
                  }),
                ),
                model.layout === "list" &&
                  h.div.class("flex flex-col gap-1.5").children(
                    h.span
                      .class("text-ui-xs font-medium text-ink-tertiary")
                      .children(tr.t("Lists.grouping")),
                    uiToggleGroup(h, {
                      ariaLabel: tr.t("Lists.grouping"),
                      items: [
                        { label: tr.t("Lists.groupStatus"), value: "status" },
                        { label: tr.t("Lists.groupNone"), value: "none" },
                      ],
                      key: "posts-display-grouping",
                      onChange: (values) =>
                        PostsListMsg.ChangedGroupBy({
                          groupBy: values[0] === "none" ? "none" : "status",
                        }),
                      value: [model.groupBy],
                    }),
                  ),
                model.layout === "list" &&
                  h.div.class("flex flex-col gap-2").children(
                    h.div.class("flex flex-col gap-1.5").children(
                      h.span
                        .class("text-ui-xs font-medium text-ink-tertiary")
                        .children(tr.t("Lists.ordering")),
                      uiToggleGroup(h, {
                        ariaLabel: tr.t("Lists.ordering"),
                        items: [
                          { label: tr.t("Posts.List.orderCreated"), value: "created" },
                          { label: tr.t("Posts.List.orderScheduled"), value: "scheduled" },
                        ],
                        key: "posts-display-sort-field",
                        onChange: (values) => {
                          const byScheduled = values[0] === "scheduled";
                          const nextSort = byScheduled
                            ? sortDirection === "asc"
                              ? "scheduledAsc"
                              : "scheduledDesc"
                            : sortDirection === "asc"
                              ? "createdAsc"
                              : "createdDesc";

                          return PostsListMsg.ChangedSort({ sort: nextSort });
                        },
                        value: [sortByTime ? "scheduled" : "created"],
                      }),
                    ),
                    h.div.class("flex flex-col gap-1.5").children(
                      h.span
                        .class("text-ui-xs font-medium text-ink-tertiary")
                        .children(tr.t("Posts.List.sort")),
                      uiToggleGroup(h, {
                        ariaLabel: tr.t("Posts.List.sort"),
                        items: [
                          {
                            icon: ArrowDown,
                            label: tr.t("Lists.direction", { direction: "desc" }),
                            value: "desc",
                          },
                          {
                            icon: ArrowUp,
                            label: tr.t("Lists.direction", { direction: "asc" }),
                            value: "asc",
                          },
                        ],
                        key: "posts-display-sort-dir",
                        onChange: (values) => {
                          const asc = values[0] === "asc";
                          const nextSort = sortByTime
                            ? asc
                              ? "scheduledAsc"
                              : "scheduledDesc"
                            : asc
                              ? "createdAsc"
                              : "createdDesc";

                          return PostsListMsg.ChangedSort({ sort: nextSort });
                        },
                        value: [sortDirection],
                      }),
                    ),
                    sortByTime &&
                      h.p
                        .class("text-ui-xs leading-snug text-ink-tertiary")
                        .children(tr.t("Posts.List.byTimeNote")),
                  ),
              ),
            },
          }),
          h.props.composerModal === true
            ? uiButton(h, {
                className: viewBarActionClass,
                onPress: PostsListMsg.ClickedNewPost(),
                size: "xs",
                variant: "brand",
              }).children(
                icon(h, Plus, "size-3.5"),
                h.span.class(viewBarActionLabelClass).children(tr.t("Posts.List.newPost")),
              )
            : uiLinkButton(h, {
                className: viewBarActionClass,
                href: newPostHref,
                size: "xs",
                variant: "brand",
              }).children(
                icon(h, Plus, "size-3.5"),
                h.span.class(viewBarActionLabelClass).children(tr.t("Posts.List.newPost")),
              ),
        ],
      }),
      hasChipFilters &&
        h.div
          .attr("data-slot", "active-filters-bar")
          .class(
            "hairline-b flex shrink-0 flex-wrap items-center gap-1.5 bg-surface-2/25 px-3 py-1.5 md:px-3.5",
          )
          .children(
            hasSearch &&
              uiFilterChip(h, {
                label: tr.t("Lists.filter"),
                onRemove: PostsListMsg.ChangedSearch({ value: "" }),
                removeAriaLabel: tr.t("Lists.clear"),
                tone: "brand",
                value: model.search.trim(),
              }),
            model.statusFilter !== "" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.status"),
                onRemove: PostsListMsg.ClearedStatusFilter(),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.status") }),
                tone: postStatusTone(model.statusFilter, null),
                value: localizedPostStatus(tr, model.statusFilter, null),
              }),
            model.outcomeFilter !== "" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.outcome"),
                onRemove: PostsListMsg.ClearedOutcomeFilter(),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.outcome") }),
                tone: postStatusTone("finished", model.outcomeFilter),
                value: tr.t("Posts.outcome", { outcome: model.outcomeFilter }),
              }),
            model.channelFilter !== "" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.channel"),
                onRemove: PostsListMsg.ChangedChannelFilter({ channelId: "" }),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.channel") }),
                tone: "brand",
                value: activeChannelLabel,
              }),
            model.tagFilter !== "" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.tag"),
                onRemove: PostsListMsg.ChangedTagFilter({ tagId: "" }),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.tag") }),
                tone: "neutral",
                value: model.tagFilter.slice(-6),
              }),
            model.queueFilter !== "" &&
              uiFilterChip(h, {
                label: tr.t("Posts.List.queue"),
                onRemove: PostsListMsg.ChangedQueueFilter({ queueId: "" }),
                removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Posts.List.queue") }),
                tone: "neutral",
                value: model.queueFilter.slice(-6),
              }),
            uiButton(h, {
              className: "ml-auto rounded-full",
              onPress: PostsListMsg.ClearedFilters(),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Lists.clear")),
          ),
      // Always drawn, so the alert coming and going never shifts the list
      // after it (a shifted list is drawn anew, its open row menu with it).
      h.div
        .attr("data-slot", "post-action-lost")
        .class(lostAction === null ? "contents" : "p-4")
        .children(
          lostAction !== null &&
            commandFailureAlert(h, lostAction.failure, {
              locale: h.props.locale,
              onRetry: (commandId) =>
                PostsListMsg.ClickedRetryPostAction({ commandId, postId: lostAction.postId }),
              tr,
              workspaceId: ws,
            }),
        ),
      AsyncResult.isFailure(h.queries.posts) &&
        h.div.class("p-4").children(
          readFailureAlert(h, readFailureOf(h.queries.posts), {
            fallbackKey: "Posts.List.loadFailed",
            locale: h.props.locale,
            onRetry: PostsListMsg.ClickedRetryLoad(),
            tr,
            workspaceId: ws,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.posts), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.posts)
            ? null
            : h.div
                .attr("aria-busy", "true")
                .class("flex flex-col gap-2 p-4")
                .children(
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                ),
        onSome: (value) => {
          const items = filterVisiblePosts(value.items, model, postDisplayTitle);
          const grouped = groupPostsForList(items);
          const visibleKeys = orderedListKeysOf(items, model.groupBy, model.collapsedGroups);
          // The list's one tab stop: the row focus is in, so the pointer
          // making another row active never moves it from under focus; else
          // the active row; else the first row shown.
          const shownKey = (key: string | null) =>
            key !== null && visibleKeys.includes(key) ? key : null;
          const tabStopKey =
            shownKey(model.focusedPostId) ??
            shownKey(model.selection.activeKey) ??
            visibleKeys[0] ??
            null;

          if (model.layout === "calendar") {
            const todayKey = Option.getOrElse(
              AsyncResult.value(h.queries.today),
              () => "2026-01-01",
            );
            const fallbackParts = calendarMonthPartsOf(todayKey);
            const activeCalendarYear = model.calendarYear ?? fallbackParts.year;
            const activeCalendarMonth = model.calendarMonth ?? fallbackParts.month;
            const todayDate = Option.getOrElse(parseDate(todayKey), () => ({
              day: 1,
              month: 1,
              year: 2026,
            }));
            const anchorDate = Option.getOrElse(
              parseDate(
                model.calendarDateKey ??
                  dateKey({ day: 1, month: activeCalendarMonth + 1, year: activeCalendarYear }),
              ),
              () => todayDate,
            );
            const calendarChannels = [...accountsById.entries()].map(([id, acc]) => ({
              id,
              label: channelTitle(acc),
            }));

            return renderPostsCalendar(h, {
              anchorDate,
              calendarView: model.calendarView,
              channels: calendarChannels,
              filter: model.calendarFilter,
              locale: h.props.locale,
              onChangeView: (view) => PostsListMsg.ChangedCalendarView({ view }),
              onOpenDay: (key) => PostsListMsg.OpenedCalendarDay({ dateKey: key }),
              onShiftDate: (delta) => PostsListMsg.ShiftedCalendarDays({ delta }),
              onShiftMonth: (delta) => PostsListMsg.ChangedCalendarMonth({ delta }),
              onToday: PostsListMsg.ClickedCalendarToday(),
              postDisplayTitle,
              postStatusTone,
              posts: value.items,
              timeZone: browserTimeZone(),
              today: todayDate,
              tr,
              workspaceId: ws,
            });
          }

          // A workspace with no post at all is the page empty state, centred
          // in the panel; a list that shows none of the posts there are (a
          // filter, a view, an order by time that leaves the posts without a
          // time out) is a list empty state (DESIGN.md, Empty states).
          if (value.items.length === 0 && !hasExtraFilter) {
            return uiEmptyState(h, {
              action:
                h.props.composerModal === true
                  ? uiButton(h, {
                      onPress: PostsListMsg.ClickedNewPost(),
                      size: "sm",
                      variant: "brand",
                    }).children(icon(h, PenSquare, "size-3.5"), tr.t("Posts.List.newPost"))
                  : uiLinkButton(h, {
                      href: newPostHref,
                      size: "sm",
                      variant: "brand",
                    }).children(icon(h, PenSquare, "size-3.5"), tr.t("Posts.List.newPost")),
              description: tr.t("Posts.List.empty"),
              illustration: emptyPostsIllustration(h),
              title: tr.t("Posts.List.emptyTitle"),
              variant: "page",
            });
          }

          if (items.length === 0) {
            return h.div.class("p-4 sm:p-6").children(
              hasExtraFilter
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: PostsListMsg.ClearedFilters(),
                      variant: "ghost",
                    }).children(tr.t("Posts.List.clearFilters")),
                    description: tr.t("Posts.List.filteredEmpty"),
                    title: tr.t("Posts.List.filteredEmptyTitle"),
                    variant: "list",
                  })
                : uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: PostsListMsg.ChangedSort({ sort: "createdDesc" }),
                      variant: "ghost",
                    }).children(tr.t("Posts.List.orderByCreation")),
                    description: tr.t("Posts.List.unscheduledEmpty"),
                    title: tr.t("Posts.List.emptyView", { view: "scheduled" }),
                    variant: "list",
                  }),
            );
          }

          const keptBulk = keptTo(
            { anchor: model.selection.anchorKey, ids: new Set(model.selection.selectedKeys) },
            visibleKeys,
          );
          const activeQueryParams = new URLSearchParams();

          if (model.statusFilter !== "") {
            activeQueryParams.set(
              "status",
              model.statusFilter === "pendingApproval" ? "awaitingApproval" : model.statusFilter,
            );
          }

          if (model.outcomeFilter !== "") {
            activeQueryParams.set("outcome", model.outcomeFilter);
          }

          if (model.channelFilter !== "") {
            activeQueryParams.set("channel", model.channelFilter);
          }

          if (model.tagFilter !== "") {
            activeQueryParams.set("tag", model.tagFilter);
          }

          if (model.queueFilter !== "") {
            activeQueryParams.set("queue", model.queueFilter);
          }

          if (model.sort !== "createdDesc") {
            activeQueryParams.set("sort", model.sort);
          }

          const listKey = listPageKey(ws, postListFiltersOf(activeQueryParams), null);
          const selectedPosts = items.filter((p) => keptBulk.ids.has(p.postId));
          const selectedCount = selectedPosts.length;
          const unschedulableIds = selectedPosts
            .filter((p) => mayUnschedule({ status: toBulkPostStatus(p.status) }))
            .map((p) => p.postId);
          const cancellableIds = selectedPosts
            .filter((p) => mayCancel({ status: toBulkPostStatus(p.status) }))
            .map((p) => p.postId);
          const deletableIds = selectedPosts
            .filter((p) => p.status === "draft" || p.status === "cancelled")
            .map((p) => p.postId);

          const inspected =
            model.inspectedPostId !== null
              ? (items.find((p) => p.postId === model.inspectedPostId) ?? null)
              : null;

          // Each group's name and state icon; `listGroupsOf` holds their order.
          const groupLooks: Readonly<
            Record<
              ReturnType<typeof listGroupsOf>[number]["key"],
              { readonly title: string; readonly tone: StatusTone }
            >
          > = {
            attention: { title: tr.t("Lists.attention"), tone: "destructive" },
            cancelled: { title: tr.t("Posts.status", { status: "cancelled" }), tone: "neutral" },
            draft: { title: tr.t("Posts.List.view", { view: "drafts" }), tone: "neutral" },
            pendingApproval: {
              title: tr.t("Posts.List.view", { view: "approval" }),
              tone: "warning",
            },
            published: { title: tr.t("Posts.outcome", { outcome: "published" }), tone: "success" },
            scheduled: { title: tr.t("Posts.List.view", { view: "scheduled" }), tone: "brand" },
          };

          const groups = listGroupsOf(grouped)
            .filter((group) => group.rows.length > 0)
            .map((group) => ({ ...group, ...groupLooks[group.key] }));
          const renderPostRow = (post: (typeof items)[number]) => {
            const platforms = [
              ...new Set(
                post.socialAccountIds
                  .map((id) => accountsById.get(id)?.platform)
                  .filter((p): p is string => p !== undefined),
              ),
            ];
            const timeLabel = formatPostTime(post.scheduledAt ?? post.createdAt, h.props.locale);
            const bulkStatus = toBulkPostStatus(post.status);
            const active = model.selection.activeKey === post.postId;
            // The list's one tab stop: the active row, or the first row
            // shown while none is.
            const tabStop = post.postId === tabStopKey;
            // The post's own actions are the ones its page's ⋯ menu offers
            // (pages/posts/post-actions.ts), after the row's Open and Select.
            const rowMenuItems: MenuItemEntry[] = [
              { label: tr.t("Posts.Import.openPost"), value: "open" },
              { label: tr.t("Posts.Selection.toggleKey"), value: "select" },
              ...postActionItems(
                tr,
                {
                  cancel: mayCancel({ status: bulkStatus }),
                  discard: post.status === "draft" || post.status === "cancelled",
                  duplicate: mayDuplicate(["post:read", "post:create"]),
                  publishNow: false,
                  unschedule: mayUnschedule({ status: bulkStatus }),
                },
                { afterOtherRows: true },
              ),
            ];

            return uiContextMenu(h, {
              ...(model.confirmFromRow === post.postId ? { finalFocusFor: bulkConfirmId } : {}),
              items: rowMenuItems,
              key: `post-ctx-${post.postId}`,
              onClose: () => PostsListMsg.ClosedContextMenu(),
              onOpen: () => PostsListMsg.OpenedContextMenu({ postId: post.postId }),
              onSelect: (action) =>
                PostsListMsg.ContextAction({
                  action,
                  keys: visibleKeys,
                  postId: post.postId,
                }),
              open: model.contextMenuPostId === post.postId,
              // The option itself is the menu's target: no element sits
              // between the listbox and it, and it keeps the list's one
              // roving tab stop (INTERACTIONS.md, Posts List).
              row: (trigger) =>
                uiDataRow(h, {
                  active,
                  current: model.inspectedPostId === post.postId,
                  identifier: shortPostCode(post.postId),
                  leading:
                    platforms.length > 0
                      ? h.span
                          .class("inline-flex shrink-0 items-center gap-1")
                          .children(
                            ...platforms
                              .slice(0, 3)
                              .map((platform) => platformMark(h, platform, "size-3.5 shrink-0")),
                          )
                      : undefined,
                  onOpen: PostsListMsg.InspectedPost({ postId: post.postId }),
                  onFocusIn: PostsListMsg.FocusedRow({ postId: post.postId }),
                  onFocusOut: PostsListMsg.BlurredRow({ postId: post.postId }),
                  onPointerHover: PostsListMsg.HoveredRow({ postId: post.postId }),
                  onToggleSelect: PostsListMsg.ToggledPostSelected({
                    keys: visibleKeys,
                    postId: post.postId,
                  }),
                  ref: PostRow.at(post.postId),
                  rowKey: post.postId,
                  selectable: true,
                  selected: model.selection.selectedKeys.includes(post.postId),
                  tabStop,
                  timestamp: timeLabel,
                  title: postDisplayTitle(post),
                  tone: postStatusTone(post.status, post.result),
                  trigger,
                  trailing: [
                    post.tagIds.length > 0 && uiBadge(h, String(post.tagIds.length), "outline"),
                    post.result !== null &&
                      post.result !== "published" &&
                      uiBadge(
                        h,
                        localizedPostStatus(tr, post.status, post.result),
                        post.result === "failed"
                          ? "destructive"
                          : post.result === "unconfirmed"
                            ? "unconfirmed"
                            : "warning",
                      ),
                    h.a
                      .attr("href", localizePath(`/${ws}/posts/${post.postId}`, h.props.locale))
                      .attr("aria-label", tr.t("WorkspaceShell.pages.post"))
                      // Only the tab stop row's link is a tab stop, as its
                      // checkbox: the others are reached through their row.
                      .attr("tabindex", tabStop ? undefined : "-1")
                      .class(
                        "inline-grid size-6 place-items-center rounded-full text-ink-tertiary opacity-100 transition-opacity duration-150 sm:opacity-0 sm:group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:bg-surface-3 hover:text-foreground",
                      )
                      .children(icon(h, ExternalLink, "size-3")),
                  ],
                }),
            });
          };

          return h.div
            .attr("data-list-key", listKey)
            .class("flex min-h-0 flex-1 flex-col lg:flex-row")
            .children(
              h.div
                .attr("data-slot", "data-list-scroller")
                .class("flex min-w-0 flex-1 flex-col overflow-y-auto")
                .children(
                  uiDataList(h, {
                    ariaLabel: tr.t("Posts.List.title"),
                    modality: model.modality.modality,
                    onPointerDown: PostsListMsg.PressedPointer(),
                    onPointerMove: (x, y) => PostsListMsg.MovedPointer({ x, y }),
                    children:
                      model.groupBy === "none"
                        ? items.map(renderPostRow)
                        : groups.map((group) => {
                            const collapsed = model.collapsedGroups.includes(group.key);

                            return uiDataGroup(h, {
                              children: collapsed ? [] : group.rows.map(renderPostRow),
                              header: {
                                collapsed,
                                count: group.rows.length,
                                onToggle: PostsListMsg.ToggledGroup({
                                  group: group.key,
                                  groupKeys: group.rows.map((post) => post.postId),
                                  keys: visibleKeys,
                                }),
                                title: group.title,
                                tone: group.tone,
                              },
                              id: `posts-group-${group.key}`,
                            });
                          }),
                    multiselectable: true,
                  }),
                  value.more._tag === "Available" &&
                    h.div.class("flex justify-center p-3").children(
                      uiButton(h, {
                        className: "rounded-full",
                        disabled: h.queries.posts.waiting,
                        onPress: PostsListMsg.ClickedMore(),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Posts.List.loadMore")),
                    ),
                  selectedCount > 0 &&
                    uiSelectionBar(h, {
                      actions: h.div.class("flex flex-wrap items-center gap-1.5").children(
                        selectedCount < visibleKeys.length &&
                          uiButton(h, {
                            className: "rounded-full",
                            disabled: model.bulkBusy,
                            onPress: PostsListMsg.SelectedAllPosts({ keys: visibleKeys }),
                            size: "xs",
                            variant: "ghost",
                          }).children(tr.t("Posts.Selection.allKey")),
                        unschedulableIds.length > 0 &&
                          uiButton(h, {
                            className: "rounded-full",
                            disabled: model.bulkBusy,
                            onPress: PostsListMsg.ClickedBulkUnschedule({ ids: unschedulableIds }),
                            size: "xs",
                            variant: "outline",
                          }).children(
                            icon(h, Undo2, "size-3"),
                            tr.t("Posts.Selection.backToDraft", {
                              count: unschedulableIds.length,
                              partial: unschedulableIds.length < selectedCount ? "yes" : "no",
                              total: selectedCount,
                            }),
                          ),
                        cancellableIds.length > 0 &&
                          uiButton(h, {
                            className: "rounded-full",
                            disabled: model.bulkBusy,
                            onPress: PostsListMsg.RequestedBulkConfirm({
                              ids: cancellableIds,
                              kind: "cancel",
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(
                            tr.t("Posts.Selection.cancel", {
                              count: cancellableIds.length,
                              partial: cancellableIds.length < selectedCount ? "yes" : "no",
                              total: selectedCount,
                            }),
                          ),
                        deletableIds.length > 0 &&
                          uiButton(h, {
                            className: "rounded-full",
                            disabled: model.bulkBusy,
                            onPress: PostsListMsg.RequestedBulkConfirm({
                              ids: deletableIds,
                              kind: "delete",
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children(icon(h, Trash2, "size-3"), tr.t("Posts.Composer.discard")),
                      ),
                      clearLabel: tr.t("Lists.clear"),
                      count: selectedCount,
                      countLabel: tr.t("Posts.Selection.count", { count: selectedCount }),
                      onClear: PostsListMsg.ClearedSelection(),
                    }),
                ),
              inspected !== null &&
                uiInspectorPane(h, {
                  actions: [
                    uiLinkButton(h, {
                      className: "rounded-full",
                      href: localizePath(`/${ws}/posts/${inspected.postId}`, h.props.locale),
                      size: "xs",
                      variant: "brand",
                    }).children(tr.t("Posts.Import.openPost")),
                    mayUnschedule({ status: toBulkPostStatus(inspected.status) }) &&
                      uiButton(h, {
                        className: "rounded-full",
                        disabled: model.bulkBusy,
                        onPress: PostsListMsg.ClickedBulkUnschedule({ ids: [inspected.postId] }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Posts.Composer.unschedule")),
                    (inspected.status === "draft" || inspected.status === "cancelled") &&
                      uiButton(h, {
                        className: "rounded-full",
                        disabled: model.bulkBusy,
                        onPress: PostsListMsg.RequestedBulkConfirm({
                          ids: [inspected.postId],
                          kind: "delete",
                        }),
                        size: "xs",
                        variant: "ghost",
                      }).children(icon(h, Trash2, "size-3"), tr.t("Posts.Composer.discard")),
                  ],
                  body: [
                    uiKeyValueRow(h, {
                      children: uiBadge(
                        h,
                        localizedPostStatus(tr, inspected.status, null),
                        "secondary",
                      ),
                      label: tr.t("Posts.List.status"),
                    }),
                    inspected.result !== null &&
                      uiKeyValueRow(h, {
                        children: uiBadge(
                          h,
                          tr.t("Posts.outcome", { outcome: inspected.result }),
                          "outline",
                        ),
                        label: tr.t("Posts.List.outcome"),
                      }),
                    uiKeyValueRow(h, {
                      children: h.span
                        .class("font-mono text-xs tabular-nums")
                        .children(
                          inspected.scheduledAt !== null
                            ? formatPostTime(inspected.scheduledAt, h.props.locale)
                            : tr.t("Posts.List.noTime"),
                        ),
                      label: tr.t("Posts.List.orderScheduled"),
                    }),
                    uiKeyValueRow(h, {
                      children: h.span
                        .class("font-mono text-xs tabular-nums")
                        .children(formatPostTime(inspected.createdAt, h.props.locale)),
                      label: tr.t("Posts.List.orderCreated"),
                    }),
                    uiKeyValueRow(h, {
                      children: h.span
                        .class("truncate text-xs")
                        .children(
                          inspected.socialAccountIds.length > 0
                            ? postDisplayTitle(inspected)
                            : tr.t("Posts.List.noChannel"),
                        ),
                      label: tr.t("Posts.List.channels"),
                    }),
                  ],
                  closeLabel: tr.t("Shortcuts.close"),
                  onClose: PostsListMsg.ClosedInspector(),
                  subtitle: shortPostCode(inspected.postId),
                  title: postDisplayTitle(inspected),
                }),
            );
        },
      }),
      (() => {
        const shownConfirm = model.bulkConfirm ?? model.lastBulkConfirm;

        return uiAlertDialog(h, {
          id: bulkConfirmId,
          cancelLabel:
            shownConfirm?.kind === "delete"
              ? tr.t("Posts.Composer.keepDraft")
              : tr.t("Posts.Selection.keep", { count: shownConfirm?.ids.length ?? 1 }),
          confirmLabel:
            shownConfirm?.kind === "delete"
              ? tr.t("Posts.Composer.confirmDiscard")
              : tr.t("Posts.Selection.cancelConfirm", { count: shownConfirm?.ids.length ?? 1 }),
          description:
            shownConfirm?.kind === "delete"
              ? tr.t("Posts.Composer.discardDescription")
              : tr.t("Posts.Selection.cancelDescription", {
                  count: shownConfirm?.ids.length ?? 1,
                }),
          destructive: true,
          key: "posts-bulk-confirm",
          onCancel: () => PostsListMsg.ClosedBulkConfirm(),
          onConfirm: () => PostsListMsg.ClickedConfirmBulk(),
          open: model.bulkConfirm !== null,
          title:
            shownConfirm?.kind === "delete"
              ? tr.t("Posts.Composer.discardTitle")
              : tr.t("Posts.Selection.cancelTitle", { count: shownConfirm?.ids.length ?? 1 }),
        });
      })(),
    );
  },
});

export { PostComposerPage } from "#pages/posts/composer.ts";

// A `datetime-local` value ("2031-06-02T10:30") as the wall clock it names
// in `timeZone`, read by the composer's parser (`#posts/scheduled-at.ts`):
// 30 February or 24:00 is no time, and no time is never "now".
const parseWallClock = (
  raw: string,
  timeZone: string,
): Option.Option<typeof ScheduledWallClock.Type> =>
  scheduledWhenOf(raw, timeZone).pipe(
    Option.flatMap((when) => (when._tag === "WallClock" ? Option.some(when) : Option.none())),
  );

const scheduleProblemId = "post-detail-schedule-problem";

/** The zone the post page's Schedule reads a time in: the one its popover named. */
const scheduleZoneOf = (zone: string): string => (zone === "" ? browserTimeZone() : zone);

// ---------------------------------------------------------------------------
// Post Detail Page (/posts/:postId)
// ---------------------------------------------------------------------------

// The page's own actions. Duplicate, Publish now, Back to draft, Cancel the
// post and Discard the draft are the ⋯ menu's, in the location header: they
// run in `PostActions` (pages/posts/post-actions.ts), which the page reads
// for a failure to show and retry.
/** A time a draft is scheduled for from its page: a wall clock in a named zone. */
const ScheduledWallClock = Schema.TaggedStruct("WallClock", {
  date: LocalDate,
  time: LocalTime,
  timeZone: TimeZone,
});

const PostDetailAction = Schema.Union([
  Schema.TaggedStruct("Approve", { requestId: Schema.String, subjectHash: Schema.String }),
  Schema.TaggedStruct("Edit", { text: Schema.String }),
  Schema.TaggedStruct("Reject", {
    comment: Schema.String,
    requestId: Schema.String,
    subjectHash: Schema.String,
  }),
  // The time as parsed when Schedule was pressed, zone included: a retry
  // sends the same time, never one read again on another clock.
  Schema.TaggedStruct("ScheduleAt", { when: ScheduledWallClock }),
  Schema.TaggedStruct("RetryTarget", { targetId: Schema.String }),
  Schema.TaggedStruct("ConfirmTarget", { found: Schema.Boolean, targetId: Schema.String }),
]);

const PostDetailFailure = Schema.Union([
  PublishingUI.ApprovePost.error,
  PublishingUI.ConfirmTarget.error,
  PublishingUI.EditPost.error,
  PublishingUI.RejectPost.error,
  PublishingUI.RetryTarget.error,
  PublishingUI.SchedulePost.error,
]);

const PostDetailMsg = UiSchema.TaggedEnum({
  ChangedEditText: { value: Schema.String },
  ChangedRejectComment: { value: Schema.String },
  ChangedScheduleAt: { value: Schema.String },
  ClickedApprove: { requestId: Schema.String, subjectHash: Schema.String },
  ClickedCancelEdit: {},
  ClickedConfirmTarget: { found: Schema.Boolean, targetId: Schema.String },
  ClickedReject: { requestId: Schema.String, subjectHash: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryPostAction: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRetryTarget: { targetId: Schema.String },
  ClickedSaveEdit: {},
  ClickedScheduleAt: {},
  ClickedStartEdit: { initialText: Schema.String },
  ClosedSchedule: {},
  Edited: {},
  Failed: { action: PostDetailAction, failure: PostDetailFailure },
  OpenedSchedule: {},
  SawSchedule: {},
  Scheduled: {},
  Sent: {},
  ToggledRejectForm: {},
});

/** The post's time in its properties, which takes focus once Schedule has scheduled it. */
const ScheduledRow = Html.ref("PostDetailScheduledRow", "div");

const retryPostDetailsCmd = Command.make(
  "PostDetail/RetryRead",
  { args: Schema.Struct({ postId: Schema.String }) },
  ({ postId }) => PublishingUI.Details.invalidate({ key: PostId.make(postId) }),
);

const runApprovePost = (
  postId: string,
  requestId: string,
  subjectHash: string,
  commandId?: string,
) =>
  PublishingUI.ApprovePost.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      requestId: RequestId.make(requestId),
      subjectHash,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "Approve", requestId, subjectHash }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

const runRejectPost = (
  postId: string,
  requestId: string,
  subjectHash: string,
  comment: string,
  commandId?: string,
) => {
  const trimmedComment = comment.trim();

  return PublishingUI.RejectPost.make({
    commandId,
    input: {
      ...(trimmedComment !== "" ? { comment: trimmedComment } : {}),
      postId: PostId.make(postId),
      requestId: RequestId.make(requestId),
      subjectHash,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({
          action: { _tag: "Reject", comment, requestId, subjectHash },
          failure,
        }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );
};

const runScheduleAt = (
  postId: string,
  workspaceId: string,
  when: typeof ScheduledWallClock.Type,
  commandId?: string,
) =>
  PublishingUI.SchedulePost.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      queueId: null,
      when,
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "ScheduleAt", when }, failure }),
      onSuccess: () => PostDetailMsg.Scheduled(),
    }),
  );

/** Whether a `Details` snapshot shows the post with a time it goes out at. */
const hasScheduleIn = (
  snapshot: Option.Option<{
    readonly state: Option.Option<{
      readonly _tag: string;
      readonly status?: { readonly _tag: string };
    }>;
  }>,
): boolean =>
  Option.exists(snapshot, ({ state }) =>
    Option.exists(
      state,
      (post) => post.status?._tag === "Scheduled" || post.status?._tag === "PendingApproval",
    ),
  );

const runRetryTarget = (postId: string, targetId: string, commandId?: string) =>
  PublishingUI.RetryTarget.make({
    commandId,
    input: {
      postId: PostId.make(postId),
      targetId: PostTargetId.make(targetId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "RetryTarget", targetId }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

const runConfirmTarget = (postId: string, targetId: string, found: boolean, commandId?: string) =>
  PublishingUI.ConfirmTarget.make({
    commandId,
    input: {
      found,
      permalink: null,
      platformPostId: null,
      postId: PostId.make(postId),
      targetId: PostTargetId.make(targetId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "ConfirmTarget", found, targetId }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

/** A `Details` status as the list's tone names it (a status dot's colour). */
const detailStatusTone = (status: string, result: string | null): StatusTone =>
  postStatusTone(status.charAt(0).toLowerCase() + status.slice(1), result);

export const PostDetailPage = Html.component({
  message: PostDetailMsg,
  model: Schema.Struct({
    editing: Schema.Boolean,
    editText: Schema.String,
    failedAction: Schema.NullOr(PostDetailAction),
    failure: Schema.NullOr(PostDetailFailure),
    /** Schedule scheduled the post: its time row takes focus once it shows. */
    focusScheduled: Schema.Boolean,
    rejectComment: Schema.String,
    rejectFormOpen: Schema.Boolean,
    scheduleAt: Schema.String,
    scheduleOpen: Schema.Boolean,
    /** Schedule was pressed on a time the page cannot read: nothing was sent. */
    scheduleRefused: Schema.Boolean,
    /** The zone Schedule reads the time in, named in its popover. */
    scheduleZone: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "PostDetailPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    postId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    details: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      onChange: (result) =>
        result.pipe(AsyncResult.value, hasScheduleIn) ? PostDetailMsg.SawSchedule() : undefined,
      query: PublishingUI.Details,
    },
    links: {
      args: ({ props }) => ({ key: PostId.make(props.postId) }),
      query: PublishingUI.PostLinkList,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  reads: {
    // The page tells `PostActions` while a command of its own runs, so the
    // ⋯ menu waits for it.
    actions: {
      optional: true,
      owner: PostActions,
      report: (model, props) => ({ busy: model.submitting, postId: props.postId }),
    },
  },
  restore: (model) => ({
    ...model,
    focusScheduled: false,
    scheduleOpen: false,
    submitting: false,
  }),
}).make({
  init: () => ({
    editing: false,
    editText: "",
    failedAction: null,
    failure: null,
    focusScheduled: false,
    rejectComment: "",
    rejectFormOpen: false,
    scheduleAt: "",
    scheduleOpen: false,
    scheduleRefused: false,
    scheduleZone: "",
    submitting: false,
  }),
  update: {
    ChangedEditText: ($, { value }) => $.evolve({ editText: value }),
    ChangedRejectComment: ($, { value }) => $.evolve({ rejectComment: value }),
    ChangedScheduleAt: ($, { value }) => $.evolve({ scheduleAt: value, scheduleRefused: false }),
    ClickedApprove: ($, { requestId, subjectHash }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            runApprovePost($.props.postId, requestId, subjectHash),
          ),
    ClickedCancelEdit: ($) => $.evolve({ editText: "", editing: false }),
    ClickedConfirmTarget: ($, { found, targetId }) =>
      $.evolve({ failedAction: null, failure: null, submitting: true }).run(
        runConfirmTarget($.props.postId, targetId, found),
      ),
    ClickedReject: ($, { requestId, subjectHash }) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            failedAction: null,
            failure: null,
            rejectFormOpen: false,
            submitting: true,
          }).run(runRejectPost($.props.postId, requestId, subjectHash, $.model.rejectComment)),
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.failedAction;

      if (action === null || $.model.submitting) {
        return $.model;
      }

      const retrying = $.evolve({ failedAction: null, failure: null, submitting: true });

      switch (action._tag) {
        case "Approve": {
          return retrying.run(
            runApprovePost($.props.postId, action.requestId, action.subjectHash, commandId),
          );
        }

        case "Reject": {
          return retrying.run(
            runRejectPost(
              $.props.postId,
              action.requestId,
              action.subjectHash,
              action.comment,
              commandId,
            ),
          );
        }

        case "ScheduleAt": {
          return retrying.run(
            runScheduleAt($.props.postId, $.props.workspaceId, action.when, commandId),
          );
        }

        case "RetryTarget": {
          return retrying.run(runRetryTarget($.props.postId, action.targetId, commandId));
        }

        case "ConfirmTarget": {
          return retrying.run(
            runConfirmTarget($.props.postId, action.targetId, action.found, commandId),
          );
        }

        case "Edit": {
          const loaded = Option.flatMap(AsyncResult.value($.queries.details), ({ state }) =>
            Option.filter(state, (p) => p._tag === "Created"),
          );

          if (Option.isNone(loaded)) {
            return $.model;
          }

          const post = loaded.value;
          const nextParts = post.content.parts.map((part, index) =>
            index === 0 ? { ...part, text: action.text } : part,
          );

          return retrying.run(
            PublishingUI.EditPost.make({
              commandId,
              input: {
                content: { ...post.content, parts: nextParts },
                postId: PostId.make($.props.postId),
                targets: post.targets.map((t) => ({
                  ...(t.options !== undefined ? { options: t.options } : {}),
                  socialAccountId: t.socialAccountId,
                  targetId: t.targetId,
                })),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => PostDetailMsg.Failed({ action, failure }),
                onSuccess: () => PostDetailMsg.Edited(),
              }),
            ),
          );
        }
      }
    },
    ClickedRetryPostAction: ($, { commandId }) =>
      $.send(PostActions, PostActionsMsg.RetriedAction({ commandId, postId: $.props.postId })),
    ClickedRetryRead: ($) =>
      $.run(retryPostDetailsCmd.make({ postId: $.props.postId }).pipe(Command.asNoop)),
    ClickedRetryTarget: ($, { targetId }) =>
      $.evolve({ failedAction: null, failure: null, submitting: true }).run(
        runRetryTarget($.props.postId, targetId),
      ),
    ClickedSaveEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const loaded = Option.flatMap(AsyncResult.value($.queries.details), ({ state }) =>
        Option.filter(state, (p) => p._tag === "Created"),
      );

      if (Option.isNone(loaded)) {
        return $.model;
      }

      const post = loaded.value;
      const text = $.model.editText;
      const nextParts = post.content.parts.map((part, index) =>
        index === 0 ? { ...part, text } : part,
      );

      return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
        PublishingUI.EditPost.make({
          input: {
            content: { ...post.content, parts: nextParts },
            postId: PostId.make($.props.postId),
            targets: post.targets.map((t) => ({
              ...(t.options !== undefined ? { options: t.options } : {}),
              socialAccountId: t.socialAccountId,
              targetId: t.targetId,
            })),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) =>
              PostDetailMsg.Failed({ action: { _tag: "Edit", text }, failure }),
            onSuccess: () => PostDetailMsg.Edited(),
          }),
        ),
      );
    },
    ClickedScheduleAt: ($) => {
      const when = parseWallClock($.model.scheduleAt, scheduleZoneOf($.model.scheduleZone));

      // A time the page cannot read is refused before anything is sent: it
      // never turns into sending now, and the time stays in its field.
      if (Option.isNone(when)) {
        return $.evolve({ scheduleRefused: true });
      }

      return $.model.submitting
        ? $.model
        : $.evolve({
            failedAction: null,
            failure: null,
            scheduleOpen: false,
            submitting: true,
          }).run(runScheduleAt($.props.postId, $.props.workspaceId, when.value));
    },
    ClickedStartEdit: ($, { initialText }) => $.evolve({ editText: initialText, editing: true }),
    ClosedSchedule: ($) => $.evolve({ scheduleOpen: false }),
    Edited: ($) =>
      $.evolve({
        editText: "",
        editing: false,
        failedAction: null,
        failure: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `post-edited-${$.props.postId}`,
          title: createTranslator($.props.locale).t("Posts.Composer.saved"),
          type: "success",
        }).pipe(Command.asNoop),
      ),
    Failed: ($, { action, failure }) =>
      failure._tag === "TimedOut"
        ? $.evolve({
            editing: false,
            failedAction: null,
            failure: null,
            submitting: false,
          })
        : $.evolve({ failedAction: action, failure, submitting: false }),
    // The zone is read as the popover opens, so the zone it names is the
    // one Schedule sends.
    OpenedSchedule: ($) => $.evolve({ scheduleOpen: true, scheduleZone: browserTimeZone() }),
    SawSchedule: ($) =>
      $.model.focusScheduled
        ? $.evolve({ focusScheduled: false }).run(
            HtmlCommand.focus(ScheduledRow, (found) => found).pipe(Command.asNoop),
          )
        : $.model,
    // The "Not scheduled" button that had focus gives way to the post's
    // time: focus goes to that row, now if the page shows it already, or
    // as soon as it does.
    Scheduled: ($) => {
      const settled = $.evolve({
        failedAction: null,
        failure: null,
        submitting: false,
      });

      return $.queries.details.pipe(AsyncResult.value, hasScheduleIn)
        ? settled.run(HtmlCommand.focus(ScheduledRow, (found) => found).pipe(Command.asNoop))
        : settled.evolve({ focusScheduled: true });
    },
    Sent: ($) =>
      $.evolve({
        failedAction: null,
        failure: null,
        rejectComment: "",
        rejectFormOpen: false,
        submitting: false,
      }),
    ToggledRejectForm: ($) => $.evolve({ rejectFormOpen: !$.model.rejectFormOpen }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const snapshot = AsyncResult.value(h.queries.details);
    const readFailure = readFailureOf(h.queries.details);
    const actions = h.reads.actions;
    const mine = actions !== undefined && actions.postId === h.props.postId;
    const menuFailure = mine ? actions.failure : null;
    // Only this post's action in flight holds this page's buttons.
    const busy = model.submitting || (mine && actions.submitting);

    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
            readonly reconnectNeeded?: boolean;
            readonly status?: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
                readonly reconnectNeeded?: boolean;
                readonly status?: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });
    const activeLinks = Option.match(AsyncResult.value(h.queries.links), {
      onNone: () => 0,
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => 0,
          onSome: (s) => s.links.filter((entry) => (entry.closed ?? null) === null).length,
        }),
    });

    const scheduleZone = scheduleZoneOf(model.scheduleZone);
    const hasScheduleTime = Option.isSome(parseWallClock(model.scheduleAt, scheduleZone));
    const showsScheduleProblem =
      model.scheduleRefused || (model.scheduleAt.trim() !== "" && !hasScheduleTime);
    const failureAlerts = [
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => PostDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      menuFailure !== null &&
        commandFailureAlert(h, menuFailure, {
          locale: h.props.locale,
          onRetry: (commandId) => PostDetailMsg.ClickedRetryPostAction({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // A copy's refusal says why in its own words; the alert above words
      // every other action's failure.
      menuFailure !== null &&
        menuFailure._tag === "Rejected" &&
        actions?.failedAction?._tag === "Copy" &&
        h.span.class("sr-only").children(
          tr.t("Posts.Duplicate.failed", {
            reason: duplicateFailureOf(menuFailure.rejection._tag),
          }),
        ),
    ];
    const notice = (...children: View.Input<typeof PostDetailMsg.Type>[]) =>
      h.div
        .class(
          "mx-auto flex w-full max-w-(--detail-content-width) flex-col gap-3 px-4 pt-6 sm:px-6",
        )
        .children(...children);

    return Option.match(snapshot, {
      onNone: () =>
        AsyncResult.isFailure(h.queries.details)
          ? notice(
              readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            )
          : notice(uiSkeleton(h, "h-40 w-full")),
      onSome: ({ state }) => {
        const post = Option.getOrNull(state);

        if (post === null || post._tag !== "Created") {
          return notice(
            ...failureAlerts,
            uiAlert(h, {
              description: tr.t("PostDetail.errors.notFound"),
              variant: "destructive",
            }),
          );
        }

        const firstPart = post.content.parts[0];
        const status = post.status._tag;
        const result = post.status._tag === "Finished" ? post.status.result : null;
        const isDraft = status === "Draft";
        const isPendingApproval = status === "PendingApproval";
        const isScheduled = status === "Scheduled";
        const isPublishing = status === "Publishing";
        const approvalInfo = post.status._tag === "PendingApproval" ? post.status : null;
        const shapedPost = postOf(h.props.postId, post);
        const removedAll = isRemovedEverywhere(shapedPost);
        const dueNow = isDue(shapedPost, DateTime.nowUnsafe());
        const reviewable = isDraft || isScheduled || isPendingApproval;
        const scheduleLabel =
          shapedPost.schedule === null
            ? null
            : new Intl.DateTimeFormat(
                h.props.locale,
                queuedSlotFormat(shapedPost.schedule.timeZone),
              ).format(DateTime.toDateUtc(shapedPost.schedule.at));

        // The first section is named by the column's own label
        // ("Properties"), so it has no heading of its own.
        const properties = [
          uiPropertySection(
            h,
            {},
            uiPropertyRow(
              h,
              h.span
                .class("inline-grid size-3.5 shrink-0 place-items-center")
                .children(uiStatusDot(h, detailStatusTone(status, result))),
              uiPropertyValue(h, localizedPostStatus(tr, status, result)),
            ),
            isDraft
              ? uiPopover(h, {
                  content: h.div.class("flex flex-col gap-3").children(
                    h.label
                      .attr("for", "post-detail-schedule-at")
                      .class(labelClasses)
                      .children(tr.t("Posts.Composer.scheduleLegend")),
                    uiInput(h, {
                      ...scheduleBoundsOf(DateTime.nowUnsafe(), scheduleZone),
                      id: "post-detail-schedule-at",
                      invalid: showsScheduleProblem,
                      onUpdate: (value) => PostDetailMsg.ChangedScheduleAt({ value }),
                      type: "datetime-local",
                      value: model.scheduleAt,
                    }).attr(
                      "aria-describedby",
                      showsScheduleProblem
                        ? `post-detail-schedule-zone ${scheduleProblemId}`
                        : "post-detail-schedule-zone",
                    ),
                    h.p
                      .attr("id", "post-detail-schedule-zone")
                      .class("text-ui-xs leading-copy text-ink-muted")
                      .children(tr.t("PostDetail.scheduleZone", { zone: scheduleZone })),
                    showsScheduleProblem &&
                      h.p
                        .attr("id", scheduleProblemId)
                        .class("text-ui-xs leading-copy text-destructive-text")
                        .children(tr.t("Posts.Composer.invalidTime")),
                    h.div.class("flex justify-end").children(
                      uiButton(h, {
                        disabled: busy || !hasScheduleTime,
                        onPress: PostDetailMsg.ClickedScheduleAt(),
                        size: "sm",
                        variant: "brand",
                      }).children(tr.t("Posts.Composer.schedule")),
                    ),
                  ),
                  key: "post-detail-schedule",
                  onClose: () => PostDetailMsg.ClosedSchedule(),
                  onOpen: () => PostDetailMsg.OpenedSchedule(),
                  open: model.scheduleOpen,
                  trigger: [
                    icon(h, Calendar, "size-3.5 shrink-0"),
                    uiPropertyValue(h, tr.t("PostDetail.notScheduled")),
                  ],
                  triggerAriaLabel: tr.t("PostDetail.scheduledForLabel", {
                    value: tr.t("PostDetail.notScheduled"),
                  }),
                  triggerClassName: propertyButtonClass,
                })
              : scheduleLabel !== null &&
                  uiPropertyRow(
                    h,
                    icon(
                      h,
                      shapedPost.queueId !== null ? ListOrdered : Calendar,
                      "size-3.5 shrink-0",
                    ),
                    uiPropertyValue(h, scheduleLabel),
                  )
                    // Focus comes here once Schedule has scheduled the post.
                    .ref(ScheduledRow)
                    .attrs({
                      "aria-label": tr.t("PostDetail.scheduledForLabel", { value: scheduleLabel }),
                      role: "group",
                      tabindex: "-1",
                    }),
            // How many review links work; the content column's "Review
            // links" section makes and lists them.
            reviewable &&
              uiPropertyRow(
                h,
                icon(h, Link2, "size-3.5 shrink-0"),
                uiPropertyValue(h, tr.t("PostDetail.reviewLinks", { count: activeLinks })),
              ),
            removedAll &&
              uiPropertyRow(
                h,
                icon(h, Trash2, "size-3.5 shrink-0"),
                uiPropertyValue(
                  h,
                  tr.t("Posts.Live.removed", {
                    at: DateTime.toDateUtc(DateTime.nowUnsafe()),
                    platform: "",
                  }),
                ),
              ),
            dueNow &&
              h.p
                .class("px-2 text-ui-xs leading-copy text-ink-muted")
                .children(tr.t("PostDetail.going")),
            h.queries.details.waiting &&
              h.p
                .class("px-2 text-ui-xs leading-copy text-ink-muted")
                .children(tr.t("ChannelsPage.reconnecting")),
          ),
          approvalInfo !== null &&
            uiPropertySection(
              h,
              { title: tr.t("PostDetail.approval") },
              uiPropertyRow(
                h,
                h.span
                  .class("inline-grid size-3.5 shrink-0 place-items-center")
                  .children(uiStatusDot(h, "warning")),
                uiPropertyValue(h, tr.t("Posts.Composer.awaitingTitle")),
              ),
              h.div.class("flex flex-wrap items-center gap-1.5 px-2 pt-1").children(
                uiButton(h, {
                  disabled: busy,
                  onPress: PostDetailMsg.ToggledRejectForm(),
                  pressed: model.rejectFormOpen,
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Posts.List.requestChanges")),
                uiButton(h, {
                  disabled: busy,
                  onPress: PostDetailMsg.ClickedApprove({
                    requestId: approvalInfo.requestId,
                    subjectHash: approvalInfo.subjectHash,
                  }),
                  size: "xs",
                  variant: "brand",
                }).children(icon(h, Check, "size-3.5"), tr.t("Posts.List.approve")),
              ),
              model.rejectFormOpen &&
                h.div.class("flex flex-col gap-2 px-2 pt-1").children(
                  uiTextarea(h, {
                    ariaLabel: tr.t("Posts.List.requestChanges"),
                    onUpdate: (value) => PostDetailMsg.ChangedRejectComment({ value }),
                    rows: 2,
                    value: model.rejectComment,
                  }),
                  h.div.class("flex justify-end gap-1.5").children(
                    uiButton(h, {
                      onPress: PostDetailMsg.ToggledRejectForm(),
                      size: "xs",
                      variant: "ghost",
                    }).children(tr.t("Articles.editor.cancel")),
                    uiButton(h, {
                      disabled: busy,
                      onPress: PostDetailMsg.ClickedReject({
                        requestId: approvalInfo.requestId,
                        subjectHash: approvalInfo.subjectHash,
                      }),
                      size: "xs",
                      variant: "destructive",
                    }).children(tr.t("Posts.List.requestChanges")),
                  ),
                ),
            ),
          post.targets.length > 0 &&
            uiPropertySection(
              h,
              { title: tr.t("PostDetail.channels") },
              ...post.targets.map((target) => {
                const acc = accountsById.get(target.socialAccountId);

                return uiPropertyRow(
                  h,
                  acc !== undefined && platformMark(h, acc.platform, "size-3.5 shrink-0"),
                  uiPropertyValue(
                    h,
                    acc !== undefined ? channelTitle(acc) : target.socialAccountId,
                  ),
                ).key(`property-${target.targetId}`);
              }),
            ),
        ];

        const text = model.editing
          ? h.div.class("flex flex-col gap-3").children(
              uiTextarea(h, {
                ariaLabel: tr.t("PostDetail.text"),
                disabled: model.submitting,
                onUpdate: (value) => PostDetailMsg.ChangedEditText({ value }),
                rows: 5,
                value: model.editText,
              }),
              h.div.class("flex justify-end gap-1.5").children(
                uiButton(h, {
                  onPress: PostDetailMsg.ClickedCancelEdit(),
                  size: "xs",
                  variant: "ghost",
                }).children(tr.t("Articles.editor.cancel")),
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: PostDetailMsg.ClickedSaveEdit(),
                  size: "xs",
                  variant: "brand",
                }).children(tr.t("Articles.editor.save")),
              ),
            )
          : h.div.class("flex flex-col gap-6").children(
              ...post.content.parts.map((part, partIndex) =>
                h.div
                  .key(`part-${String(partIndex)}`)
                  .attr("data-slot", "post-detail-part")
                  .class("flex flex-col gap-2")
                  .children(
                    post.content.parts.length > 1 &&
                      h.span
                        .class("text-ui-xs font-medium text-ink-muted")
                        .children(tr.t("PostDetail.partText", { position: partIndex + 1 })),
                    h.p
                      .class(
                        part.text === ""
                          ? "text-regular leading-[25.5px] text-ink-muted"
                          : "text-regular leading-[25.5px] break-words whitespace-pre-wrap text-foreground",
                      )
                      .children(part.text || tr.t("PostDetail.noText")),
                    part.media.length > 0 &&
                      h.p
                        .class("text-ui-xs text-ink-muted")
                        .children(tr.t("PostDetail.media", { count: part.media.length })),
                  ),
              ),
              isDraft &&
                h.div.children(
                  uiButton(h, {
                    disabled: busy,
                    onPress: PostDetailMsg.ClickedStartEdit({
                      initialText: firstPart?.text ?? "",
                    }),
                    size: "xs",
                    variant: "ghost",
                  }).children(icon(h, Pencil, "size-3.5"), tr.t("Posts.Composer.editTitle")),
                ),
            );

        const channels =
          post.targets.length > 0 &&
          uiDetailSection(
            h,
            { slot: "post-detail-channels", title: tr.t("PostDetail.channelsTitle") },
            h.ul.class("flex flex-col").children(
              ...post.targets.map((target) => {
                const acc = accountsById.get(target.socialAccountId);
                const platform = acc?.platform ?? "unknown";
                const platformName = tr.t("ChannelsPage.platform", { platform });
                const name = acc !== undefined ? channelTitle(acc) : target.socialAccountId;
                const shapedTarget = shapedPost.targets.find((t) => t.id === target.targetId);
                const liveChanges = changesOf(target);
                const windowPassed =
                  shapedTarget !== undefined && isDetailPlatform(platform)
                    ? deletionWindowPassed(
                        shapedTarget,
                        platform,
                        DateTime.toDateUtc(DateTime.nowUnsafe()),
                      )
                    : false;
                const liveState =
                  shapedTarget !== undefined
                    ? liveStateOf(shapedTarget, liveChanges, Option.none(), windowPassed)
                    : ({ _tag: "none" } as const);

                return h.li
                  .key(target.targetId)
                  .class("flex flex-col gap-2 py-2")
                  .children(
                    h.div.class("flex min-h-7 min-w-0 items-center gap-2").children(
                      acc !== undefined && platformMark(h, acc.platform, "size-3.5 shrink-0"),
                      h.span
                        .class("min-w-0 truncate text-ui font-medium text-foreground")
                        .children(name),
                      acc !== undefined &&
                        h.span.class("shrink-0 text-ui-xs text-ink-muted").children(platformName),
                      h.span.class("ms-auto shrink-0").children(
                        uiBadge(
                          h,
                          tr.t("Posts.targetStatus", {
                            status:
                              target.status._tag.charAt(0).toLowerCase() +
                              target.status._tag.slice(1),
                          }),
                          target.status._tag === "Failed"
                            ? "destructive"
                            : target.status._tag === "Published"
                              ? "outline"
                              : "secondary",
                        ),
                      ),
                    ),
                    target.status._tag === "Published" &&
                      h.div
                        .class("flex flex-wrap items-center gap-3 ps-5.5 text-ui-xs text-ink-muted")
                        .children(
                          h.span(
                            tr.t("PostDetail.publishedAt", {
                              at: DateTime.toDateUtc(target.status.publishedAt),
                            }),
                          ),
                          isWebAddress(target.status.permalink) &&
                            h.a
                              .attrs({
                                href: target.status.permalink,
                                rel: "noopener noreferrer",
                                target: "_blank",
                              })
                              .class(
                                "inline-flex items-center gap-1 font-medium text-brand-text underline-offset-4 hover:underline",
                              )
                              .children(
                                tr.t("PostDetail.viewPost", { platform: platformName }),
                                icon(h, ExternalLink, "size-3"),
                              ),
                          liveState._tag === "removing" &&
                            uiBadge(h, tr.t("Posts.Live.removing"), "secondary"),
                          liveState._tag === "failed" &&
                            h.span.class("text-destructive-text").children(
                              tr.t("Posts.Live.failed", {
                                code: liveState.code ?? "error",
                              }),
                            ),
                        ),
                    target.status._tag === "Published" &&
                      isDetailPlatform(platform) &&
                      h.div.class("ps-5.5").children(
                        PostTargetCountsCard(h, {
                          key: `counts-${target.targetId}`,
                          props: {
                            locale: h.props.locale,
                            name,
                            paused:
                              acc?.status === "disabled"
                                ? "disabled"
                                : acc?.reconnectNeeded === true
                                  ? "refreshNeeded"
                                  : null,
                            platform,
                            publishedAtIso: DateTime.formatIso(target.status.publishedAt),
                            removed: shapedTarget?.removedAt !== null,
                            story:
                              target.options !== undefined &&
                              "format" in target.options &&
                              target.options.format === "story",
                            targetId: target.targetId,
                            timeZone: browserTimeZone(),
                          },
                        }),
                      ),
                    target.status._tag === "Failed" &&
                      h.div
                        .class("flex flex-wrap items-center justify-between gap-2 ps-5.5")
                        .children(
                          h.p.class("text-ui-xs leading-copy text-destructive-text").children(
                            tr.t("PostDetail.failed", {
                              reason: tr.t("PostDetail.result", {
                                result: target.status.reason,
                              }),
                            }),
                          ),
                          uiButton(h, {
                            disabled: busy,
                            onPress: PostDetailMsg.ClickedRetryTarget({
                              targetId: target.targetId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(tr.t("PostDetail.repost")),
                        ),
                    target.status._tag === "Unconfirmed" &&
                      h.div
                        .class("flex flex-wrap items-center justify-between gap-2 ps-5.5")
                        .children(
                          h.p.class("text-ui-xs leading-copy text-ink-muted").children(
                            tr.t("PostDetail.unconfirmed", {
                              platform: platformName,
                              reason: tr.t("PostDetail.unconfirmedReason", {
                                reason: target.status.reason,
                              }),
                            }),
                          ),
                          h.div.class("flex items-center gap-1.5").children(
                            uiButton(h, {
                              disabled: busy,
                              onPress: PostDetailMsg.ClickedConfirmTarget({
                                found: true,
                                targetId: target.targetId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("PostDetail.foundIt")),
                            uiButton(h, {
                              disabled: busy,
                              onPress: PostDetailMsg.ClickedConfirmTarget({
                                found: false,
                                targetId: target.targetId,
                              }),
                              size: "xs",
                              variant: "ghost",
                            }).children(tr.t("PostDetail.notThere")),
                          ),
                        ),
                  );
              }),
            ),
          );

        return uiDetailPage(h, {
          content: h.div.class("contents").children(
            ...failureAlerts,
            AsyncResult.isFailure(h.queries.details) &&
              readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            isPublishing && uiAlert(h, { description: tr.t("PostDetail.going") }),
            h.div
              .attr("data-slot", "post-detail-body")
              .class("border-b border-hairline pb-6")
              .children(text),
            channels,
            reviewable &&
              PostReviewSection(h, {
                key: `post-review-${h.props.postId}`,
                props: {
                  channelTexts: Object.fromEntries(
                    post.targets.map((target) => {
                      const override = firstPart?.overrides?.find(
                        (one) => one.socialAccountId === target.socialAccountId,
                      );

                      return [target.socialAccountId, override?.text ?? firstPart?.text ?? ""];
                    }),
                  ),
                  locale: h.props.locale,
                  postId: h.props.postId,
                  workspaceId: h.props.workspaceId,
                },
              }),
          ),
          properties: h.div.class("contents").children(...properties),
          propertiesLabel: tr.t("PostDetail.properties"),
        });
      },
    });
  },
});

// ---------------------------------------------------------------------------
// CSV Post Import Page (/posts/import)
// ---------------------------------------------------------------------------

const ImportPreviewRowSchema = Schema.Struct({
  detail: Schema.String,
  postId: Schema.NullOr(Schema.String),
  row: Schema.Int,
  state: Schema.Literals(["created", "refused", "unreadable", "valid"]),
});

const PostImportMsg = UiSchema.TaggedEnum({
  CheckFailed: { message: Schema.String },
  ChoseCsvFile: { file: Schema.instanceOf(File) },
  ClickedConfirmImport: {},
  ClickedDownloadSample: {},
  ClickedRetryImport: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedConfirmDialog: {},
  CsvRead: {
    csv: Schema.String,
    fileName: Schema.String,
    importKey: Schema.String,
  },
  FileRefused: {
    fileName: Schema.String,
    reason: Schema.Literals(["empty", "tooLong", "unreadable"]),
  },
  ImportAccepted: { importId: Schema.String, totalRows: Schema.Int },
  ImportFailed: { failure: PublishingUI.ImportPosts.error },
  RequestedConfirmImport: {},
});

const retryImportRosterCmd = Command.make(
  "PostImport/RetryRoster",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => SocialAccountsUI.Roster.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const formatRefusalWord = (
  tr: ReturnType<typeof createTranslator>,
  item: ImportRefusalWords,
): string => {
  switch (item.key) {
    case "Posts.Composer.errors.content": {
      return item.violations.map((v) => v._tag).join(", ");
    }

    case "Posts.Composer.errors.queueNoRoom": {
      return tr.t(item.key, { days: item.days, reason: item.reason });
    }

    case "Posts.Import.refusal.duplicate": {
      return tr.t(item.key, { hours: item.hours });
    }

    case "Posts.Import.refusal.unknownChannels":
    case "Posts.Import.refusal.unknownMedia": {
      return tr.t(item.key, { ids: item.ids });
    }

    default: {
      return tr.t(item.key);
    }
  }
};

const describeImportRow = (
  tr: ReturnType<typeof createTranslator>,
  row: ImportRowResult,
): typeof ImportPreviewRowSchema.Type => {
  if (row._tag === "valid") {
    return { detail: "", postId: null, row: row.row, state: "valid" };
  }

  if (row._tag === "created") {
    return { detail: "", postId: row.postId, row: row.row, state: "created" };
  }

  if (row._tag === "unreadable") {
    const parts = [
      ...(row.cells !== undefined
        ? [
            tr.t("Posts.Import.cell.count", {
              expected: row.cells.expected,
              found: row.cells.found,
            }),
          ]
        : []),
      ...row.problems.map((problem) => {
        const w = cellWords(problem);

        return w.key === "Posts.Import.cell.count"
          ? tr.t(w.key, { expected: w.expected, found: w.found })
          : tr.t(w.key, { column: w.column });
      }),
    ];

    return {
      detail: parts.join(" "),
      postId: null,
      row: row.row,
      state: "unreadable",
    };
  }

  const words = importRefusalWords(row.refusal);

  return {
    detail: words.map((w) => formatRefusalWord(tr, w)).join(" "),
    postId: null,
    row: row.row,
    state: "refused",
  };
};

const readCsvFileCmd = Command.make(
  "PostImport/ReadCsvFile",
  {
    args: Schema.Struct({
      file: Schema.instanceOf(File),
    }),
  },
  ({ file }) =>
    Effect.gen(function* readCsvEffect() {
      const read = yield* Effect.promise(() => readImportFile(file));

      if (read._tag === "refused") {
        return PostImportMsg.FileRefused({ fileName: file.name, reason: read.reason });
      }

      const drawImportKey = yield* NewImportKey;
      const importKey = yield* drawImportKey;

      return PostImportMsg.CsvRead({
        csv: read.csv,
        fileName: file.name,
        importKey,
      });
    }),
);

const downloadSampleCsvCmd = Command.make(
  "PostImport/DownloadSample",
  { args: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }) },
  ({ locale }) =>
    Effect.gen(function* downloadSampleEffect() {
      const now = yield* DateTime.now;
      const tr = createTranslator(locale);
      const csv = sampleCsv({
        texts: [
          tr.t("Posts.Import.sample.first"),
          tr.t("Posts.Import.sample.second"),
          tr.t("Posts.Import.sample.third"),
        ],
        timeZone: browserTimeZone(),
        year: DateTime.getPartUtc(now, "year"),
      });

      yield* HtmlFiles.download(
        new File([csv], tr.t("Posts.Import.help.sampleName"), {
          type: "text/csv;charset=utf-8",
        }),
      ).pipe(Effect.ignore);
    }),
);

const followImportProgressCmd = Command.make(
  "PostImport/FollowProgress",
  { args: Schema.Struct({ importId: Schema.String }) },
  ({ importId }) =>
    progressWhenDone(
      PublishingUI.ImportProgress.invalidate({ key: ImportId.make(importId) }).pipe(
        Effect.as(null),
      ),
      importReadEvery,
      importFollowFor,
    ).pipe(Effect.asVoid),
);

const runImportPosts = (workspaceId: string, importKey: string, csv: string, commandId?: string) =>
  PublishingUI.ImportPosts.make({
    commandId,
    input: {
      csv,
      importKey,
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostImportMsg.ImportFailed({ failure }),
      onSuccess: ({ reply }) =>
        PostImportMsg.ImportAccepted({
          importId: reply.importId,
          totalRows: reply.rows,
        }),
    }),
  );

export const PostImportPage = Html.component({
  message: PostImportMsg,
  model: Schema.Struct({
    activeImportId: Schema.NullOr(Schema.String),
    checkedCsv: Schema.NullOr(Schema.String),
    checkedKey: Schema.NullOr(Schema.String),
    checkError: Schema.NullOr(Schema.String),
    confirmOpen: Schema.Boolean,
    fileName: Schema.NullOr(Schema.String),
    fileRefusal: Schema.NullOr(Schema.Literals(["empty", "tooLong", "unreadable"])),
    importFailure: Schema.NullOr(PublishingUI.ImportPosts.error),
    importing: Schema.Boolean,
    readingFile: Schema.Boolean,
  }),
  name: "PostImportPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    check: {
      args: ({ model, props }) =>
        model.checkedCsv === null || model.checkedKey === null
          ? undefined
          : {
              input: {
                csv: model.checkedCsv,
                importKey: model.checkedKey,
                workspaceId: WorkspaceId.make(props.workspaceId),
              },
            },
      query: PublishingUI.CheckImport,
    },
    progress: {
      args: ({ model }) =>
        model.activeImportId === null ? undefined : { key: ImportId.make(model.activeImportId) },
      query: PublishingUI.ImportProgress,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({
    activeImportId: null,
    checkedCsv: null,
    checkedKey: null,
    checkError: null,
    confirmOpen: false,
    fileName: null,
    fileRefusal: null,
    importFailure: null,
    importing: false,
    readingFile: false,
  }),
  update: {
    CheckFailed: ($, { message }) =>
      $.evolve({
        checkError: message,
        readingFile: false,
      }),
    ChoseCsvFile: ($, { file }) =>
      $.model.importing
        ? $.model
        : $.evolve({
            activeImportId: null,
            checkError: null,
            checkedCsv: null,
            checkedKey: null,
            fileName: file.name,
            fileRefusal: null,
            importFailure: null,
            readingFile: true,
          }).run(readCsvFileCmd.make({ file })),
    ClickedConfirmImport: ($) => {
      if ($.model.importing || $.model.checkedCsv === null || $.model.checkedKey === null) {
        return $.evolve({ confirmOpen: false });
      }

      return $.evolve({
        confirmOpen: false,
        importFailure: null,
        importing: true,
      }).run(runImportPosts($.props.workspaceId, $.model.checkedKey, $.model.checkedCsv));
    },
    ClickedDownloadSample: ($) =>
      $.run(downloadSampleCsvCmd.make({ locale: $.props.locale }).pipe(Command.asNoop)),
    ClickedRetryImport: ($, { commandId }) => {
      if ($.model.importing || $.model.checkedCsv === null || $.model.checkedKey === null) {
        return $.model;
      }

      return $.evolve({ importFailure: null, importing: true }).run(
        runImportPosts($.props.workspaceId, $.model.checkedKey, $.model.checkedCsv, commandId),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryImportRosterCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClosedConfirmDialog: ($) => $.evolve({ confirmOpen: false }),
    CsvRead: ($, { csv, fileName, importKey }) =>
      $.evolve({
        activeImportId: null,
        checkError: null,
        checkedCsv: csv,
        checkedKey: importKey,
        fileName,
        fileRefusal: null,
        importFailure: null,
        readingFile: false,
      }),
    FileRefused: ($, { fileName, reason }) =>
      $.evolve({
        fileName,
        fileRefusal: reason,
        readingFile: false,
      }),
    ImportAccepted: ($, { importId }) =>
      $.evolve({
        activeImportId: importId,
        importFailure: null,
        importing: false,
      }).run(followImportProgressCmd.make({ importId }).pipe(Command.asNoop)),
    ImportFailed: ($, { failure }) => {
      if (failure._tag === "TimedOut") {
        return $.evolve({
          importFailure: null,
          importing: false,
        });
      }

      return $.evolve({
        importFailure: failure,
        importing: false,
      });
    },
    RequestedConfirmImport: ($) => $.evolve({ confirmOpen: true }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const snapshot = AsyncResult.value(h.queries.roster);

    const liveProgress = Option.flatMap(AsyncResult.value(h.queries.progress), ({ state }) =>
      Option.filter(state, (p) => p._tag === "Accepted"),
    );

    const progressOutcome = Option.map(liveProgress, (accepted) => {
      const converted = importResultOf(accepted);

      return {
        accepted,
        converted,
      };
    });

    const checking = model.readingFile || (model.checkedCsv !== null && h.queries.check.waiting);
    const rawCheckedResult = Option.map(AsyncResult.value(h.queries.check), (response) =>
      checkResultOf(response.rows),
    );
    const checkedRows = Option.match(rawCheckedResult, {
      onNone: () => [] as readonly (typeof ImportPreviewRowSchema.Type)[],
      onSome: (result) => result.rows.map((row) => describeImportRow(tr, row)),
    });
    const validCount = checkedRows.filter((r) => r.state === "valid").length;
    const checkFailureOpt = AsyncResult.error(h.queries.check);
    const unreadableInfo = Option.match(checkFailureOpt, {
      onNone: () => null,
      onSome: (failure) =>
        failure._tag === "Rejected" && failure.rejection._tag === "ImportUnreadable"
          ? failure.rejection.fault
          : null,
    });
    const queryCheckError = Option.match(checkFailureOpt, {
      onNone: () => null,
      onSome: (failure) => {
        if (failure._tag === "Rejected" && failure.rejection._tag === "ImportUnreadable") {
          return null;
        }

        const reason =
          failure._tag === "Rejected" && failure.rejection._tag === "MissingPermission"
            ? "forbidden"
            : "unknown";

        return tr.t("Posts.Import.failed", { reason });
      },
    });
    const displayCheckError = model.checkError ?? queryCheckError;

    // Derive canonical state-machine view via `#posts/import-state.ts`.
    let importState: ImportState = idleImport;

    if (model.fileRefusal !== null) {
      importState = nextImport(importState, {
        _tag: "chosen",
        file: { _tag: "refused", reason: model.fileRefusal },
      });
    } else if (model.checkedCsv !== null) {
      importState = nextImport(importState, {
        _tag: "chosen",
        file: { _tag: "read", csv: model.checkedCsv },
      });

      if (unreadableInfo !== null) {
        importState = nextImport(importState, {
          _tag: "unreadable",
          column: unreadableInfo.column,
          problem: unreadableInfo.problem,
        });
      } else if (Option.isSome(rawCheckedResult) && model.checkedKey !== null) {
        importState = nextImport(importState, {
          _tag: "checked",
          key: model.checkedKey,
          result: rawCheckedResult.value,
        });

        if (model.importing || model.activeImportId !== null) {
          importState = nextImport(importState, { _tag: "confirmed" });
        }
      }
    }

    const importBusy = model.readingFile || checking || isBusy(importState);
    const allValid = canImport(importState);
    const invalidCount = checkedRows.length - validCount;

    return h.div
      .class("mx-auto flex w-full max-w-160 flex-col gap-5 px-4 py-6 sm:px-6 sm:py-10")
      .children(
        Option.match(snapshot, {
          onNone: () =>
            AsyncResult.isFailure(h.queries.roster)
              ? readFailureAlert(h, readFailureOf(h.queries.roster), {
                  fallbackKey: "ChannelsPage.loadFailed",
                  locale: h.props.locale,
                  onRetry: PostImportMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: ws,
                })
              : uiSkeleton(h, "h-24 w-full"),
          onSome: ({ state }) => {
            const accounts = Option.match(state, {
              onNone: () => [],
              onSome: (s) =>
                Object.entries(s.accounts).map(([socialAccountId, info]) => ({
                  ...info,
                  socialAccountId,
                })),
            });

            if (accounts.length === 0) {
              return uiAlert(h, {
                description: tr.t("Posts.Import.channels.none"),
              });
            }

            return h.div.class("flex flex-col gap-5").children(
              h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                h.p.class("text-ui text-ink-muted").children(tr.t("Posts.Import.fileHint")),
                uiButton(h, {
                  className: "rounded-full",
                  onPress: PostImportMsg.ClickedDownloadSample(),
                  size: "xs",
                  variant: "outline",
                }).children(icon(h, Download, "size-3"), tr.t("Posts.Import.help.sample")),
              ),
              uiFileDrop(h, {
                accept: [".csv", "text/csv"],
                description: tr.t("Posts.Import.help.intro", {
                  length: maxImportLength,
                  rows: maxImportRows,
                }),
                disabled: importBusy,
                key: "posts-import-csv-drop",
                label: tr.t("Posts.Import.file"),
                multiple: false,
                onPick: (files) => {
                  const chosen = files[0];

                  return chosen !== undefined
                    ? PostImportMsg.ChoseCsvFile({ file: chosen })
                    : PostImportMsg.CheckFailed({
                        message: tr.t("Posts.Import.fileRefused", {
                          length: maxImportLength,
                          reason: "empty",
                        }),
                      });
                },
              }),
              h.div.class("flex items-center gap-2").children(
                uiFileInput(h, {
                  accept: ".csv,text/csv",
                  ariaLabel: tr.t("Posts.Import.file"),
                  visible: true,
                }).on("change", ({ files }) => {
                  const chosen = files[0];

                  return chosen !== undefined
                    ? PostImportMsg.ChoseCsvFile({ file: chosen })
                    : PostImportMsg.CheckFailed({
                        message: tr.t("Posts.Import.fileRefused", {
                          length: maxImportLength,
                          reason: "empty",
                        }),
                      });
                }),
              ),
              model.fileName !== null &&
                h.p
                  .class("text-ui-xs text-ink-muted")
                  .children(tr.t("Posts.Import.chosenFile", { name: model.fileName })),
              checking &&
                h.div
                  .class("flex items-center gap-2 text-ui-xs text-ink-muted")
                  .children(tr.t("Posts.Import.checking")),
              model.fileRefusal !== null &&
                uiAlert(h, {
                  description: tr.t("Posts.Import.fileRefused", {
                    length: maxImportLength,
                    reason: model.fileRefusal,
                  }),
                  variant: "destructive",
                }),
              unreadableInfo !== null &&
                (() => {
                  const w = unreadableWords(unreadableInfo.problem, unreadableInfo.column);

                  return uiAlert(h, {
                    description: tr.t(w.key, {
                      column: w.column,
                      named: w.named,
                      rows: maxImportRows,
                    }),
                    title: tr.t("Posts.Import.unreadableTitle"),
                    variant: "destructive",
                  });
                })(),
              displayCheckError !== null &&
                uiAlert(h, {
                  description: displayCheckError,
                  variant: "destructive",
                }),
              model.importFailure !== null &&
                commandFailureAlert(h, model.importFailure, {
                  locale: h.props.locale,
                  onRetry: (commandId) => PostImportMsg.ClickedRetryImport({ commandId }),
                  tr,
                  workspaceId: ws,
                }),
              // Live ImportProgress view once submitted
              Option.match(progressOutcome, {
                onNone: () =>
                  model.activeImportId !== null
                    ? h.div
                        .class(
                          "rounded-card border border-hairline bg-card flex flex-col gap-2 p-4",
                        )
                        .children(
                          h.p
                            .class("text-ui-xs text-ink-muted")
                            .children(tr.t("Posts.Import.importing")),
                          uiSkeleton(h, "h-16 w-full"),
                        )
                    : null,
                onSome: ({ accepted, converted }) => {
                  if (converted === "forbidden") {
                    return uiAlert(h, {
                      description: tr.t("Posts.Import.failed", { reason: "forbidden" }),
                      variant: "destructive",
                    });
                  }

                  const progressRows = converted.rows.map((r) => describeImportRow(tr, r));
                  const refusedCount = refusedMeanwhile(converted.rows).length;

                  return h.div.class("flex flex-col gap-3").children(
                    accepted.done
                      ? uiAlert(h, {
                          description:
                            refusedCount === 0
                              ? tr.t("Posts.Import.done", { before: 0, made: converted.created })
                              : converted.created > 0
                                ? tr.t("Posts.Import.meanwhile", {
                                    created: converted.created,
                                    refused: refusedCount,
                                  })
                                : tr.t("Posts.Import.noneMade", { refused: refusedCount }),
                          variant: refusedCount > 0 ? "destructive" : "default",
                        })
                      : uiAlert(h, {
                          description: `${tr.t("Posts.Import.importing")} (${String(accepted.outcomes.length)}/${String(accepted.rows)})`,
                        }),
                    progressRows.length > 0 &&
                      uiTable(
                        h,
                        {},
                        uiTableHeader(
                          h,
                          uiTableRow(
                            h,
                            undefined,
                            uiTableHead(h, undefined, tr.t("Posts.Import.row")),
                            uiTableHead(h, undefined, tr.t("Posts.Import.result")),
                            uiTableHead(h, undefined, tr.t("Posts.Import.detail")),
                          ),
                        ),
                        uiTableBody(
                          h,
                          ...progressRows.map((row) =>
                            uiTableRow(
                              h,
                              undefined,
                              uiTableCell(
                                h,
                                undefined,
                                tr.t("Posts.Import.rowNumber", { row: row.row }),
                              ),
                              uiTableCell(
                                h,
                                undefined,
                                uiBadge(
                                  h,
                                  tr.t("Posts.Import.rowState", { state: row.state }),
                                  row.state === "created" ? "outline" : "destructive",
                                ),
                              ),
                              uiTableCell(
                                h,
                                undefined,
                                row.postId !== null
                                  ? uiLinkButton(h, {
                                      className: "rounded-full",
                                      href: localizePath(
                                        `/${ws}/posts/${row.postId}`,
                                        h.props.locale,
                                      ),
                                      size: "xs",
                                      variant: "outline",
                                    }).children(tr.t("Posts.Import.openPost"))
                                  : row.detail,
                              ),
                            ).key(`prog-${String(row.row)}`),
                          ),
                        ),
                      ),
                    accepted.done &&
                      h.div.class("flex justify-end").children(
                        uiLinkButton(h, {
                          className: "rounded-full",
                          href: localizePath(`/${ws}/posts`, h.props.locale),
                          size: "xs",
                          variant: "brand",
                        }).children(tr.t("Posts.Import.allPosts")),
                      ),
                  );
                },
              }),
              // CheckImport dry-run preview table (before submitting)
              model.activeImportId === null &&
                model.checkedCsv !== null &&
                h.queries.check.pipe(AsyncResult.value, Option.isSome) &&
                h.div.class("flex flex-col gap-3").children(
                  checkedRows.length === 0
                    ? uiAlert(h, { description: tr.t("Posts.Import.noRows") })
                    : uiAlert(h, {
                        description: allValid
                          ? tr.t("Posts.Import.allValid", { count: checkedRows.length })
                          : tr.t("Posts.Import.someRefused", { count: invalidCount }),
                        variant: allValid ? "default" : "destructive",
                      }),
                  checkedRows.length > 0 &&
                    uiTable(
                      h,
                      {},
                      uiTableHeader(
                        h,
                        uiTableRow(
                          h,
                          undefined,
                          uiTableHead(h, undefined, tr.t("Posts.Import.row")),
                          uiTableHead(h, undefined, tr.t("Posts.Import.result")),
                          uiTableHead(h, undefined, tr.t("Posts.Import.detail")),
                        ),
                      ),
                      uiTableBody(
                        h,
                        ...checkedRows.map((row) =>
                          uiTableRow(
                            h,
                            undefined,
                            uiTableCell(
                              h,
                              undefined,
                              tr.t("Posts.Import.rowNumber", { row: row.row }),
                            ),
                            uiTableCell(
                              h,
                              undefined,
                              uiBadge(
                                h,
                                tr.t("Posts.Import.rowState", { state: row.state }),
                                row.state === "valid" ? "outline" : "destructive",
                              ),
                            ),
                            uiTableCell(h, undefined, row.detail),
                          ).key(`chk-${String(row.row)}`),
                        ),
                      ),
                    ),
                  allValid &&
                    h.div.class("flex justify-end").children(
                      uiButton(h, {
                        className: "rounded-full",
                        disabled: model.importing,
                        onPress: PostImportMsg.RequestedConfirmImport(),
                        size: "sm",
                        variant: "brand",
                      }).children(
                        model.importing
                          ? tr.t("Posts.Import.importing")
                          : tr.t("Posts.Import.import", { count: checkedRows.length }),
                      ),
                    ),
                ),
              // Workspace channels reference list for CSV social_accounts column
              h.section.class("flex flex-col gap-2 pt-2").children(
                h.h3
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("Posts.Import.channels.title")),
                uiListFrame(
                  h,
                  ...accounts.map((acc) =>
                    h.div
                      .key(acc.socialAccountId)
                      .class("flex items-center justify-between gap-2 px-4 py-2.5 text-ui-xs")
                      .children(
                        h.span
                          .class("inline-flex items-center gap-2 font-medium text-foreground")
                          .children(
                            platformMark(h, acc.platform, "size-3.5 shrink-0"),
                            channelTitle(acc),
                          ),
                        h.code
                          .class("font-mono text-ui-xs text-ink-tertiary select-all")
                          .children(acc.socialAccountId),
                      ),
                  ),
                ),
              ),
            );
          },
        }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Posts.Import.confirmCancel"),
          confirmLabel: tr.t("Posts.Import.confirmSubmit"),
          description: tr.t("Posts.Import.confirmDescription", { count: checkedRows.length }),
          key: "posts-import-confirm",
          onCancel: () => PostImportMsg.ClosedConfirmDialog(),
          onConfirm: () => PostImportMsg.ClickedConfirmImport(),
          open: model.confirmOpen,
          title: tr.t("Posts.Import.confirmTitle"),
        }),
      );
  },
});
