import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlFiles, HtmlSubscription } from "effect/ui/html";
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  List,
  Pencil,
  PenSquare,
  Plus,
  Send,
  Trash2,
  Undo2,
  X,
} from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { ImportId } from "peal-domain-publishing/Import/Import.id";
import { maxImportRows } from "peal-domain-publishing/Import/Rows";
import { Listed, Result as PostResultSchema } from "peal-domain-publishing/Post/PostIndex";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import {
  clearSelection,
  extendSelection,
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
import { uiAlertDialog, uiContextMenu } from "peal-ui/effect/overlays";
import type { MenuEntry } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiFileDrop,
  uiFileInput,
  uiFilterChip,
  uiInput,
  uiKeyValueRow,
  uiLinkButton,
  uiListFrame,
  uiSelectionBar,
  uiSkeleton,
  uiStatusDot,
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
import { uiDataGroupHeader, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import { uiInspectorPane } from "peal-ui/effect/workspace/split-pane";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { PublishingUI, SocialAccountsUI, UploadMediaFileCommand } from "#api/domain-ui.ts";
import { AllocateIdCommand, NewEntitySuffix } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { mayCancel, mayUnschedule } from "#posts/bulk.ts";
import { maxImportLength, readImportFile } from "#posts/import-file.ts";
import { newImportKey } from "#posts/import-key.ts";
import { cellWords, importRefusalWords, unreadableWords } from "#posts/import-refusal.ts";
import type { ImportRefusalWords } from "#posts/import-refusal.ts";
import { checkResultOf, importResultOf } from "#posts/import-result.ts";
import type { ImportRowResult } from "#posts/import-result.ts";
import { sampleCsv } from "#posts/import-sample.ts";
import type { PostStatus } from "#posts/shapes.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";

const isSafeExternalUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"));

const browserTimeZone = (): string => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const decoded = Schema.decodeOption(TimeZone)(tz);

    return Option.isSome(decoded) ? decoded.value : "UTC";
  } catch {
    return "UTC";
  }
};

const shortPostCode = (postId: string): string => {
  const tail = postId
    .replace(/^post_/u, "")
    .slice(-4)
    .toUpperCase();

  return `POST-${tail || postId.slice(0, 4).toUpperCase()}`;
};

const toBulkPostStatus = (status: string): PostStatus => {
  switch (status) {
    case "pendingApproval":
    case "awaitingApproval": {
      return "awaitingApproval";
    }

    case "scheduled": {
      return "scheduled";
    }

    case "publishing": {
      return "publishing";
    }

    case "finished": {
      return "finished";
    }

    case "cancelled": {
      return "cancelled";
    }

    default: {
      return "draft";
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

const PostsListMsg = UiSchema.TaggedEnum({
  BulkItemSettled: {
    kind: BulkActionKind,
    ok: Schema.Boolean,
  },
  ChangedCalendarMonth: { delta: Schema.Int },
  ChangedLayout: { layout: Schema.Literals(["calendar", "list"]) },
  ChangedSearch: { value: Schema.String },
  ChangedTab: { tab: Schema.String },
  ClearedFilters: {},
  ClearedOutcomeFilter: {},
  ClearedSelection: {},
  ClearedStatusFilter: {},
  ClickedBulkUnschedule: { ids: Schema.Array(Schema.String) },
  ClickedConfirmBulk: {},
  ClickedMore: {},
  ClickedRetryLoad: {},
  ClosedBulkConfirm: {},
  ClosedContextMenu: {},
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
  HoveredRow: { postId: Schema.String },
  InspectedPost: { postId: Schema.String },
  MovedCursor: {
    direction: Schema.Literals(["next", "previous"]),
    keys: Schema.Array(Schema.String),
  },
  MovedPointer: { x: Schema.Number, y: Schema.Number },
  OpenedActivePost: { keys: Schema.Array(Schema.String) },
  OpenedContextMenu: { postId: Schema.String },
  PressedPointer: {},
  RequestedBulkConfirm: {
    ids: Schema.Array(Schema.String),
    kind: Schema.Literals(["cancel", "delete"]),
  },
  SelectedAllPosts: { keys: Schema.Array(Schema.String) },
  ToggledActiveRowSelected: { keys: Schema.Array(Schema.String) },
  ToggledPostSelected: { keys: Schema.Array(Schema.String), postId: Schema.String },
});

const retryPostsListCmd = Command.make("PostsPage/RetryList", {}, () =>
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

const formatPostTime = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).format(DateTime.toDateUtc(at));

const isoDayOf = (date: Date): string =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;

const calendarDaysForMonth = (year: number, month: number): readonly Date[] => {
  const first = new Date(Date.UTC(year, month, 1));
  // Monday-first grid (0 = Monday .. 6 = Sunday)
  const leading = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, month, 1 - leading));

  return Array.from({ length: 42 }, (_, idx) => {
    const d = new Date(start.getTime());
    d.setUTCDate(start.getUTCDate() + idx);

    return d;
  });
};

const decodeListedStatus = Schema.decodeUnknownOption(Listed);
const decodeOutcomeResult = Schema.decodeUnknownOption(PostResultSchema);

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

const filterVisiblePosts = <
  T extends {
    readonly postId: string;
    readonly result: string | null;
    readonly socialAccountIds: readonly string[];
    readonly status: string;
  },
>(
  items: readonly T[],
  filter: {
    readonly outcomeFilter: string;
    readonly search: string;
    readonly statusFilter: string;
    readonly tab: string;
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
  const normalizedSearch = filter.search.trim().toLowerCase();

  if (normalizedSearch === "") {
    return byOutcome;
  }

  return byOutcome.filter((post) => {
    const label = displayTitleOf(post).toLowerCase();

    return (
      label.includes(normalizedSearch) ||
      post.postId.toLowerCase().includes(normalizedSearch) ||
      post.status.toLowerCase().includes(normalizedSearch)
    );
  });
};

const groupPostsForList = <T extends { readonly status: string }>(
  items: readonly T[],
): {
  readonly approval: readonly T[];
  readonly draft: readonly T[];
  readonly other: readonly T[];
  readonly scheduled: readonly T[];
} => ({
  approval: items.filter((p) => p.status === "pendingApproval"),
  draft: items.filter((p) => p.status === "draft"),
  other: items.filter(
    (p) =>
      p.status !== "pendingApproval" &&
      p.status !== "scheduled" &&
      p.status !== "publishing" &&
      p.status !== "draft",
  ),
  scheduled: items.filter((p) => p.status === "scheduled" || p.status === "publishing"),
});

const orderedListKeysOf = <T extends { readonly postId: string; readonly status: string }>(
  items: readonly T[],
): readonly string[] => {
  const grouped = groupPostsForList(items);

  return [...grouped.approval, ...grouped.scheduled, ...grouped.draft, ...grouped.other].map(
    (p) => p.postId,
  );
};

export const PostsPage = Html.component({
  message: PostsListMsg,
  model: Schema.Struct({
    bulkBusy: Schema.Boolean,
    bulkConfirm: Schema.NullOr(BulkConfirmSchema),
    bulkDone: Schema.Int,
    bulkFailed: Schema.Int,
    bulkPending: Schema.Int,
    calendarMonth: Schema.NullOr(Schema.Int),
    calendarYear: Schema.NullOr(Schema.Int),
    contextMenuPostId: Schema.NullOr(Schema.String),
    inspectedPostId: Schema.NullOr(Schema.String),
    layout: Schema.Literals(["calendar", "list"]),
    modality: ModalityState,
    outcomeFilter: Schema.String,
    search: Schema.String,
    selection: ListSelectionState,
    statusFilter: Schema.String,
    tab: Schema.String,
  }),
  name: "PostsPage",
  props: Schema.Struct({
    initialLayout: Schema.Literals(["calendar", "list"]),
    initialOutcome: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialQuery: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialStatus: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialTab: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    posts: {
      args: ({ model }) => {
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
  restore: (model) => ({
    ...model,
    bulkBusy: false,
    bulkConfirm: null,
    bulkDone: 0,
    bulkFailed: 0,
    bulkPending: 0,
    contextMenuPostId: null,
    modality: initialModality,
  }),
}).make({
  init: ($) => {
    const initialStatus = normalizeInitialStatus($.props.initialStatus);
    const initialOutcome = normalizeInitialOutcome($.props.initialOutcome);
    const initialTab =
      $.props.initialTab !== "all"
        ? $.props.initialTab
        : initialStatus === "draft"
          ? "drafts"
          : initialStatus === "scheduled"
            ? "scheduled"
            : initialStatus === "pendingApproval"
              ? "approvals"
              : "all";

    return {
      bulkBusy: false,
      bulkConfirm: null,
      bulkDone: 0,
      bulkFailed: 0,
      bulkPending: 0,
      calendarMonth: null,
      calendarYear: null,
      contextMenuPostId: null,
      inspectedPostId: null,
      layout: $.props.initialLayout,
      modality: initialModality,
      outcomeFilter: initialOutcome,
      search: $.props.initialQuery ?? "",
      selection: initialListSelection,
      statusFilter:
        initialTab === "all" && initialStatus !== ""
          ? initialStatus
          : initialOutcome !== "" && initialStatus === ""
            ? "finished"
            : "",
      tab: initialTab,
    };
  },
  subscriptions: ({ model, props, queries }) => {
    if (model.layout !== "list" || model.bulkConfirm !== null) {
      return [];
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
        orderedListKeysOf(filterVisiblePosts(value.items, model, postDisplayTitle)),
    });

    if (keys.length === 0) {
      return [];
    }

    const hasDismissibleState =
      model.contextMenuPostId !== null ||
      model.selection.selectedKeys.length > 0 ||
      model.inspectedPostId !== null;

    return [
      HtmlSubscription.keySequences(
        [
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
          ...(hasDismissibleState
            ? [{ key: "Escape", message: PostsListMsg.ClearedSelection() }]
            : []),
        ],
        { preventDefault: true },
      ),
    ];
  },
  update: {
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

      return $.evolve({
        bulkBusy: false,
        bulkConfirm: null,
        bulkDone: 0,
        bulkFailed: 0,
        bulkPending: 0,
        inspectedPostId: null,
        selection: initialListSelection,
      }).run(
        retryPostsListCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: `posts-bulk-${kind}-${String(done)}-${String(failed)}`,
          title,
          type: failed > 0 ? "warning" : "success",
        }).pipe(Command.asNoop),
      );
    },
    ChangedCalendarMonth: ($, { delta }) => {
      const fallback = $.queries.today.pipe(
        AsyncResult.value,
        Option.getOrElse(() => "2026-01-01"),
        calendarMonthPartsOf,
      );
      const baseYear = $.model.calendarYear ?? fallback.year;
      const baseMonth = $.model.calendarMonth ?? fallback.month;
      const next = new Date(Date.UTC(baseYear, baseMonth + delta, 1));

      return $.evolve({
        calendarMonth: next.getUTCMonth(),
        calendarYear: next.getUTCFullYear(),
      });
    },
    ChangedLayout: ($, { layout }) => $.evolve({ layout }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value, selection: initialListSelection }),
    ChangedTab: ($, { tab }) =>
      $.evolve({
        inspectedPostId: null,
        outcomeFilter: "",
        selection: initialListSelection,
        statusFilter: "",
        tab,
      }),
    ClearedFilters: ($) =>
      $.evolve({
        inspectedPostId: null,
        outcomeFilter: "",
        search: "",
        selection: initialListSelection,
        statusFilter: "",
        tab: "all",
      }),
    ClearedOutcomeFilter: ($) => $.evolve({ outcomeFilter: "", selection: initialListSelection }),
    ClearedSelection: ($) =>
      $.model.contextMenuPostId !== null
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
    ClickedRetryLoad: ($) => $.run(retryPostsListCmd.make().pipe(Command.asNoop)),
    ClosedBulkConfirm: ($) => $.evolve({ bulkConfirm: null }),
    ClosedContextMenu: ($) => $.evolve({ contextMenuPostId: null }),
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
        return $.evolve({
          bulkConfirm: { ids: [postId], kind: "cancel" as const },
          contextMenuPostId: null,
        });
      }

      if (action === "delete") {
        return $.evolve({
          bulkConfirm: { ids: [postId], kind: "delete" as const },
          contextMenuPostId: null,
        });
      }

      return $.evolve({ contextMenuPostId: null });
    },
    ExtendedSelection: ($, { direction, keys }) =>
      $.evolve({
        modality: onKeyboardNav,
        selection: (sel) => extendSelection(sel, keys, direction),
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
    MovedCursor: ($, { direction, keys }) =>
      $.evolve({
        modality: onKeyboardNav,
        selection: (sel) => moveCursor(sel, keys, direction),
      }),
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
    OpenedContextMenu: ($, { postId }) =>
      $.evolve({
        contextMenuPostId: postId,
        selection: (sel) => ({ ...sel, activeKey: postId }),
      }),
    PressedPointer: ($) => $.evolve({ modality: () => onPointerPress() }),
    RequestedBulkConfirm: ($, { ids, kind }) =>
      ids.length === 0 ? $.model : $.evolve({ bulkConfirm: { ids, kind } }),
    SelectedAllPosts: ($, { keys }) => $.evolve({ selection: (sel) => selectAll(sel, keys) }),
    ToggledActiveRowSelected: ($, { keys }) => {
      const targetId =
        $.model.selection.activeKey !== null && keys.includes($.model.selection.activeKey)
          ? $.model.selection.activeKey
          : (keys[0] ?? null);

      return targetId === null
        ? $.model
        : $.evolve({ selection: (sel) => toggleSelected(sel, keys, targetId) });
    },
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

    const hasSearch = model.search.trim() !== "";
    const hasExtraFilter =
      hasSearch || model.statusFilter !== "" || model.outcomeFilter !== "" || model.tab !== "all";

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          h.div
            .attrs({
              "aria-label": tr.t("Posts.List.views"),
              "data-slot": "posts-view-tabs",
              role: "tablist",
            })
            .class("inline-flex items-center gap-0.5 rounded-full bg-surface-2/70 p-0.5")
            .children(
              ...(
                [
                  { label: tr.t("Posts.List.title"), value: "all" },
                  { label: tr.t("Posts.List.view", { view: "drafts" }), value: "drafts" },
                  { label: tr.t("Posts.List.view", { view: "scheduled" }), value: "scheduled" },
                  { label: tr.t("Posts.List.view", { view: "approval" }), value: "approvals" },
                ] as const
              ).map((item) => {
                const selected = model.tab === item.value;

                return uiButton(h, {
                  className: selected
                    ? "h-6 rounded-full bg-surface-1 px-2.5 text-ui-xs font-medium text-foreground shadow-xs"
                    : "h-6 rounded-full px-2.5 text-ui-xs font-medium text-ink-tertiary hover:text-foreground",
                  onPress: PostsListMsg.ChangedTab({ tab: item.value }),
                  size: "xs",
                  variant: "ghost",
                })
                  .key(item.value)
                  .attrs({
                    "aria-selected": selected ? "true" : "false",
                    role: "tab",
                  })
                  .children(item.label);
              }),
            ),
          uiInput(h, {
            ariaLabel: tr.t("Lists.filter"),
            className: "h-7 w-44 shrink-0 rounded-full",
            onUpdate: (value) => PostsListMsg.ChangedSearch({ value }),
            placeholder: tr.t("Lists.filterPlaceholder"),
            size: "search",
            type: "search",
            value: model.search,
          }),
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
              removeAriaLabel: tr.t("Lists.remove"),
              tone: "brand",
              value: localizedPostStatus(tr, model.statusFilter, null),
            }),
          model.outcomeFilter !== "" &&
            uiFilterChip(h, {
              label: tr.t("Posts.List.outcome"),
              onRemove: PostsListMsg.ClearedOutcomeFilter(),
              removeAriaLabel: tr.t("Lists.remove"),
              tone: "brand",
              value: tr.t("Posts.outcome", { outcome: model.outcomeFilter }),
            }),
        ],
        right: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("Lists.layout"),
            items: [
              { icon: List, label: tr.t("Posts.List.layoutList"), value: "list" },
              { icon: Calendar, label: tr.t("Posts.List.layoutCalendar"), value: "calendar" },
            ],
            key: "posts-layout-toggle",
            onChange: (values) =>
              PostsListMsg.ChangedLayout({
                layout: values[0] === "calendar" ? "calendar" : "list",
              }),
            value: [model.layout],
            variant: "pill",
          }),
          uiLinkButton(h, {
            className: "h-7 rounded-full px-3 text-ui-xs",
            href: newPostHref,
            size: "xs",
            variant: "brand",
          }).children(icon(h, Plus, "size-3.5"), tr.t("Posts.List.newPost")),
        ],
      }),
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
                .class("flex flex-col gap-2 p-4")
                .children(
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                  uiSkeleton(h, "h-10 w-full"),
                ),
        onSome: (value) => {
          const items = filterVisiblePosts(value.items, model, postDisplayTitle);
          const grouped = groupPostsForList(items);
          const visibleKeys = orderedListKeysOf(items);

          if (model.layout === "calendar") {
            const todayKey = Option.getOrElse(
              AsyncResult.value(h.queries.today),
              () => "2026-01-01",
            );
            const fallbackParts = calendarMonthPartsOf(todayKey);
            const activeCalendarYear = model.calendarYear ?? fallbackParts.year;
            const activeCalendarMonth = model.calendarMonth ?? fallbackParts.month;
            const monthDate = new Date(Date.UTC(activeCalendarYear, activeCalendarMonth, 1));
            const monthTitle = new Intl.DateTimeFormat(
              h.props.locale === "fr" ? "fr-FR" : "en-US",
              {
                month: "long",
                timeZone: "UTC",
                year: "numeric",
              },
            ).format(monthDate);

            const days = calendarDaysForMonth(activeCalendarYear, activeCalendarMonth);
            const weekdayLabels = days.slice(0, 7).map((d) =>
              new Intl.DateTimeFormat(h.props.locale === "fr" ? "fr-FR" : "en-US", {
                timeZone: "UTC",
                weekday: "short",
              }).format(d),
            );

            const postsByDay = new Map<string, (typeof items)[number][]>();

            for (const post of items) {
              const targetAt = post.scheduledAt ?? post.createdAt;
              const dayKey = targetAt.pipe(DateTime.toDateUtc, isoDayOf);
              const existing = postsByDay.get(dayKey);

              if (existing !== undefined) {
                existing.push(post);
              } else {
                postsByDay.set(dayKey, [post]);
              }
            }

            return h.div
              .attr("data-slot", "posts-calendar")
              .class("flex flex-1 flex-col gap-3 p-3")
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.h2
                    .class("text-sm font-semibold capitalize text-foreground")
                    .children(monthTitle),
                  h.div.class("flex items-center gap-1").children(
                    uiButton(h, {
                      ariaLabel: tr.t("Posts.Calendar.previousMonth"),
                      onPress: PostsListMsg.ChangedCalendarMonth({ delta: -1 }),
                      size: "icon-xs",
                      variant: "outline",
                    }).children(icon(h, ChevronLeft, "size-3.5")),
                    uiButton(h, {
                      ariaLabel: tr.t("Posts.Calendar.nextMonth"),
                      onPress: PostsListMsg.ChangedCalendarMonth({ delta: 1 }),
                      size: "icon-xs",
                      variant: "outline",
                    }).children(icon(h, ChevronRight, "size-3.5")),
                  ),
                ),
                h.div
                  .class(
                    "hairline grid flex-1 grid-cols-7 gap-px overflow-hidden rounded-card bg-hairline-tertiary",
                  )
                  .children(
                    ...weekdayLabels.map((label) =>
                      h.div
                        .key(`wd-${label}`)
                        .class(
                          "bg-surface-2/60 px-2.5 py-1.5 text-ui-xs font-medium text-ink-tertiary",
                        )
                        .children(label),
                    ),
                    ...days.map((day) => {
                      const key = isoDayOf(day);
                      const inMonth = day.getUTCMonth() === activeCalendarMonth;
                      const dayPosts = postsByDay.get(key) ?? [];
                      const isToday = key === todayKey;

                      return h.div
                        .key(key)
                        .class(
                          inMonth
                            ? "group/day flex min-h-28 flex-col gap-1 bg-surface-1 p-1.5"
                            : "group/day flex min-h-28 flex-col gap-1 bg-canvas/80 p-1.5 opacity-60",
                        )
                        .children(
                          h.div.class("flex items-center justify-between gap-1").children(
                            h.span
                              .class(
                                isToday
                                  ? "inline-flex size-5 items-center justify-center rounded-full bg-brand font-mono text-xs font-semibold tabular-nums text-white"
                                  : "px-0.5 font-mono text-xs tabular-nums text-ink-tertiary",
                              )
                              .children(String(day.getUTCDate())),
                            h.a
                              .attr(
                                "href",
                                localizePath(`/${ws}/posts/new?date=${key}`, h.props.locale),
                              )
                              .attr("aria-label", `${tr.t("Posts.List.newPost")} (${key})`)
                              .class(
                                "inline-grid size-5 place-items-center rounded-md text-ink-tertiary opacity-0 transition-opacity group-hover/day:opacity-100 focus-visible:opacity-100 hover:bg-surface-3 hover:text-foreground",
                              )
                              .children(icon(h, Plus, "size-3")),
                          ),
                          ...dayPosts.slice(0, 3).map((post) =>
                            h.a
                              .key(post.postId)
                              .attr(
                                "href",
                                localizePath(`/${ws}/posts/${post.postId}`, h.props.locale),
                              )
                              .class(
                                "hairline flex items-center gap-1.5 truncate rounded-md bg-surface-2/80 px-1.5 py-0.5 text-ui-xs text-foreground transition-colors hover:bg-surface-3",
                              )
                              .children(
                                uiStatusDot(h, postStatusTone(post.status, post.result)),
                                h.span.class("truncate").children(postDisplayTitle(post)),
                              ),
                          ),
                          dayPosts.length > 3 &&
                            h.span
                              .class("px-1 font-mono text-xs tabular-nums text-ink-tertiary")
                              .children(`+${dayPosts.length - 3}`),
                        );
                    }),
                  ),
              );
          }

          if (items.length === 0) {
            return h.div.class("p-6").children(
              hasExtraFilter
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      className: "rounded-full",
                      onPress: PostsListMsg.ClearedFilters(),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("Posts.List.clearFilters")),
                    description: tr.t("Posts.List.filteredEmpty"),
                    title: tr.t("Posts.List.filteredEmptyTitle"),
                  })
                : uiEmptyState(h, {
                    action: uiLinkButton(h, {
                      className: "rounded-full",
                      href: newPostHref,
                      size: "sm",
                      variant: "brand",
                    }).children(icon(h, PenSquare, "size-3.5"), tr.t("Posts.List.newPost")),
                    description: tr.t("Posts.List.empty"),
                    title: tr.t("Posts.List.emptyTitle"),
                  }),
            );
          }

          const selectedPosts = items.filter((p) =>
            model.selection.selectedKeys.includes(p.postId),
          );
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

          const rawGroups: readonly {
            readonly key: string;
            readonly title: string;
            readonly tone: StatusTone;
            readonly rows: typeof items;
          }[] = [
            {
              key: "pendingApproval",
              rows: grouped.approval,
              title: tr.t("Posts.List.view", { view: "approval" }),
              tone: "warning",
            },
            {
              key: "scheduled",
              rows: grouped.scheduled,
              title: tr.t("Posts.List.view", { view: "scheduled" }),
              tone: "brand",
            },
            {
              key: "draft",
              rows: grouped.draft,
              title: tr.t("Posts.List.view", { view: "drafts" }),
              tone: "neutral",
            },
            {
              key: "other",
              rows: grouped.other,
              title: tr.t("Posts.outcome", { outcome: "published" }),
              tone: "success",
            },
          ];

          const groups = rawGroups.filter((g) => g.rows.length > 0);

          return h.div.class("flex min-h-0 flex-1").children(
            h.div.class("flex min-w-0 flex-1 flex-col overflow-y-auto").children(
              uiDataList(h, {
                ariaLabel: tr.t("Posts.List.title"),
                modality: model.modality.modality,
                onPointerDown: PostsListMsg.PressedPointer(),
                onPointerMove: (x, y) => PostsListMsg.MovedPointer({ x, y }),
                children: groups.flatMap((group) => [
                  uiDataGroupHeader(h, {
                    count: group.rows.length,
                    title: group.title,
                    tone: group.tone,
                  }),
                  ...group.rows.map((post) => {
                    const platforms = [
                      ...new Set(
                        post.socialAccountIds
                          .map((id) => accountsById.get(id)?.platform)
                          .filter((p): p is string => p !== undefined),
                      ),
                    ];
                    const timeLabel = formatPostTime(
                      post.scheduledAt ?? post.createdAt,
                      h.props.locale,
                    );
                    const bulkStatus = toBulkPostStatus(post.status);
                    const rowMenuItems: MenuEntry[] = [
                      { label: tr.t("Posts.Import.openPost"), value: "open" },
                      { label: tr.t("Posts.Selection.toggleKey"), value: "select" },
                      ...(mayUnschedule({ status: bulkStatus })
                        ? [
                            {
                              label: tr.t("Posts.Composer.unschedule"),
                              separatorBefore: true,
                              value: "unschedule",
                            },
                          ]
                        : []),
                      ...(mayCancel({ status: bulkStatus })
                        ? [
                            {
                              destructive: true,
                              label: tr.t("Posts.Composer.cancelPost"),
                              separatorBefore: !mayUnschedule({ status: bulkStatus }),
                              value: "cancel",
                            },
                          ]
                        : []),
                      ...(post.status === "draft" || post.status === "cancelled"
                        ? [
                            {
                              destructive: true,
                              label: tr.t("Posts.Composer.discard"),
                              value: "delete",
                            },
                          ]
                        : []),
                    ];

                    return uiContextMenu(h, {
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
                      target: uiDataRow(h, {
                        active: model.selection.activeKey === post.postId,
                        identifier: shortPostCode(post.postId),
                        leading:
                          platforms.length > 0
                            ? h.span
                                .class("inline-flex shrink-0 items-center gap-1")
                                .children(
                                  ...platforms
                                    .slice(0, 3)
                                    .map((platform) =>
                                      platformMark(h, platform, "size-3.5 shrink-0"),
                                    ),
                                )
                            : undefined,
                        onOpen: PostsListMsg.InspectedPost({ postId: post.postId }),
                        onPointerHover: PostsListMsg.HoveredRow({ postId: post.postId }),
                        onToggleSelect: PostsListMsg.ToggledPostSelected({
                          keys: visibleKeys,
                          postId: post.postId,
                        }),
                        rowKey: post.postId,
                        selectable: true,
                        selected: model.selection.selectedKeys.includes(post.postId),
                        timestamp: timeLabel,
                        title: postDisplayTitle(post),
                        tone: postStatusTone(post.status, post.result),
                        trailing: [
                          post.tagIds.length > 0 &&
                            uiBadge(h, String(post.tagIds.length), "outline"),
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
                            .attr(
                              "href",
                              localizePath(`/${ws}/posts/${post.postId}`, h.props.locale),
                            )
                            .attr("aria-label", tr.t("WorkspaceShell.pages.post"))
                            .class(
                              "inline-grid size-6 place-items-center rounded-full text-ink-tertiary opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:bg-surface-3 hover:text-foreground",
                            )
                            .children(icon(h, ExternalLink, "size-3")),
                        ],
                      }),
                    });
                  }),
                ]),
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
      uiAlertDialog(h, {
        cancelLabel:
          model.bulkConfirm?.kind === "delete"
            ? tr.t("Posts.Composer.keepDraft")
            : tr.t("Posts.Selection.keep", { count: model.bulkConfirm?.ids.length ?? 1 }),
        confirmLabel:
          model.bulkConfirm?.kind === "delete"
            ? tr.t("Posts.Composer.confirmDiscard")
            : tr.t("Posts.Selection.cancelConfirm", { count: model.bulkConfirm?.ids.length ?? 1 }),
        description:
          model.bulkConfirm?.kind === "delete"
            ? tr.t("Posts.Composer.discardDescription")
            : tr.t("Posts.Selection.cancelDescription", {
                count: model.bulkConfirm?.ids.length ?? 1,
              }),
        destructive: true,
        key: "posts-bulk-confirm",
        onCancel: () => PostsListMsg.ClosedBulkConfirm(),
        onConfirm: () => PostsListMsg.ClickedConfirmBulk(),
        open: model.bulkConfirm !== null,
        title:
          model.bulkConfirm?.kind === "delete"
            ? tr.t("Posts.Composer.discardTitle")
            : tr.t("Posts.Selection.cancelTitle", { count: model.bulkConfirm?.ids.length ?? 1 }),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Composer Page (/posts/new)
// ---------------------------------------------------------------------------

const ComposerActionKind = Schema.Literals(["draft", "publishNow", "schedule"]);

const PendingTarget = Schema.Struct({
  socialAccountId: Schema.String,
  targetId: Schema.String,
});

const PendingAttachment = Schema.Struct({
  altText: Schema.String,
  assetId: Schema.String,
});

const PendingSubmit = Schema.Struct({
  action: ComposerActionKind,
  attachments: Schema.Array(PendingAttachment),
  commandId: Schema.NullOr(Schema.String),
  postId: Schema.String,
  scheduledAt: Schema.String,
  targets: Schema.Array(PendingTarget),
  text: Schema.String,
  title: Schema.String,
});

const ComposerAttachmentSchema = Schema.Struct({
  altText: Schema.String,
  assetId: Schema.NullOr(Schema.String),
  contentType: Schema.String,
  error: Schema.NullOr(Schema.String),
  fileName: Schema.String,
  localId: Schema.String,
  status: Schema.Literals(["uploading", "ready", "failed"]),
});

const ComposerFailure = Schema.Union([PublishingUI.CreatePost.error, PublishingUI.SendPost.error]);

const ComposerMsg = UiSchema.TaggedEnum({
  Allocated: {
    action: ComposerActionKind,
    postId: Schema.String,
    targets: Schema.Array(PendingTarget),
  },
  ChangedAttachmentAlt: { localId: Schema.String, value: Schema.String },
  ChangedScheduledAt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ChoseMediaFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  ClickedPublishNow: {},
  ClickedRemoveAttachment: { localId: Schema.String },
  ClickedRetry: { commandId: Schema.String },
  ClickedSaveDraft: {},
  ClickedSchedule: {},
  Failed: { failure: ComposerFailure },
  MediaUploaded: { assetId: Schema.String, localId: Schema.String },
  MediaUploadFailed: { localId: Schema.String, message: Schema.String },
  Saved: { postId: Schema.String },
  ToggledChannel: { accountId: Schema.String, checked: Schema.Boolean },
});

const allocatePostIdsCmd = Command.make(
  "PostComposer/AllocateIds",
  {
    args: Schema.Struct({
      action: ComposerActionKind,
      channels: Schema.Array(Schema.String),
    }),
  },
  ({ action, channels }) =>
    Effect.gen(function* allocate() {
      const next = yield* NewEntitySuffix;
      const postSuffix = yield* next;
      const targets: { readonly socialAccountId: string; readonly targetId: string }[] = [];

      for (const socialAccountId of channels) {
        const suffix = yield* next;

        targets.push({ socialAccountId, targetId: `tgt_${suffix}` });
      }

      return ComposerMsg.Allocated({
        action,
        postId: `post_${postSuffix}`,
        targets,
      });
    }),
);

const parseWallClock = (raw: string) => {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/u.exec(raw.trim());

  if (match === null) {
    return Option.none();
  }

  const datePart = match[1];
  const timePart = match[2];

  if (datePart === undefined || timePart === undefined) {
    return Option.none();
  }

  const date = Schema.decodeUnknownOption(LocalDate)(datePart);
  const time = Schema.decodeUnknownOption(LocalTime)(timePart);

  if (Option.isNone(date) || Option.isNone(time)) {
    return Option.none();
  }

  return Option.some({
    _tag: "WallClock" as const,
    date: date.value,
    time: time.value,
    timeZone: TimeZone.make(browserTimeZone()),
  });
};

const normalizeInitialDate = (raw: string | null | undefined): string => {
  if (raw === null || raw === undefined) {
    return "";
  }

  const trimmed = raw.trim();

  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    return `${trimmed}T09:00`;
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(trimmed)) {
    return trimmed.slice(0, 16);
  }

  return "";
};

const pendingAttachmentsOf = (
  attachments: readonly (typeof ComposerAttachmentSchema.Type)[],
): readonly (typeof PendingAttachment.Type)[] =>
  attachments
    .filter(
      (att): att is typeof att & { readonly assetId: string } =>
        att.status === "ready" && att.assetId !== null,
    )
    .map((att) => ({
      altText: att.altText.trim(),
      assetId: att.assetId,
    }));

const combinedComposerText = (title: string, text: string): string => {
  const trimmedTitle = title.trim();

  if (trimmedTitle === "") {
    return text;
  }

  if (text.trim() === "") {
    return trimmedTitle;
  }

  return `${trimmedTitle}\n\n${text}`;
};

const contentFromSnapshot = (snapshot: {
  readonly attachments: readonly (typeof PendingAttachment.Type)[];
  readonly text: string;
  readonly title: string;
}) => {
  const media = snapshot.attachments.map((att) => MediaAssetId.make(att.assetId));
  const altTexts = snapshot.attachments
    .filter((att) => att.altText !== "")
    .map((att) => ({
      assetId: MediaAssetId.make(att.assetId),
      text: att.altText,
    }));

  return {
    parts: [
      {
        ...(altTexts.length > 0 ? { altTexts } : {}),
        delaySeconds: 0,
        media,
        text: combinedComposerText(snapshot.title, snapshot.text),
      },
    ],
  };
};

const sameChannels = (
  selectedChannels: readonly string[],
  targets: readonly (typeof PendingTarget.Type)[],
): boolean =>
  selectedChannels.length === targets.length &&
  selectedChannels.every((accountId, index) => targets[index]?.socialAccountId === accountId);

const sameAttachments = (
  current: readonly (typeof PendingAttachment.Type)[],
  pending: readonly (typeof PendingAttachment.Type)[],
): boolean =>
  current.length === pending.length &&
  current.every(
    (att, index) =>
      pending[index]?.assetId === att.assetId && pending[index]?.altText === att.altText,
  );

const sameSchedule = (action: typeof ComposerActionKind.Type, a: string, b: string): boolean => {
  if (action !== "schedule") {
    return true;
  }

  const parsedA = parseWallClock(a);
  const parsedB = parseWallClock(b);

  if (Option.isNone(parsedA) || Option.isNone(parsedB)) {
    return a === b;
  }

  return parsedA.value.date === parsedB.value.date && parsedA.value.time === parsedB.value.time;
};

const matchesPendingSubmit = (
  action: typeof ComposerActionKind.Type,
  model: {
    readonly attachments: readonly (typeof ComposerAttachmentSchema.Type)[];
    readonly scheduledAt: string;
    readonly selectedChannels: readonly string[];
    readonly text: string;
    readonly title: string;
  },
  pending: typeof PendingSubmit.Type,
): boolean =>
  pending.action === action &&
  pending.text === model.text &&
  pending.title === model.title &&
  sameChannels(model.selectedChannels, pending.targets) &&
  sameAttachments(pendingAttachmentsOf(model.attachments), pending.attachments) &&
  sameSchedule(action, model.scheduledAt, pending.scheduledAt);

const issueComposerCommand = (snapshot: typeof PendingSubmit.Type, workspaceId: string) => {
  const typedPostId = PostId.make(snapshot.postId);
  const typedWorkspaceId = WorkspaceId.make(workspaceId);
  const typedTargets = snapshot.targets.map((t) => ({
    socialAccountId: SocialAccountId.make(t.socialAccountId),
    targetId: PostTargetId.make(t.targetId),
  }));
  const content = contentFromSnapshot({
    attachments: snapshot.attachments,
    text: snapshot.text,
    title: snapshot.title,
  });
  const commandId = snapshot.commandId ?? undefined;

  if (snapshot.action === "draft") {
    return PublishingUI.CreatePost.make({
      commandId,
      input: {
        content,
        postId: typedPostId,
        targets: typedTargets,
        workspaceId: typedWorkspaceId,
      },
    }).pipe(
      Command.match({
        onFailure: (failure) => ComposerMsg.Failed({ failure }),
        onSuccess: () => ComposerMsg.Saved({ postId: snapshot.postId }),
      }),
    );
  }

  const wallClock =
    snapshot.action === "schedule" ? parseWallClock(snapshot.scheduledAt) : Option.none();
  const when = Option.getOrElse(wallClock, () => ({
    _tag: "Now" as const,
    timeZone: TimeZone.make(browserTimeZone()),
  }));

  return PublishingUI.SendPost.make({
    commandId,
    input: {
      allowDuplicate: false,
      content,
      postId: typedPostId,
      queueId: null,
      targets: typedTargets,
      when,
      workspaceId: typedWorkspaceId,
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => ComposerMsg.Failed({ failure }),
      onSuccess: () => ComposerMsg.Saved({ postId: snapshot.postId }),
    }),
  );
};

const isUnknownComposerFailure = (failure: typeof ComposerFailure.Type | null): boolean =>
  failure !== null && failure._tag === "Unknown";

const finishCommittedPost = (locale: "en" | "fr", workspaceId: string, postId: string) => {
  const tr = createTranslator(locale);

  return [
    ShowToastCommand.make({
      id: `draft-saved-${postId}`,
      title: tr.t("Posts.Composer.saved"),
      type: "success",
    }).pipe(Command.asNoop),
    Router.push(
      AppRoute,
      localizedRouteOf(
        AppRoute.WorkspacePostDetail({
          params: { postId, workspaceId },
        }),
        locale,
      ),
    ).pipe(Command.asNoop),
  ] as const;
};

export const PostComposerPage = Html.component({
  message: ComposerMsg,
  model: Schema.Struct({
    attachments: Schema.Array(ComposerAttachmentSchema),
    failure: Schema.NullOr(ComposerFailure),
    nextLocalSeq: Schema.Int,
    pendingSubmit: Schema.NullOr(PendingSubmit),
    scheduledAt: Schema.String,
    selectedChannels: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    text: Schema.String,
    title: Schema.String,
  }),
  name: "PostComposerPage",
  props: Schema.Struct({
    initialChannel: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialDate: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialMedia: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  restore: (model) => ({
    ...model,
    attachments: model.attachments.filter((att) => att.status !== "uploading"),
    submitting: false,
  }),
}).make({
  init: ($) => {
    const initChannel = $.props.initialChannel?.trim() ?? "";
    const initMedia = $.props.initialMedia?.trim() ?? "";

    return {
      attachments:
        initMedia !== ""
          ? [
              {
                altText: "",
                assetId: initMedia,
                contentType: "image/jpeg",
                error: null,
                fileName: initMedia,
                localId: "att_initial_0",
                status: "ready" as const,
              },
            ]
          : [],
      failure: null,
      nextLocalSeq: 1,
      pendingSubmit: null,
      scheduledAt: normalizeInitialDate($.props.initialDate),
      selectedChannels: initChannel !== "" ? [initChannel] : [],
      submitting: false,
      text: "",
      title: "",
    };
  },
  update: {
    Allocated: ($, { action, postId, targets }) => {
      const pendingSubmit: typeof PendingSubmit.Type = {
        action,
        attachments: pendingAttachmentsOf($.model.attachments),
        commandId: null,
        postId,
        scheduledAt: $.model.scheduledAt,
        targets,
        text: $.model.text,
        title: $.model.title,
      };

      return $.evolve({ pendingSubmit }).run(
        issueComposerCommand(pendingSubmit, $.props.workspaceId),
      );
    },
    ChangedAttachmentAlt: ($, { localId, value }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId ? { ...att, altText: value } : att,
        ),
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }),
    ChangedScheduledAt: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        scheduledAt: value,
      }),
    ChangedText: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        text: value,
      }),
    ChangedTitle: ($, { value }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        title: value,
      }),
    ChoseMediaFiles: ($, { files }) => {
      if (files.length === 0) {
        return $.model;
      }

      const baseSeq = $.model.nextLocalSeq;
      const entries = files.map((file, idx) => ({
        file,
        item: {
          altText: "",
          assetId: null,
          contentType: file.type || "application/octet-stream",
          error: null,
          fileName: file.name,
          localId: `att_${String(baseSeq + idx)}`,
          status: "uploading" as const,
        },
      }));

      return $.evolve({
        attachments: [...$.model.attachments, ...entries.map((e) => e.item)],
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        nextLocalSeq: baseSeq + files.length,
      }).run(
        ...entries.map((e) =>
          UploadMediaFileCommand.make({
            file: e.file,
            workspaceId: $.props.workspaceId,
          }).pipe(
            Command.match({
              onFailure: (message) =>
                ComposerMsg.MediaUploadFailed({ localId: e.item.localId, message }),
              onSuccess: ({ assetId }) =>
                ComposerMsg.MediaUploaded({ assetId, localId: e.item.localId }),
            }),
          ),
        ),
      );
    },
    ClickedPublishNow: ($) => {
      if ($.model.submitting || $.model.attachments.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("publishNow", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "publishNow",
          channels: $.model.selectedChannels,
        }),
      );
    },
    ClickedRemoveAttachment: ($, { localId }) =>
      $.evolve({
        attachments: $.model.attachments.filter((att) => att.localId !== localId),
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
      }),
    ClickedRetry: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingSubmit === null) {
        return $.model;
      }

      const retrySubmit: typeof PendingSubmit.Type = {
        ...$.model.pendingSubmit,
        commandId,
      };

      return $.evolve({ failure: null, pendingSubmit: retrySubmit, submitting: true }).run(
        issueComposerCommand(retrySubmit, $.props.workspaceId),
      );
    },
    ClickedSaveDraft: ($) => {
      if ($.model.submitting || $.model.attachments.some((att) => att.status === "uploading")) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("draft", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "draft",
          channels: $.model.selectedChannels,
        }),
      );
    },
    ClickedSchedule: ($) => {
      if (
        $.model.submitting ||
        $.model.attachments.some((att) => att.status === "uploading") ||
        Option.isNone(parseWallClock($.model.scheduledAt))
      ) {
        return $.model;
      }

      if (
        $.model.pendingSubmit !== null &&
        $.model.pendingSubmit.commandId !== null &&
        matchesPendingSubmit("schedule", $.model, $.model.pendingSubmit)
      ) {
        return $.evolve({ failure: null, submitting: true }).run(
          issueComposerCommand($.model.pendingSubmit, $.props.workspaceId),
        );
      }

      return $.evolve({ failure: null, pendingSubmit: null, submitting: true }).run(
        allocatePostIdsCmd.make({
          action: "schedule",
          channels: $.model.selectedChannels,
        }),
      );
    },
    Failed: ($, { failure }) => {
      if (failure._tag === "TimedOut") {
        const committedPostId = $.model.pendingSubmit?.postId ?? null;
        if (committedPostId === null) {
          return $.evolve({
            failure,
            pendingSubmit: null,
            submitting: false,
          });
        }

        return $.evolve({
          failure: null,
          pendingSubmit: null,
          submitting: false,
        }).run(...finishCommittedPost($.props.locale, $.props.workspaceId, committedPostId));
      }

      if (failure._tag === "Unknown" && $.model.pendingSubmit !== null) {
        return $.evolve({
          failure,
          pendingSubmit: {
            ...$.model.pendingSubmit,
            commandId: failure.commandId,
          },
          submitting: false,
        });
      }

      return $.evolve({
        failure,
        pendingSubmit: null,
        submitting: false,
      });
    },
    MediaUploaded: ($, { assetId, localId }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId
            ? { ...att, assetId, error: null, status: "ready" as const }
            : att,
        ),
      }),
    MediaUploadFailed: ($, { localId, message }) =>
      $.evolve({
        attachments: $.model.attachments.map((att) =>
          att.localId === localId ? { ...att, error: message, status: "failed" as const } : att,
        ),
      }),
    Saved: ($, { postId }) =>
      $.evolve({
        failure: null,
        pendingSubmit: null,
        submitting: false,
      }).run(...finishCommittedPost($.props.locale, $.props.workspaceId, postId)),
    ToggledChannel: ($, { accountId, checked }) =>
      $.evolve({
        failure: isUnknownComposerFailure($.model.failure) ? $.model.failure : null,
        selectedChannels: checked
          ? [...new Set([...$.model.selectedChannels, accountId])]
          : $.model.selectedChannels.filter((id) => id !== accountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const channels = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts)
              .map(([socialAccountId, info]) => ({ ...info, socialAccountId }))
              .filter((a) => a.status === "active"),
        }),
    });

    const hasScheduleTime = Option.isSome(parseWallClock(model.scheduledAt));

    return h.div.class("mx-auto flex w-full max-w-2xl flex-col gap-4 px-6 py-8").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => ComposerMsg.ClickedRetry({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div
        .attr("data-slot", "post-composer-card")
        .class("hairline rounded-dialog bg-surface-2/45 shadow-card flex flex-col overflow-hidden")
        .children(
          // Borderless editorial title & body surface
          h.div.class("flex flex-col gap-2 px-5 pt-5 pb-3").children(
            h.label
              .attr("for", "post-title")
              .class("sr-only")
              .children(tr.t("Articles.editor.title")),
            uiInput(h, {
              className:
                "h-auto border-0 bg-transparent px-0 text-lg font-semibold tracking-tight shadow-none focus-visible:ring-0",
              id: "post-title",
              onUpdate: (value) => ComposerMsg.ChangedTitle({ value }),
              placeholder: tr.t("Articles.editor.title"),
              type: "text",
              value: model.title,
            }),
            h.label
              .attr("for", "post-text")
              .class("sr-only")
              .children(tr.t("Posts.Composer.textLabel")),
            uiTextarea(h, {
              className:
                "min-h-36 resize-none border-0 bg-transparent px-0 text-sm leading-relaxed shadow-none focus-visible:ring-0",
              id: "post-text",
              onUpdate: (value) => ComposerMsg.ChangedText({ value }),
              placeholder: tr.t("Posts.Composer.textPlaceholder"),
              rows: 6,
              value: model.text,
            }),
          ),
          // Channel selector pill bar
          h.div.class("flex flex-col gap-2 px-5 pb-4").children(
            h.p
              .class("text-ui-xs font-medium text-ink-tertiary")
              .children(tr.t("Posts.Composer.channelsLegend")),
            channels.length === 0
              ? h.p
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("Posts.Composer.channelsEmpty"))
              : h.div.class("flex flex-wrap gap-1.5").children(
                  ...channels.map((ch) => {
                    const checked = model.selectedChannels.includes(ch.socialAccountId);

                    return h.label
                      .key(ch.socialAccountId)
                      .class(
                        checked
                          ? "hairline inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-brand-tint px-2.5 text-ui-xs font-medium text-brand-text transition-colors duration-150"
                          : "hairline inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                      )
                      .children(
                        uiCheckbox(h, {
                          checked,
                          id: `composer-channel-${ch.socialAccountId}`,
                          onToggle: (next) =>
                            ComposerMsg.ToggledChannel({
                              accountId: ch.socialAccountId,
                              checked: next,
                            }),
                        }),
                        platformMark(h, ch.platform, "size-3.5 shrink-0"),
                        h.span(ch.handle ?? ch.platform),
                      );
                  }),
                ),
          ),
          // Uploaded media list (when present)
          model.attachments.length > 0 &&
            h.div.class("hairline-t flex flex-col gap-2 px-5 py-3").children(
              ...model.attachments.map((att, index) =>
                h.div
                  .key(att.localId)
                  .class(
                    "hairline rounded-card flex flex-col gap-2 bg-surface-1 px-3 py-2.5 text-ui-xs",
                  )
                  .children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.div
                        .class("flex min-w-0 items-center gap-2")
                        .children(
                          h.span
                            .class("truncate font-medium text-foreground")
                            .children(
                              att.fileName ||
                                `${tr.t("Media.library.kind", { kind: "image" })} ${String(index + 1)}`,
                            ),
                          uiBadge(
                            h,
                            att.status === "uploading"
                              ? tr.t("Media.uploader.phase.sending")
                              : att.status === "ready"
                                ? tr.t("Media.uploader.phase.done")
                                : (att.error ?? tr.t("Media.uploader.phase.failed")),
                            att.status === "failed"
                              ? "destructive"
                              : att.status === "ready"
                                ? "outline"
                                : "secondary",
                          ),
                        ),
                      uiButton(h, {
                        ariaLabel: tr.t("Media.uploader.removeLabel", { name: att.fileName }),
                        onPress: ComposerMsg.ClickedRemoveAttachment({ localId: att.localId }),
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, X, "size-3")),
                    ),
                    att.status === "ready" &&
                      att.contentType.startsWith("image/") &&
                      uiInput(h, {
                        ariaLabel: tr.t("Media.uploader.altText"),
                        onUpdate: (value) =>
                          ComposerMsg.ChangedAttachmentAlt({ localId: att.localId, value }),
                        placeholder: tr.t("Media.uploader.altTextHint"),
                        type: "text",
                        value: att.altText,
                      }),
                  ),
              ),
            ),
          // Single-line sculpted footer toolbar
          h.div
            .class(
              "hairline-t flex flex-nowrap items-center justify-between gap-2 overflow-x-auto bg-surface-2/30 px-4 py-2.5",
            )
            .children(
              h.div.class("flex shrink-0 items-center gap-2").children(
                h.label
                  .class(
                    "hairline inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/75 px-2.5 text-ui-xs font-medium text-ink-muted transition-colors duration-150 hover:bg-surface-3 hover:text-foreground",
                  )
                  .children(
                    icon(h, ImagePlus, "size-3.5"),
                    tr.t("Media.library.upload"),
                    uiFileInput(h, {
                      accept: "image/*,video/*",
                      multiple: true,
                    }).on("change", ({ files }) =>
                      ComposerMsg.ChoseMediaFiles({ files: [...files] }),
                    ),
                  ),
                uiInput(h, {
                  ariaLabel: tr.t("Posts.Composer.scheduleLegend"),
                  className: "h-7 w-40 shrink-0 rounded-full px-2.5 text-ui-xs",
                  onUpdate: (value) => ComposerMsg.ChangedScheduledAt({ value }),
                  type: "datetime-local",
                  value: model.scheduledAt,
                }),
              ),
              h.div.class("flex shrink-0 items-center gap-1.5").children(
                uiButton(h, {
                  className: "h-7 shrink-0 rounded-full px-2.5",
                  disabled:
                    model.submitting || model.attachments.some((att) => att.status === "uploading"),
                  onPress: ComposerMsg.ClickedSaveDraft(),
                  size: "xs",
                  variant: "secondary",
                }).children(tr.t("Posts.Composer.saveDraft")),
                hasScheduleTime &&
                  uiButton(h, {
                    className: "h-7 shrink-0 rounded-full px-2.5",
                    disabled:
                      model.submitting ||
                      model.attachments.some((att) => att.status === "uploading"),
                    onPress: ComposerMsg.ClickedSchedule(),
                    size: "xs",
                    variant: "secondary",
                  }).children(tr.t("Posts.Composer.schedule")),
                uiButton(h, {
                  className: "h-7 shrink-0 rounded-full px-3",
                  disabled:
                    model.submitting || model.attachments.some((att) => att.status === "uploading"),
                  onPress: ComposerMsg.ClickedPublishNow(),
                  size: "xs",
                  variant: "brand",
                }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
              ),
            ),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// Post Detail Page (/posts/:postId)
// ---------------------------------------------------------------------------

const PostDetailAction = Schema.Union([
  Schema.TaggedStruct("Approve", { requestId: Schema.String, subjectHash: Schema.String }),
  Schema.TaggedStruct("Cancel", {}),
  Schema.TaggedStruct("Copy", { newPostId: Schema.String }),
  Schema.TaggedStruct("Delete", {}),
  Schema.TaggedStruct("Edit", { text: Schema.String }),
  Schema.TaggedStruct("Reject", {
    comment: Schema.String,
    requestId: Schema.String,
    subjectHash: Schema.String,
  }),
  Schema.TaggedStruct("ScheduleAt", { scheduledAt: Schema.String }),
  Schema.TaggedStruct("ScheduleNow", {}),
  Schema.TaggedStruct("Unschedule", {}),
  Schema.TaggedStruct("RetryTarget", { targetId: Schema.String }),
  Schema.TaggedStruct("ConfirmTarget", { found: Schema.Boolean, targetId: Schema.String }),
]);

const PostDetailFailure = Schema.Union([
  PublishingUI.ApprovePost.error,
  PublishingUI.CancelPost.error,
  PublishingUI.ConfirmTarget.error,
  PublishingUI.CopyPost.error,
  PublishingUI.DeletePost.error,
  PublishingUI.EditPost.error,
  PublishingUI.RejectPost.error,
  PublishingUI.RetryTarget.error,
  PublishingUI.SchedulePost.error,
  PublishingUI.UnschedulePost.error,
]);

const PostDetailMsg = UiSchema.TaggedEnum({
  AllocatedCopyId: { newPostId: Schema.String },
  ChangedEditText: { value: Schema.String },
  ChangedRejectComment: { value: Schema.String },
  ChangedScheduleAt: { value: Schema.String },
  ClickedApprove: { requestId: Schema.String, subjectHash: Schema.String },
  ClickedCancelEdit: {},
  ClickedConfirmCancel: {},
  ClickedConfirmDelete: {},
  ClickedConfirmTarget: { found: Schema.Boolean, targetId: Schema.String },
  ClickedCopy: {},
  ClickedReject: { requestId: Schema.String, subjectHash: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClickedRetryTarget: { targetId: Schema.String },
  ClickedSaveEdit: {},
  ClickedScheduleAt: {},
  ClickedSendNow: {},
  ClickedStartEdit: { initialText: Schema.String },
  ClickedUnschedule: {},
  ClosedCancelDialog: {},
  ClosedDeleteDialog: {},
  Copied: { newPostId: Schema.String },
  Deleted: {},
  Edited: {},
  Failed: { action: PostDetailAction, failure: PostDetailFailure },
  RequestedCancel: {},
  RequestedDelete: {},
  Sent: {},
  ToggledRejectForm: {},
});

const retryPostDetailsCmd = Command.make(
  "PostDetail/RetryRead",
  { args: Schema.Struct({ postId: Schema.String }) },
  ({ postId }) => PublishingUI.Details.invalidate({ key: PostId.make(postId) }),
);

const runDeletePost = (postId: string, commandId?: string) =>
  PublishingUI.DeletePost.make({
    commandId,
    input: { postId: PostId.make(postId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: { _tag: "Delete" }, failure }),
      onSuccess: () => PostDetailMsg.Deleted(),
    }),
  );

const runCancelPost = (postId: string, commandId?: string) =>
  PublishingUI.CancelPost.make({
    commandId,
    input: { postId: PostId.make(postId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: { _tag: "Cancel" }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );

const runUnschedulePost = (postId: string, commandId?: string) =>
  PublishingUI.UnschedulePost.make({
    commandId,
    input: { postId: PostId.make(postId) },
  }).pipe(
    Command.match({
      onFailure: (failure) => PostDetailMsg.Failed({ action: { _tag: "Unschedule" }, failure }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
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

const runCopyPost = (
  fromPostId: string,
  newPostId: string,
  workspaceId: string,
  commandId?: string,
) =>
  PublishingUI.CopyPost.make({
    commandId,
    input: {
      fromPostId: PostId.make(fromPostId),
      postId: PostId.make(newPostId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) =>
        PostDetailMsg.Failed({ action: { _tag: "Copy", newPostId }, failure }),
      onSuccess: () => PostDetailMsg.Copied({ newPostId }),
    }),
  );

const runSchedulePost = (
  postId: string,
  workspaceId: string,
  scheduledAt: string | null,
  commandId?: string,
) => {
  const wallClock = scheduledAt === null ? Option.none() : parseWallClock(scheduledAt);
  const when = Option.getOrElse(wallClock, () => ({
    _tag: "Now" as const,
    timeZone: TimeZone.make(browserTimeZone()),
  }));

  return PublishingUI.SchedulePost.make({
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
        PostDetailMsg.Failed({
          action:
            scheduledAt === null ? { _tag: "ScheduleNow" } : { _tag: "ScheduleAt", scheduledAt },
          failure,
        }),
      onSuccess: () => PostDetailMsg.Sent(),
    }),
  );
};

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

export const PostDetailPage = Html.component({
  message: PostDetailMsg,
  model: Schema.Struct({
    confirmCancelOpen: Schema.Boolean,
    confirmDeleteOpen: Schema.Boolean,
    editing: Schema.Boolean,
    editText: Schema.String,
    failedAction: Schema.NullOr(PostDetailAction),
    failure: Schema.NullOr(PostDetailFailure),
    rejectComment: Schema.String,
    rejectFormOpen: Schema.Boolean,
    scheduleAt: Schema.String,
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
      query: PublishingUI.Details,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({
    confirmCancelOpen: false,
    confirmDeleteOpen: false,
    editing: false,
    editText: "",
    failedAction: null,
    failure: null,
    rejectComment: "",
    rejectFormOpen: false,
    scheduleAt: "",
    submitting: false,
  }),
  update: {
    AllocatedCopyId: ($, { newPostId }) =>
      $.run(runCopyPost($.props.postId, newPostId, $.props.workspaceId)),
    ChangedEditText: ($, { value }) => $.evolve({ editText: value }),
    ChangedRejectComment: ($, { value }) => $.evolve({ rejectComment: value }),
    ChangedScheduleAt: ($, { value }) => $.evolve({ scheduleAt: value }),
    ClickedApprove: ($, { requestId, subjectHash }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            runApprovePost($.props.postId, requestId, subjectHash),
          ),
    ClickedCancelEdit: ($) => $.evolve({ editText: "", editing: false }),
    ClickedConfirmCancel: ($) =>
      $.model.submitting
        ? $.evolve({ confirmCancelOpen: false })
        : $.evolve({
            confirmCancelOpen: false,
            failedAction: null,
            failure: null,
            submitting: true,
          }).run(runCancelPost($.props.postId)),
    ClickedConfirmDelete: ($) =>
      $.model.submitting
        ? $.evolve({ confirmDeleteOpen: false })
        : $.evolve({
            confirmDeleteOpen: false,
            failedAction: null,
            failure: null,
            submitting: true,
          }).run(runDeletePost($.props.postId)),
    ClickedConfirmTarget: ($, { found, targetId }) =>
      $.evolve({ failedAction: null, failure: null, submitting: true }).run(
        runConfirmTarget($.props.postId, targetId, found),
      ),
    ClickedCopy: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            AllocateIdCommand.make({ prefix: "post" }).pipe(
              Command.map((newPostId) => PostDetailMsg.AllocatedCopyId({ newPostId })),
            ),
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

      if (action._tag === "Delete") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runDeletePost($.props.postId, commandId),
        );
      }

      if (action._tag === "Cancel") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runCancelPost($.props.postId, commandId),
        );
      }

      if (action._tag === "Unschedule") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runUnschedulePost($.props.postId, commandId),
        );
      }

      if (action._tag === "Approve") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runApprovePost($.props.postId, action.requestId, action.subjectHash, commandId),
        );
      }

      if (action._tag === "Reject") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runRejectPost(
            $.props.postId,
            action.requestId,
            action.subjectHash,
            action.comment,
            commandId,
          ),
        );
      }

      if (action._tag === "Copy") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runCopyPost($.props.postId, action.newPostId, $.props.workspaceId, commandId),
        );
      }

      if (action._tag === "ScheduleNow") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runSchedulePost($.props.postId, $.props.workspaceId, null, commandId),
        );
      }

      if (action._tag === "ScheduleAt") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runSchedulePost($.props.postId, $.props.workspaceId, action.scheduledAt, commandId),
        );
      }

      if (action._tag === "Edit") {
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

        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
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

      if (action._tag === "RetryTarget") {
        return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
          runRetryTarget($.props.postId, action.targetId, commandId),
        );
      }

      return $.evolve({ failedAction: null, failure: null, submitting: true }).run(
        runConfirmTarget($.props.postId, action.targetId, action.found, commandId),
      );
    },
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
    ClickedScheduleAt: ($) =>
      $.model.submitting || Option.isNone(parseWallClock($.model.scheduleAt))
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            runSchedulePost($.props.postId, $.props.workspaceId, $.model.scheduleAt),
          ),
    ClickedSendNow: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            runSchedulePost($.props.postId, $.props.workspaceId, null),
          ),
    ClickedStartEdit: ($, { initialText }) => $.evolve({ editText: initialText, editing: true }),
    ClickedUnschedule: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failedAction: null, failure: null, submitting: true }).run(
            runUnschedulePost($.props.postId),
          ),
    ClosedCancelDialog: ($) => $.evolve({ confirmCancelOpen: false }),
    ClosedDeleteDialog: ($) => $.evolve({ confirmDeleteOpen: false }),
    Copied: ($, { newPostId }) =>
      $.evolve({ failedAction: null, failure: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `post-copied-${newPostId}`,
          title: createTranslator($.props.locale).t("Posts.Duplicate.done"),
          type: "success",
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePostDetail({
              params: { postId: newPostId, workspaceId: $.props.workspaceId },
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
    Deleted: ($) =>
      $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: `post-deleted-${$.props.postId}`,
          title: createTranslator($.props.locale).t("Posts.Composer.discarded"),
        }).pipe(Command.asNoop),
        Router.push(
          AppRoute,
          localizedRouteOf(
            AppRoute.WorkspacePosts({
              params: { workspaceId: $.props.workspaceId },
              search: {},
            }),
            $.props.locale,
          ),
        ).pipe(Command.asNoop),
      ),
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
    RequestedCancel: ($) => $.evolve({ confirmCancelOpen: true }),
    RequestedDelete: ($) => $.evolve({ confirmDeleteOpen: true }),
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

    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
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

    const hasScheduleTime = Option.isSome(parseWallClock(model.scheduleAt));

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => PostDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(snapshot, {
        onNone: () =>
          AsyncResult.isFailure(h.queries.details)
            ? readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-40 w-full"),
        onSome: ({ state }) =>
          h.div.class("flex flex-col gap-3").children(
            AsyncResult.isFailure(h.queries.details) &&
              readFailureAlert(h, readFailure, {
                fallbackKey: "Posts.Composer.loadFailed",
                locale: h.props.locale,
                onRetry: PostDetailMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            Option.match(state, {
              onNone: () =>
                uiAlert(h, {
                  description: tr.t("PostDetail.errors.notFound"),
                  variant: "destructive",
                }),
              onSome: (post) => {
                if (post._tag !== "Created") {
                  return uiAlert(h, {
                    description: tr.t("PostDetail.errors.notFound"),
                    variant: "destructive",
                  });
                }

                const firstPart = post.content.parts[0];
                const isDraft = post.status._tag === "Draft";
                const isPendingApproval = post.status._tag === "PendingApproval";
                const isScheduled = post.status._tag === "Scheduled";
                const isPublishing = post.status._tag === "Publishing";
                const isCancelled = post.status._tag === "Cancelled";
                const approvalInfo = isPendingApproval ? post.status : null;

                return h.div.class("flex flex-col gap-5").children(
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.h2
                          .class(
                            "font-mono text-[15px] font-semibold tracking-tight text-foreground",
                          )
                          .children(shortPostCode(h.props.postId)),
                        uiBadge(
                          h,
                          localizedPostStatus(
                            tr,
                            post.status._tag,
                            post.status._tag === "Finished" ? post.status.result : null,
                          ),
                          post.status._tag === "Finished" && post.status.result === "failed"
                            ? "destructive"
                            : "secondary",
                        ),
                        h.queries.details.waiting &&
                          uiBadge(h, tr.t("ChannelsPage.reconnecting"), "outline"),
                      ),
                    h.div.class("flex flex-wrap items-center gap-1.5").children(
                      uiButton(h, {
                        className: "rounded-full",
                        disabled: model.submitting,
                        onPress: PostDetailMsg.ClickedCopy(),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, Copy, "size-3"), tr.t("Posts.Duplicate.open")),
                      isDraft &&
                        !model.editing &&
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting,
                          onPress: PostDetailMsg.ClickedStartEdit({
                            initialText: firstPart?.text ?? "",
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children(icon(h, Pencil, "size-3"), tr.t("Posts.Composer.editTitle")),
                      isDraft &&
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting,
                          onPress: PostDetailMsg.ClickedSendNow(),
                          size: "xs",
                          variant: "brand",
                        }).children(icon(h, Send, "size-3.5"), tr.t("Posts.Composer.publishNow")),
                      (isScheduled || isPendingApproval) &&
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting,
                          onPress: PostDetailMsg.ClickedUnschedule(),
                          size: "xs",
                          variant: "outline",
                        }).children(icon(h, Undo2, "size-3"), tr.t("Posts.Composer.unschedule")),
                      (isScheduled || isPendingApproval || isPublishing) &&
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting,
                          onPress: PostDetailMsg.RequestedCancel(),
                          size: "xs",
                          variant: "destructive",
                        }).children(tr.t("Posts.Composer.cancelPost")),
                      (isDraft || isCancelled) &&
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting,
                          onPress: PostDetailMsg.ClickedConfirmDelete(),
                          size: "xs",
                          variant: "destructive",
                        }).children(icon(h, Trash2, "size-3.5"), tr.t("Posts.Composer.discard")),
                    ),
                  ),
                  // Approval action bar for PendingApproval posts
                  approvalInfo !== null &&
                    h.div
                      .class(
                        "hairline rounded-card flex flex-col gap-3 bg-surface-2/60 p-4 shadow-card",
                      )
                      .children(
                        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                          h.span
                            .class("text-ui font-medium text-foreground")
                            .children(tr.t("Posts.Composer.awaitingTitle")),
                          h.div.class("flex items-center gap-1.5").children(
                            uiButton(h, {
                              className: "rounded-full",
                              disabled: model.submitting,
                              onPress: PostDetailMsg.ToggledRejectForm(),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("Posts.List.requestChanges")),
                            uiButton(h, {
                              className: "rounded-full",
                              disabled: model.submitting,
                              onPress: PostDetailMsg.ClickedApprove({
                                requestId: approvalInfo.requestId,
                                subjectHash: approvalInfo.subjectHash,
                              }),
                              size: "xs",
                              variant: "brand",
                            }).children(icon(h, Check, "size-3.5"), tr.t("Posts.List.approve")),
                          ),
                        ),
                        model.rejectFormOpen &&
                          h.div.class("flex flex-col gap-2").children(
                            uiTextarea(h, {
                              onUpdate: (value) => PostDetailMsg.ChangedRejectComment({ value }),
                              rows: 2,
                              value: model.rejectComment,
                            }),
                            h.div.class("flex justify-end gap-1.5").children(
                              uiButton(h, {
                                className: "rounded-full",
                                onPress: PostDetailMsg.ToggledRejectForm(),
                                size: "xs",
                                variant: "ghost",
                              }).children(tr.t("Articles.editor.cancel")),
                              uiButton(h, {
                                className: "rounded-full",
                                disabled: model.submitting,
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
                  // Schedule bar for Draft posts
                  isDraft &&
                    !model.editing &&
                    h.div
                      .class(
                        "hairline rounded-card flex flex-wrap items-center justify-between gap-2 bg-surface-2/40 px-4 py-2.5",
                      )
                      .children(
                        h.div.class("flex items-center gap-2").children(
                          h.span
                            .class("text-ui-xs font-medium text-ink-tertiary")
                            .children(tr.t("Posts.Composer.scheduleLegend")),
                          uiInput(h, {
                            ariaLabel: tr.t("Posts.Composer.scheduleLegend"),
                            className: "h-7 w-44 rounded-full px-2.5 text-ui-xs",
                            onUpdate: (value) => PostDetailMsg.ChangedScheduleAt({ value }),
                            type: "datetime-local",
                            value: model.scheduleAt,
                          }),
                        ),
                        uiButton(h, {
                          className: "rounded-full",
                          disabled: model.submitting || !hasScheduleTime,
                          onPress: PostDetailMsg.ClickedScheduleAt(),
                          size: "xs",
                          variant: "secondary",
                        }).children(icon(h, Calendar, "size-3"), tr.t("Posts.Composer.schedule")),
                      ),
                  isPublishing && uiAlert(h, { description: tr.t("PostDetail.going") }),
                  // Inline draft editor OR rendered thread parts
                  model.editing
                    ? h.div
                        .class(
                          "hairline rounded-card flex flex-col gap-3 bg-surface-2/45 p-4 shadow-card",
                        )
                        .children(
                          uiTextarea(h, {
                            disabled: model.submitting,
                            onUpdate: (value) => PostDetailMsg.ChangedEditText({ value }),
                            rows: 5,
                            value: model.editText,
                          }),
                          h.div.class("flex justify-end gap-1.5").children(
                            uiButton(h, {
                              className: "rounded-full",
                              onPress: PostDetailMsg.ClickedCancelEdit(),
                              size: "xs",
                              variant: "ghost",
                            }).children(tr.t("Articles.editor.cancel")),
                            uiButton(h, {
                              className: "rounded-full",
                              disabled: model.submitting,
                              onPress: PostDetailMsg.ClickedSaveEdit(),
                              size: "xs",
                              variant: "brand",
                            }).children(tr.t("Articles.editor.save")),
                          ),
                        )
                    : h.div.class("flex flex-col gap-3").children(
                        ...post.content.parts.map((part, partIndex) =>
                          h.div
                            .key(`part-${String(partIndex)}`)
                            .class(
                              "hairline rounded-card flex flex-col gap-2 bg-surface-2/45 p-4 shadow-card",
                            )
                            .children(
                              post.content.parts.length > 1 &&
                                h.span
                                  .class("font-mono text-ui-xs text-ink-tertiary")
                                  .children(tr.t("PostDetail.partText", { part: partIndex + 1 })),
                              h.p
                                .class("whitespace-pre-wrap text-sm text-foreground")
                                .children(part.text || tr.t("PostDetail.noText")),
                              part.media.length > 0 &&
                                h.p
                                  .class("text-ui-xs text-ink-tertiary")
                                  .children(tr.t("PostDetail.media", { count: part.media.length })),
                            ),
                        ),
                      ),
                  post.targets.length > 0 &&
                    h.section.class("flex flex-col gap-2.5").children(
                      h.h3
                        .class("text-sm font-medium text-foreground")
                        .children(tr.t("PostDetail.channelsTitle")),
                      uiListFrame(
                        h,
                        ...post.targets.map((target) => {
                          const acc = accountsById.get(target.socialAccountId);
                          const platform = acc?.platform ?? "unknown";
                          const platformName = tr.t("ChannelsPage.platform", { platform });
                          const name =
                            acc !== undefined ? channelTitle(acc) : target.socialAccountId;

                          return h.div
                            .key(target.targetId)
                            .class("flex flex-col gap-2 px-4 py-3 text-ui")
                            .children(
                              h.div
                                .class("flex flex-wrap items-center justify-between gap-2")
                                .children(
                                  h.div
                                    .class("flex items-center gap-2")
                                    .children(
                                      acc !== undefined &&
                                        platformMark(h, acc.platform, "size-4 shrink-0"),
                                      h.span.class("font-medium text-foreground").children(name),
                                      acc !== undefined && uiBadge(h, platformName, "secondary"),
                                    ),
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
                              target.status._tag === "Published" &&
                                h.div
                                  .class(
                                    "flex flex-wrap items-center gap-3 text-ui-xs text-ink-tertiary",
                                  )
                                  .children(
                                    h.span(
                                      tr.t("PostDetail.publishedAt", {
                                        at: DateTime.toDateUtc(target.status.publishedAt),
                                      }),
                                    ),
                                    isSafeExternalUrl(target.status.permalink) &&
                                      h.a
                                        .attrs({
                                          href: target.status.permalink,
                                          rel: "noopener noreferrer",
                                          target: "_blank",
                                        })
                                        .class(
                                          "inline-flex items-center gap-1 font-medium text-brand underline-offset-4 hover:underline",
                                        )
                                        .children(
                                          tr.t("PostDetail.viewPost", { platform: platformName }),
                                          icon(h, ExternalLink, "size-3"),
                                        ),
                                  ),
                              target.status._tag === "Failed" &&
                                h.div
                                  .class("flex flex-wrap items-center justify-between gap-2")
                                  .children(
                                    h.p.class("text-ui-xs text-destructive").children(
                                      tr.t("PostDetail.failed", {
                                        reason: tr.t("PostDetail.result", {
                                          result: target.status.reason,
                                        }),
                                      }),
                                    ),
                                    uiButton(h, {
                                      className: "rounded-full",
                                      disabled: model.submitting,
                                      onPress: PostDetailMsg.ClickedRetryTarget({
                                        targetId: target.targetId,
                                      }),
                                      size: "xs",
                                      variant: "outline",
                                    }).children(tr.t("PostDetail.repost")),
                                  ),
                              target.status._tag === "Unconfirmed" &&
                                h.div
                                  .class("flex flex-wrap items-center justify-between gap-2")
                                  .children(
                                    h.p.class("text-ui-xs text-ink-muted").children(
                                      tr.t("PostDetail.unconfirmed", {
                                        platform: platformName,
                                        reason: tr.t("PostDetail.unconfirmedReason", {
                                          reason: target.status.reason,
                                        }),
                                      }),
                                    ),
                                    h.div.class("flex items-center gap-1.5").children(
                                      uiButton(h, {
                                        className: "rounded-full",
                                        disabled: model.submitting,
                                        onPress: PostDetailMsg.ClickedConfirmTarget({
                                          found: true,
                                          targetId: target.targetId,
                                        }),
                                        size: "xs",
                                        variant: "outline",
                                      }).children(tr.t("PostDetail.foundIt")),
                                      uiButton(h, {
                                        className: "rounded-full",
                                        disabled: model.submitting,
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
                    ),
                );
              },
            }),
          ),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Posts.Composer.keepDraft"),
        confirmLabel: tr.t("Posts.Composer.confirmDiscard"),
        description: tr.t("Posts.Composer.discardDescription"),
        destructive: true,
        key: "post-detail-delete-confirm",
        onCancel: () => PostDetailMsg.ClosedDeleteDialog(),
        onConfirm: () => PostDetailMsg.ClickedConfirmDelete(),
        open: model.confirmDeleteOpen,
        title: tr.t("Posts.Composer.discardTitle"),
      }),
      uiAlertDialog(h, {
        cancelLabel: tr.t("Posts.Composer.keepDraft"),
        confirmLabel: tr.t("Posts.Composer.confirmCancel"),
        description: tr.t("Posts.Composer.cancelDescription"),
        destructive: true,
        key: "post-detail-cancel-confirm",
        onCancel: () => PostDetailMsg.ClosedCancelDialog(),
        onConfirm: () => PostDetailMsg.ClickedConfirmCancel(),
        open: model.confirmCancelOpen,
        title: tr.t("Posts.Composer.cancelTitle"),
      }),
    );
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

      const importKey = newImportKey({
        getRandomValues: (array) => {
          const copy = new Uint8Array(array.length);

          globalThis.crypto.getRandomValues(copy);
          array.set(copy);

          return array;
        },
        randomUUID: () => globalThis.crypto.randomUUID(),
      });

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
      }),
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
    const checkedRows = Option.match(AsyncResult.value(h.queries.check), {
      onNone: () => [] as readonly (typeof ImportPreviewRowSchema.Type)[],
      onSome: (response) =>
        checkResultOf(response.rows).rows.map((row) => describeImportRow(tr, row)),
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
    const allValid = checkedRows.length > 0 && validCount === checkedRows.length;
    const invalidCount = checkedRows.length - validCount;

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-5 p-6").children(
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
              className: "hairline rounded-card bg-surface-2/40",
              description: tr.t("Posts.Import.help.intro", {
                length: maxImportLength,
                rows: maxImportRows,
              }),
              disabled: checking || model.importing,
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
                      .class("hairline rounded-card flex flex-col gap-2 bg-surface-2/40 p-4")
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
                const refusedCount = progressRows.filter((r) => r.state === "refused").length;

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
