import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { AlertCircle, ChevronLeft, ChevronRight, Plus, X } from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { type PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { TimeZone, zoneOf } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { ActiveFilterCard, buildFacetViews, FilterMenuPopover } from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  FilterRuleSchema,
  parseFilters,
  removeFilterFacet,
  serializeFilters,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import {
  addDays,
  addMonths,
  buildMonthGridDays,
  buildWeekDays,
  formatIsoDate,
  formatPeriodHeading,
  localDateKeyOfUtc,
  parseIsoDate,
  periodQueryRange,
  WEEKDAY_HEADER_MS,
  type CalendarDayCell,
} from "#lib/calendar";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import {
  formatCivilShortDate,
  formatFullDate,
  formatShortTime,
  formatWeekdayShort,
} from "#lib/intl-cache";
import { channelSummaryOf, shortEntityCode } from "#lib/platforms";
import { AppRoute } from "#routes";
import {
  activeChannelsOfRoster,
  ComposeAutoOpener,
  detectBrowserTimeZone,
  displayStatusOf,
  formatPostDomainError,
  pad2,
  PendingPostActionSchema,
  PostInspectorPanel,
  QuickPostDialog,
  rosterSummaryMapOf,
  statusMeta,
  statusOrder,
  titleOfRow,
} from "#screens/post-components";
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
  extractQueryDenialTag,
} from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyCalendarIllustration } from "#ui/empty-illustrations";

const CalendarViewModeSchema = Schema.Literals(["month", "week"]);
type CalendarViewMode = typeof CalendarViewModeSchema.Type;

const viewTabs = [
  { id: "month", label: t("calendar.tab.month") },
  { id: "week", label: t("calendar.tab.week") },
] as const;

const MAX_MONTH_PILLS_PER_DAY = 3;
const FALLBACK_ANCHOR_ISO = "2026-01-01";
const CALENDAR_WIDE_QUERY = "(width > 640px)";

const statusUrlFacet: FacetSpec<PostRow> & { readonly icon: CollectionIcon } = {
  id: "status",
  label: t("posts.facet.status"),
  icon: "status",
  options: statusOrder.map((st) => ({
    value: st,
    label: statusMeta[st].label,
    color: statusMeta[st].color,
  })),
  extract: (row) => [row.status],
};

const safeDecodeSegment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const normalizeCalendarView = (raw: string | null | undefined): CalendarViewMode =>
  raw === "week" ? "week" : "month";

const parseCalendarUrlFilters = (raw: string | null | undefined): ReadonlyArray<FilterRule> => {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return [];
  }
  const seen = new Set<string>();
  const rules: Array<FilterRule> = [];
  for (const rawSegment of raw.split(";")) {
    const segment = rawSegment.trim();
    if (segment === "") {
      continue;
    }
    if (segment.startsWith("channel:")) {
      if (seen.has("channel")) {
        continue;
      }
      const pieces = segment.split(":");
      if (pieces.length !== 3) {
        continue;
      }
      const [facet, op, rawValues] = pieces;
      if (facet !== "channel" || (op !== "is" && op !== "is_not") || rawValues === undefined) {
        continue;
      }
      const values = [
        ...new Set(
          rawValues
            .split(",")
            .map((value) => safeDecodeSegment(value.trim()))
            .filter((value) => value !== ""),
        ),
      ];
      if (values.length > 0) {
        seen.add("channel");
        rules.push({ facet: "channel", operator: op, values });
      }
      continue;
    }
    for (const rule of parseFilters(segment, [statusUrlFacet])) {
      if (!seen.has(rule.facet)) {
        seen.add(rule.facet);
        rules.push(rule);
      }
    }
  }
  return rules;
};

const TodayDateCommand = Command.make("peal/calendar/TodayDate", {}, () =>
  Effect.map(DateTime.now, (now) => {
    const timeZone = detectBrowserTimeZone();
    const zoned = DateTime.setZone(now, zoneOf(timeZone));
    const parts = DateTime.toParts(zoned);
    return {
      todayIso: `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`,
      timeZone,
    };
  }),
);

const CalendarUrlSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  date: Schema.NullOr(Schema.String),
  filter: Schema.NullOr(Schema.String),
});

const CalendarUrlSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    date: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

const CalendarUrlSync = Html.component({
  name: "CalendarUrlSync",
  restore: false,
  props: CalendarUrlSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: CalendarUrlSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(
      CalendarUrlSyncEvents.Changed({
        view: $.props.view,
        date: $.props.date,
        filter: $.props.filter,
      }),
    ),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const CalendarScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialDate: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const CalendarScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  isWide: Schema.Boolean,
  viewMode: CalendarViewModeSchema,
  anchorIso: Schema.String,
  anchorReady: Schema.Boolean,
  todayIso: Schema.NullOr(Schema.String),
  timeZone: TimeZone,
  filterOpen: Schema.Boolean,
  rules: Schema.Array(FilterRuleSchema),
  inspectorOpen: Schema.Boolean,
  activeId: Schema.NullOr(Schema.String),
  composerOpen: Schema.Boolean,
  composerSeq: Schema.Finite,
  composerDefaultScheduleAt: Schema.NullOr(Schema.String),
  pendingInspectorActions: Schema.Array(PendingPostActionSchema),
  pendingActionSeq: Schema.Finite,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

type CalendarScreenState = typeof CalendarScreenModel.Type;

const CalendarScreenMsg = UiSchema.TaggedEnum({
  TodayLoaded: { todayIso: Schema.String, timeZone: TimeZone },
  ViewportChanged: { isWide: Schema.Boolean },
  ToggledFavorite: {},
  SelectedView: { view: Schema.String },
  SteppedPeriod: { delta: Schema.Literals([1, -1]) },
  JumpedToday: {},
  FocusedWeekDay: { iso: Schema.String },
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    date: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SetFilterOpen: { open: Schema.Boolean },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ToggledInspector: {},
  ClosedInspector: {},
  SelectedPost: { postId: PostId },
  OpenedComposer: { defaultScheduleAt: Schema.NullOr(Schema.String) },
  ClosedComposer: {},
  CreatedPost: { postId: PostId },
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
  OpenedPalette: {},
  PressedEscape: {},
  DetectedDenial: { tag: DenialTagSchema },
});

const CalendarScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const buildCalendarFacets = (
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<FacetSpec<PostRow> & { readonly icon: CollectionIcon }> => [
  statusUrlFacet,
  {
    id: "channel",
    label: t("posts.facet.channel"),
    icon: "channel",
    options: Object.keys(roster)
      .map((id) => {
        const summary = channelSummaryOf(id, roster);
        return { value: id, label: summary.label, color: summary.color };
      })
      .toSorted((a, b) => a.label.localeCompare(b.label)),
    extract: (row) => row.socialAccountIds,
  },
];

const daysForModel = (model: Pick<CalendarScreenState, "viewMode" | "anchorIso">) => {
  const anchor = parseIsoDate(model.anchorIso) ?? { year: 2026, month: 1, day: 1 };
  return {
    anchor,
    days: model.viewMode === "week" ? buildWeekDays(anchor) : buildMonthGridDays(anchor),
  };
};

const syncCalendarUrl = (
  workspace: string,
  viewMode: CalendarViewMode,
  anchorIso: string,
  anchorReady: boolean,
  rules: ReadonlyArray<FilterRule>,
) => {
  const filter = serializeFilters(rules);
  const search: {
    view?: string;
    date?: string;
    filter?: string;
  } = {};
  if (viewMode !== "month") {
    search.view = viewMode;
  }
  if (anchorReady) {
    search.date = anchorIso;
  }
  if (filter !== undefined) {
    search.filter = filter;
  }
  return Router.replace(
    AppRoute,
    AppRoute.WorkspaceCalendar({ params: { workspace }, search }),
  ).pipe(Command.asNoop);
};

const matchCalendarMutation = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  pending: typeof PendingPostActionSchema.Type,
) =>
  Command.match(cmd, {
    onSuccess: () =>
      CalendarScreenMsg.MutationSettled({ ok: true, error: null, denial: null, pending }),
    onFailure: (failure) =>
      CalendarScreenMsg.MutationSettled({
        ok: false,
        error: formatPostDomainError(failure),
        denial: extractDenialTagFromFailure(failure),
        pending,
      }),
  });

const extractRowsAndRoster = (queries: {
  readonly list: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<PostRow> }, unknown>;
  readonly roster: AsyncResult.AsyncResult<
    { readonly state: Option.Option<{ readonly accounts: Readonly<Record<string, RosterEntry>> }> },
    unknown
  >;
}) => {
  const listData = Option.getOrUndefined(AsyncResult.value(queries.list));
  const rosterSnap = Option.getOrUndefined(AsyncResult.value(queries.roster));
  const rosterState =
    rosterSnap === undefined ? undefined : Option.getOrUndefined(rosterSnap.state);
  return {
    rows: listData?.items ?? [],
    roster: rosterState?.accounts ?? {},
  };
};

/**
 * Live visual publishing Calendar screen backed by `PublishingUI.List`
 * (range-filtered `from` / `before` with `sort: "scheduledAsc"`) and
 * `SocialAccountsUI.Roster`. Supports Month & Week views on desktop/tablet,
 * a readable day-by-day agenda on mobile, click-day scheduling, and shared
 * `SplitInspector` + `QuickPostDialog` flows.
 */
export const CalendarScreen = Html.component({
  name: "CalendarScreen",
  restore: (model) => ({
    favorite: model.favorite,
    isWide: model.isWide,
    viewMode: model.viewMode,
    anchorIso: model.anchorIso,
    anchorReady: model.anchorReady,
    todayIso: model.todayIso,
    timeZone: model.timeZone,
    filterOpen: false,
    rules: model.rules,
    inspectorOpen: model.inspectorOpen,
    activeId: model.activeId,
    composerOpen: false,
    composerSeq: model.composerSeq,
    composerDefaultScheduleAt: null,
    pendingInspectorActions: [],
    pendingActionSeq: model.pendingActionSeq,
    errorBanner: null,
    handledDenial: null,
  }),
  props: CalendarScreenProps,
  model: CalendarScreenModel,
  message: CalendarScreenMsg,
  events: CalendarScreenEvents,
  reads: {
    compose: { owner: ComposeUiProvider, optional: true },
  },
  queries: {
    list: {
      query: PublishingUI.List,
      args: ({ model }) => {
        if (!model.anchorReady) {
          return undefined;
        }
        const { days } = daysForModel(model);
        const { from, before } = periodQueryRange(days);
        return {
          input: {
            from,
            before,
            sort: "scheduledAsc" as const,
          },
        };
      },
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : CalendarScreenMsg.DetectedDenial({ tag: denial });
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
        return denial === null ? undefined : CalendarScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ($) => {
    const parsedInitial = parseIsoDate($.props.initialDate);
    const initialModel: CalendarScreenState = {
      favorite: false,
      isWide: true,
      viewMode: normalizeCalendarView($.props.initialView),
      anchorIso: parsedInitial !== null ? formatIsoDate(parsedInitial) : FALLBACK_ANCHOR_ISO,
      anchorReady: parsedInitial !== null,
      todayIso: null,
      timeZone: Schema.decodeSync(TimeZone)("UTC"),
      filterOpen: false,
      rules: [...parseCalendarUrlFilters($.props.initialFilter)],
      inspectorOpen: false,
      activeId: null,
      composerOpen: false,
      composerSeq: 0,
      composerDefaultScheduleAt: null,
      pendingInspectorActions: [],
      pendingActionSeq: 0,
      errorBanner: null,
      handledDenial: null,
    };
    return $.set(initialModel).run(
      TodayDateCommand.make({}).pipe(
        Command.map(({ todayIso, timeZone }) =>
          CalendarScreenMsg.TodayLoaded({ todayIso, timeZone }),
        ),
      ),
    );
  },
  update: {
    TodayLoaded: ($, { todayIso, timeZone }) =>
      $.evolve({
        todayIso,
        timeZone,
        anchorIso: $.model.anchorReady ? $.model.anchorIso : todayIso,
        anchorReady: true,
      }),
    ViewportChanged: ($, { isWide }) =>
      $.model.isWide === isWide ? $.model : $.evolve({ isWide }),
    ToggledFavorite: ($) => $.evolve({ favorite: (value) => !value }),
    SelectedView: ($, { view }) => {
      const nextView = normalizeCalendarView(view);
      if (nextView === $.model.viewMode) {
        return $.model;
      }
      return $.evolve({ viewMode: nextView, errorBanner: null }).run(
        syncCalendarUrl(
          $.props.workspace,
          nextView,
          $.model.anchorIso,
          $.model.anchorReady,
          $.model.rules,
        ),
      );
    },
    SteppedPeriod: ($, { delta }) => {
      const current = parseIsoDate($.model.anchorIso) ?? { year: 2026, month: 1, day: 1 };
      const nextDate =
        $.model.viewMode === "week" ? addDays(current, delta * 7) : addMonths(current, delta);
      const nextIso = formatIsoDate(nextDate);
      return $.evolve({ anchorIso: nextIso, anchorReady: true, errorBanner: null }).run(
        syncCalendarUrl($.props.workspace, $.model.viewMode, nextIso, true, $.model.rules),
      );
    },
    JumpedToday: ($) => {
      if ($.model.todayIso === null) {
        return $.run(
          TodayDateCommand.make({}).pipe(
            Command.map(({ todayIso, timeZone }) =>
              CalendarScreenMsg.TodayLoaded({ todayIso, timeZone }),
            ),
          ),
        );
      }
      const nextIso = $.model.todayIso;
      if (nextIso === $.model.anchorIso && $.model.anchorReady) {
        return $.model;
      }
      return $.evolve({ anchorIso: nextIso, anchorReady: true, errorBanner: null }).run(
        syncCalendarUrl($.props.workspace, $.model.viewMode, nextIso, true, $.model.rules),
      );
    },
    FocusedWeekDay: ($, { iso }) => {
      const parsed = parseIsoDate(iso);
      if (parsed === null) {
        return $.model;
      }
      const nextIso = formatIsoDate(parsed);
      return $.evolve({
        viewMode: "week" as const,
        anchorIso: nextIso,
        anchorReady: true,
        errorBanner: null,
      }).run(syncCalendarUrl($.props.workspace, "week", nextIso, true, $.model.rules));
    },
    SyncedExternalSearch: ($, { view, date, filter }) => {
      const nextView = normalizeCalendarView(view);
      const parsedDate = parseIsoDate(date);
      const nextAnchorIso =
        parsedDate !== null ? formatIsoDate(parsedDate) : ($.model.todayIso ?? $.model.anchorIso);
      const nextAnchorReady = parsedDate !== null || $.model.todayIso !== null;
      const nextRules = parseCalendarUrlFilters(filter);
      const sameView = nextView === $.model.viewMode;
      const sameAnchor =
        nextAnchorIso === $.model.anchorIso && nextAnchorReady === $.model.anchorReady;
      const sameFilters =
        (serializeFilters(nextRules) ?? null) === (serializeFilters($.model.rules) ?? null);
      if (sameView && sameAnchor && sameFilters) {
        return $.model;
      }
      return $.evolve({
        viewMode: nextView,
        anchorIso: nextAnchorIso,
        anchorReady: nextAnchorReady,
        rules: [...nextRules],
      });
    },
    SetFilterOpen: ($, { open }) => $.evolve({ filterOpen: open }),
    ToggledFilterValue: ($, { facet, value }) => {
      const rules = toggleFilterValue($.model.rules, facet, value);
      return $.evolve({ rules: [...rules] }).run(
        syncCalendarUrl(
          $.props.workspace,
          $.model.viewMode,
          $.model.anchorIso,
          $.model.anchorReady,
          rules,
        ),
      );
    },
    ToggledFilterOperator: ($, { facet }) => {
      const rules = toggleFilterOperator($.model.rules, facet);
      return $.evolve({ rules: [...rules] }).run(
        syncCalendarUrl(
          $.props.workspace,
          $.model.viewMode,
          $.model.anchorIso,
          $.model.anchorReady,
          rules,
        ),
      );
    },
    RemovedFilterFacet: ($, { facet }) => {
      const rules = removeFilterFacet($.model.rules, facet);
      return $.evolve({ rules: [...rules] }).run(
        syncCalendarUrl(
          $.props.workspace,
          $.model.viewMode,
          $.model.anchorIso,
          $.model.anchorReady,
          rules,
        ),
      );
    },
    ClearedFilters: ($) =>
      $.evolve({ rules: [] }).run(
        syncCalendarUrl(
          $.props.workspace,
          $.model.viewMode,
          $.model.anchorIso,
          $.model.anchorReady,
          [],
        ),
      ),
    ToggledInspector: ($) => {
      const nextOpen = !$.model.inspectorOpen;
      if (!nextOpen) {
        return $.evolve({ inspectorOpen: false }).send(
          PostPreviewProvider,
          PostPreviewMessage.Cleared(),
        );
      }
      const { rows } = extractRowsAndRoster($.queries);
      const selected =
        ($.model.activeId !== null
          ? rows.find((row) => row.postId === $.model.activeId)
          : undefined) ?? rows[0];
      const base = $.evolve({
        inspectorOpen: true,
        activeId: selected?.postId ?? $.model.activeId,
      });
      return selected === undefined
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: selected }));
    },
    ClosedInspector: ($) =>
      $.evolve({ inspectorOpen: false }).send(PostPreviewProvider, PostPreviewMessage.Cleared()),
    SelectedPost: ($, { postId }) => {
      const { rows } = extractRowsAndRoster($.queries);
      const row = rows.find((item) => item.postId === postId) ?? null;
      return $.evolve({
        activeId: postId,
        inspectorOpen: true,
        filterOpen: false,
      }).send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },
    OpenedComposer: ($, { defaultScheduleAt }) => {
      const step = $.evolve({
        composerOpen: true,
        composerSeq: (seq) => seq + 1,
        composerDefaultScheduleAt: defaultScheduleAt,
        filterOpen: false,
      });
      return $.reads.compose === true
        ? step.send(ComposeUiProvider, ComposeUiMessage.Consumed())
        : step;
    },
    ClosedComposer: ($) => $.evolve({ composerOpen: false, composerDefaultScheduleAt: null }),
    CreatedPost: ($, { postId }) =>
      $.evolve({
        activeId: postId,
        inspectorOpen: true,
        errorBanner: null,
      }),
    LoadedMore: ($) => $.loadMore("list"),
    InspectorRequestedApprove: ($, { postId, requestId, subjectHash }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "approve" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: (entries) => [...entries, pending],
        errorBanner: null,
      }).run(
        matchCalendarMutation(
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
        pendingInspectorActions: (entries) => [...entries, pending],
        errorBanner: null,
      }).run(
        matchCalendarMutation(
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
        pendingInspectorActions: (entries) => [...entries, pending],
        errorBanner: null,
      }).run(
        matchCalendarMutation(PublishingUI.UnschedulePost.make({ input: { postId } }), pending),
      );
    },
    InspectorRequestedCancel: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "cancel" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: (entries) => [...entries, pending],
        errorBanner: null,
      }).run(matchCalendarMutation(PublishingUI.CancelPost.make({ input: { postId } }), pending));
    },
    InspectorRequestedDelete: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "delete" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: (entries) => [...entries, pending],
        errorBanner: null,
      }).run(matchCalendarMutation(PublishingUI.DeletePost.make({ input: { postId } }), pending));
    },
    MutationSettled: ($, { ok, error, denial, pending }) => {
      const cleared =
        pending === null
          ? $.model
          : {
              ...$.model,
              pendingInspectorActions: $.model.pendingInspectorActions.filter(
                (entry) => entry.seq !== pending.seq,
              ),
            };
      if (denial !== null) {
        if (cleared.handledDenial === denial) {
          return $.set(cleared);
        }
        const next = $.set({ ...cleared, handledDenial: denial });
        if (denial === "Unauthorized") {
          return next.send(AuthProvider, AuthMessage.SignOutRequested());
        }
        if (denial === "WorkspaceNotFound") {
          return next.emit(
            CalendarScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
          );
        }
        return next.evolve({ errorBanner: t("auth.verificationRequired") });
      }
      return $.set({ ...cleared, errorBanner: ok ? null : error });
    },
    DismissedError: ($) => $.evolve({ errorBanner: null }),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    PressedEscape: ($) => {
      if ($.model.filterOpen) {
        return $.evolve({ filterOpen: false });
      }
      if ($.model.inspectorOpen) {
        return $.evolve({ inspectorOpen: false }).send(
          PostPreviewProvider,
          PostPreviewMessage.Cleared(),
        );
      }
      return $.model;
    },
    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return next.emit(
          CalendarScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
        );
      }
      return next.evolve({ errorBanner: t("auth.verificationRequired") });
    },
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery(CALENDAR_WIDE_QUERY, (isWide) =>
      CalendarScreenMsg.ViewportChanged({ isWide }),
    ),
    ...(model.composerOpen
      ? []
      : [
          HtmlSubscription.keySequences(
            [
              {
                key: "c",
                message: CalendarScreenMsg.OpenedComposer({ defaultScheduleAt: null }),
              },
              { key: "t", message: CalendarScreenMsg.JumpedToday() },
              { key: "m", message: CalendarScreenMsg.SelectedView({ view: "month" }) },
              { key: "w", message: CalendarScreenMsg.SelectedView({ view: "week" }) },
              {
                key: "i",
                mod: true,
                whileModal: model.inspectorOpen,
                whileTyping: true,
                message: CalendarScreenMsg.ToggledInspector(),
              },
              ...(model.inspectorOpen && !model.filterOpen
                ? [{ key: "Escape", message: CalendarScreenMsg.PressedEscape() }]
                : []),
            ],
            { preventDefault: true },
          ),
        ]),
  ],
  view: (h, model) => {
    const listRes = h.queries.list;
    const listData = Option.getOrUndefined(AsyncResult.value(listRes));
    const { rows, roster } = extractRowsAndRoster(h.queries);
    const rosterSummaries = rosterSummaryMapOf(roster);
    const activeChannels = activeChannelsOfRoster(roster);

    const { anchor, days } = daysForModel(model);
    const dayIsoSet = new Set(days.map((day) => day.iso));

    // Keep only posts that fall inside the visible calendar window.
    const periodRows = rows.filter(
      (row) =>
        row.scheduledAt !== null &&
        dayIsoSet.has(localDateKeyOfUtc(row.scheduledAt, model.timeZone)),
    );

    const facets = buildCalendarFacets(roster);
    const filteredRows = applyFilters(periodRows, model.rules, facets);
    const facetViews = buildFacetViews(periodRows, model.rules, facets);

    const postsByDay = new Map<string, Array<PostRow>>();
    for (const day of days) {
      postsByDay.set(day.iso, []);
    }
    for (const row of filteredRows) {
      if (row.scheduledAt === null) {
        continue;
      }
      const key = localDateKeyOfUtc(row.scheduledAt, model.timeZone);
      const bucket = postsByDay.get(key);
      if (bucket !== undefined) {
        bucket.push(row);
      }
    }

    const inspectedPost =
      model.activeId !== null
        ? (filteredRows.find((row) => row.postId === model.activeId) ??
          rows.find((row) => row.postId === model.activeId))
        : undefined;

    const listFailedWithoutCache = AsyncResult.isFailure(listRes) && listData === undefined;
    const listLoadingInitial =
      !model.anchorReady || (listRes._tag === "Initial" && listRes.waiting);
    const loadMoreState = listData?.more;
    const periodHeading = formatPeriodHeading(model.viewMode, anchor, days);

    const externalSyncKey = `${h.props.initialView ?? ""}|${h.props.initialDate ?? ""}|${h.props.initialFilter ?? ""}`;

    const renderPostPill = (row: PostRow, compact: boolean) => {
      const status = displayStatusOf(row);
      const timeLabel =
        row.scheduledAt === null
          ? ""
          : formatShortTime(DateTime.toEpochMillis(row.scheduledAt), model.timeZone);
      const title = titleOfRow(row);
      const isSelected = model.inspectorOpen && model.activeId === row.postId;
      const ariaLabel = `${status.label}${timeLabel === "" ? "" : `, ${timeLabel}`}: ${title}`;

      if (compact) {
        return h.button
          .key(`cal-pill-${row.postId}`)
          .attrs({
            type: "button",
            "aria-label": ariaLabel,
            "aria-pressed": isSelected ? "true" : "false",
          })
          .class(
            cn(
              "group/pill flex w-full cursor-pointer items-center gap-1.5 rounded-[5px] px-1.5 py-1 " +
                "text-left text-[11px] leading-tight transition-[background-color,box-shadow] duration-120",
              isSelected
                ? "bg-surface-tab-active text-ink-primary ring-1 ring-brand/60"
                : "bg-surface-control text-ink-primary hover:bg-surface-active",
            ),
          )
          .on("click", CalendarScreenMsg.SelectedPost({ postId: row.postId }))
          .children(
            BadgeDot(h, status.color),
            timeLabel === ""
              ? undefined
              : h.span
                  .class("shrink-0 text-[10px] font-medium text-ink-tertiary tabular-nums")
                  .children(timeLabel),
            h.span.class("min-w-0 flex-1 truncate font-medium").children(title),
          );
      }

      const primaryAccountId = row.socialAccountIds[0];
      const channel =
        primaryAccountId === undefined ? null : channelSummaryOf(primaryAccountId, roster);

      return h.button
        .key(`cal-card-${row.postId}`)
        .attrs({
          type: "button",
          "aria-label": ariaLabel,
          "aria-pressed": isSelected ? "true" : "false",
        })
        .class(
          cn(
            "flex w-full cursor-pointer flex-col gap-1.5 rounded-control border-[0.5px] p-2 text-left " +
              "transition-[background-color,border-color,box-shadow] duration-120",
            isSelected
              ? "border-brand bg-surface-tab-active shadow-xs"
              : "border-hairline bg-canvas hover:bg-surface-subtle",
          ),
        )
        .on("click", CalendarScreenMsg.SelectedPost({ postId: row.postId }))
        .children(
          h.div
            .class("flex items-center justify-between gap-1.5")
            .children(
              Badge(h).children(BadgeDot(h, status.color), status.label),
              timeLabel === ""
                ? undefined
                : h.span
                    .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                    .children(timeLabel),
            ),
          h.p
            .class("m-0 line-clamp-2 text-xs leading-snug font-medium break-words text-ink-primary")
            .children(title),
          channel === null
            ? undefined
            : h.div
                .class("flex items-center gap-1 text-[11px] text-ink-tertiary")
                .children(
                  BadgeDot(h, channel.color),
                  h.span.class("min-w-0 truncate").children(channel.label),
                  row.socialAccountIds.length > 1
                    ? h.span
                        .class("shrink-0 tabular-nums")
                        .children(`+${row.socialAccountIds.length - 1}`)
                    : undefined,
                ),
        );
    };

    const renderDayAddButton = (day: CalendarDayCell, alwaysVisible = false) =>
      h.button
        .attrs({
          type: "button",
          "aria-label": t("calendar.scheduleOn", { date: formatFullDate(day.utcMidnightMs) }),
        })
        .class(
          cn(
            "inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full " +
              "text-ink-tertiary transition-[opacity,background-color,color] duration-120 " +
              "hover:bg-surface-active hover:text-ink-primary focus-visible:opacity-100",
            alwaysVisible ? "opacity-100" : "opacity-0 group-hover/day:opacity-100",
          ),
        )
        .on("click", CalendarScreenMsg.OpenedComposer({ defaultScheduleAt: `${day.iso}T09:00` }))
        .children(icon(h, Plus, { class: "size-3" }));

    const renderMonthGrid = () =>
      h.div
        .attrs({ role: "region", "aria-label": periodHeading })
        .class("flex min-h-0 flex-1 flex-col overflow-hidden")
        .children(
          h.div
            .class("grid shrink-0 grid-cols-7 border-b-[0.5px] border-hairline bg-canvas")
            .children(
              ...WEEKDAY_HEADER_MS.map((ms, index) =>
                h.div
                  .key(`weekday-${index}`)
                  .class("px-2.5 py-1.5 text-[11px] font-medium text-ink-tertiary select-none")
                  .children(formatWeekdayShort(ms)),
              ),
            ),
          h.div.class("grid min-h-0 flex-1 auto-rows-fr grid-cols-7 overflow-y-auto").children(
            ...days.map((day, index) => {
              const dayPosts = postsByDay.get(day.iso) ?? [];
              const visiblePills = dayPosts.slice(0, MAX_MONTH_PILLS_PER_DAY);
              const overflowCount = dayPosts.length - visiblePills.length;
              const isToday = model.todayIso === day.iso;
              const isLastCol = (index + 1) % 7 === 0;

              return h.div
                .key(`month-day-${day.iso}`)
                .attrs({ "data-calendar-day": day.iso })
                .class(
                  cn(
                    "group/day flex min-h-[112px] min-w-0 flex-col gap-1 border-b-[0.5px] border-hairline p-1.5",
                    isLastCol ? undefined : "border-r-[0.5px]",
                    day.inCurrentMonth ? "bg-canvas" : "bg-surface-subtle/40",
                  ),
                )
                .children(
                  h.div
                    .class("flex items-center justify-between gap-1 px-0.5")
                    .children(
                      h.span
                        .class(
                          cn(
                            "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums select-none",
                            isToday
                              ? "bg-brand text-brand-foreground"
                              : day.inCurrentMonth
                                ? "text-ink-secondary"
                                : "text-ink-tertiary/70",
                          ),
                        )
                        .children(
                          day.day === 1 ? formatCivilShortDate(day.utcMidnightMs) : String(day.day),
                        ),
                      renderDayAddButton(day),
                    ),
                  h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
                    ...visiblePills.map((post) => renderPostPill(post, true)),
                    overflowCount > 0
                      ? h.button
                          .attrs({ type: "button" })
                          .class(
                            "w-fit cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium " +
                              "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                          )
                          .on("click", CalendarScreenMsg.FocusedWeekDay({ iso: day.iso }))
                          .children(t("calendar.morePosts", { count: overflowCount }))
                      : undefined,
                  ),
                );
            }),
          ),
        );

    const renderWeekGrid = () =>
      h.div
        .attrs({ role: "region", "aria-label": periodHeading })
        .class("flex min-h-0 flex-1 flex-col overflow-hidden")
        .children(
          h.div.class("grid min-h-0 flex-1 grid-cols-7 overflow-y-auto").children(
            ...days.map((day, index) => {
              const dayPosts = postsByDay.get(day.iso) ?? [];
              const isToday = model.todayIso === day.iso;
              const isLastCol = index === days.length - 1;
              return h.div
                .key(`week-day-${day.iso}`)
                .attrs({ "data-calendar-day": day.iso })
                .class(
                  cn(
                    "group/day flex min-h-full min-w-0 flex-col border-hairline bg-canvas",
                    isLastCol ? undefined : "border-r-[0.5px]",
                  ),
                )
                .children(
                  h.div
                    .class(
                      "sticky top-0 z-10 flex items-center justify-between gap-1 border-b-[0.5px] " +
                        "border-hairline bg-canvas px-2.5 py-2 select-none",
                    )
                    .children(
                      h.div
                        .class("flex items-center gap-1.5")
                        .children(
                          h.span
                            .class("text-[11px] font-medium text-ink-tertiary")
                            .children(formatWeekdayShort(day.utcMidnightMs)),
                          h.span
                            .class(
                              cn(
                                "inline-flex size-5 items-center justify-center rounded-full text-xs font-medium tabular-nums",
                                isToday ? "bg-brand text-brand-foreground" : "text-ink-primary",
                              ),
                            )
                            .children(String(day.day)),
                        ),
                      renderDayAddButton(day, true),
                    ),
                  h.div
                    .class("flex flex-1 flex-col gap-1.5 p-2")
                    .children(
                      ...(dayPosts.length > 0
                        ? dayPosts.map((post) => renderPostPill(post, false))
                        : [
                            h.p
                              .class("m-0 py-4 text-center text-[11px] text-ink-tertiary/60")
                              .children("—"),
                          ]),
                    ),
                );
            }),
          ),
        );

    const renderMobileAgenda = () => {
      const agendaDays = days.filter((day) => {
        const count = (postsByDay.get(day.iso) ?? []).length;
        return model.viewMode === "week" ? true : count > 0 || model.todayIso === day.iso;
      });

      if (filteredRows.length === 0 && model.viewMode === "month") {
        return h.div
          .class(
            "flex flex-1 flex-col overflow-y-auto px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))]",
          )
          .children(
            Empty(h, {
              illustration: EmptyCalendarIllustration(h),
              title:
                model.rules.length > 0
                  ? t("calendar.filteredEmptyTitle")
                  : t("calendar.emptyTitle"),
              description:
                model.rules.length > 0
                  ? t("calendar.filteredEmptyDescription")
                  : t("calendar.emptyDescription"),
              action:
                model.rules.length > 0
                  ? Button(h, {
                      variant: "secondary",
                      size: "sm",
                      onPress: CalendarScreenMsg.ClearedFilters(),
                    }).children(t("collection.filterClearFilters"))
                  : Button(h, {
                      variant: "default",
                      size: "sm",
                      onPress: CalendarScreenMsg.OpenedComposer({ defaultScheduleAt: null }),
                    }).children(t("posts.new")),
            }),
          );
      }

      return h.div
        .attrs({ role: "region", "aria-label": periodHeading })
        .class(
          "flex flex-1 flex-col gap-2 overflow-y-auto px-2 py-2 pb-[calc(5.5rem+env(safe-area-inset-bottom))]",
        )
        .children(
          ...agendaDays.map((day) => {
            const dayPosts = postsByDay.get(day.iso) ?? [];
            const isToday = model.todayIso === day.iso;
            return h.section
              .key(`agenda-day-${day.iso}`)
              .class(
                "flex flex-col gap-1.5 rounded-control border-[0.5px] border-hairline bg-canvas p-2.5",
              )
              .children(
                h.div
                  .class("flex items-center justify-between gap-2")
                  .children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span
                          .class(
                            cn("text-xs font-medium", isToday ? "text-brand" : "text-ink-primary"),
                          )
                          .children(formatFullDate(day.utcMidnightMs)),
                        isToday
                          ? Badge(h, { variant: "brand" }).children(t("calendar.today"))
                          : undefined,
                      ),
                    renderDayAddButton(day, true),
                  ),
                dayPosts.length === 0
                  ? h.p
                      .class("m-0 text-xs text-ink-tertiary")
                      .children(t("calendar.agendaEmptyDay"))
                  : h.div
                      .class("flex flex-col gap-1.5")
                      .children(...dayPosts.map((post) => renderPostPill(post, false))),
              );
          }),
        );
    };

    const periodBar = h.div
      .class(
        "flex h-9 shrink-0 items-center justify-between gap-2 border-t-[0.5px] border-hairline " +
          "bg-canvas px-3 select-none",
      )
      .children(
        h.h2
          .class("m-0 truncate text-[13px] font-medium text-ink-primary tabular-nums")
          .children(periodHeading),
        h.div.class("flex shrink-0 items-center gap-1").children(
          Button(h, {
            variant: "pill-ghost",
            size: "icon-xs",
            onPress: CalendarScreenMsg.SteppedPeriod({ delta: -1 }),
          })
            .attr("aria-label", t("calendar.previous"))
            .children(icon(h, ChevronLeft, { class: "size-3.5" })),
          Button(h, {
            variant: "pill",
            size: "pill",
            onPress: CalendarScreenMsg.JumpedToday(),
          }).children(t("calendar.today")),
          Button(h, {
            variant: "pill-ghost",
            size: "icon-xs",
            onPress: CalendarScreenMsg.SteppedPeriod({ delta: 1 }),
          })
            .attr("aria-label", t("calendar.next"))
            .children(icon(h, ChevronRight, { class: "size-3.5" })),
        ),
      );

    const periodCountLabel =
      filteredRows.length === 1
        ? t("calendar.postsInPeriodSingular")
        : t("calendar.postsInPeriodPlural", { count: filteredRows.length });

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CalendarUrlSync(h, {
        key: `calendar-url-sync-${externalSyncKey}`,
        props: {
          view: h.props.initialView ?? null,
          date: h.props.initialDate ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, date, filter }) =>
            CalendarScreenMsg.SyncedExternalSearch({ view, date, filter }),
        },
      }),
      h.reads.compose === true
        ? ComposeAutoOpener(h, {
            key: "calendar-compose-auto-opener",
            onEmit: {
              Triggered: () => CalendarScreenMsg.OpenedComposer({ defaultScheduleAt: null }),
            },
          })
        : undefined,
      CollectionHeader(h, {
        title: t("calendar.title"),
        count: filteredRows.length,
        favorite: model.favorite,
        onToggleFavorite: CalendarScreenMsg.ToggledFavorite(),
        primaryAction: {
          label: t("posts.new"),
          onPress: CalendarScreenMsg.OpenedComposer({ defaultScheduleAt: null }),
        },
        tabs: viewTabs,
        activeTab: model.viewMode,
        onSelectTab: (id) => CalendarScreenMsg.SelectedView({ view: id }),
        filterControl: FilterMenuPopover(h, {
          key: "calendar-filter-popover",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => CalendarScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => CalendarScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) =>
              CalendarScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: CalendarScreenMsg.ToggledInspector(),
        onOpenAgent: CalendarScreenMsg.OpenedPalette(),
      }),
      periodBar,
      model.errorBanner === null
        ? undefined
        : h.div
            .attrs({ role: "alert" })
            .class(
              "mx-2 mb-1.5 flex items-center justify-between gap-2 rounded-control " +
                "bg-danger-soft px-3 py-2 text-xs text-danger-text",
            )
            .children(
              h.span
                .class("flex min-w-0 items-center gap-1.5 break-words")
                .children(icon(h, AlertCircle, { class: "size-3.5 shrink-0" }), model.errorBanner),
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                onPress: CalendarScreenMsg.DismissedError(),
              })
                .attr("aria-label", t("posts.error.dismiss"))
                .children(icon(h, X, { class: "size-3" })),
            ),
      ActiveFilterCard(h, {
        key: "calendar-active-filters",
        props: { facets: [...facetViews], rules: [...model.rules] },
        onEmit: {
          ToggledOperator: ({ facet }) => CalendarScreenMsg.ToggledFilterOperator({ facet }),
          ToggledValue: ({ facet, value }) =>
            CalendarScreenMsg.ToggledFilterValue({ facet, value }),
          RemovedFacet: ({ facet }) => CalendarScreenMsg.RemovedFilterFacet({ facet }),
          ClearedAll: () => CalendarScreenMsg.ClearedFilters(),
        },
      }),
      h.div
        .class("relative flex min-h-0 flex-1 overflow-hidden border-t-[0.5px] border-hairline")
        .children(
          h.div.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
            listFailedWithoutCache
              ? Empty(h, {
                  illustration: EmptyCalendarIllustration(h),
                  title: t("calendar.error.load"),
                  description: t("workspace.offlineDescription"),
                })
              : listLoadingInitial
                ? h.div
                    .attrs({ role: "status", "aria-live": "polite" })
                    .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
                    .children(t("calendar.loading"))
                : h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
                    model.isWide
                      ? model.viewMode === "week"
                        ? renderWeekGrid()
                        : renderMonthGrid()
                      : renderMobileAgenda(),
                    (loadMoreState !== undefined && loadMoreState._tag !== "End") || listRes.waiting
                      ? h.div
                          .class(
                            "flex shrink-0 items-center justify-between gap-2 border-t-[0.5px] " +
                              "border-hairline bg-canvas px-3 py-1.5 text-xs text-ink-tertiary",
                          )
                          .children(
                            h.span
                              .class("tabular-nums")
                              .children(listRes.waiting ? t("common.loading") : periodCountLabel),
                            loadMoreState !== undefined && loadMoreState._tag !== "End"
                              ? Button(h, {
                                  variant: "secondary",
                                  size: "sm",
                                  loading: loadMoreState._tag === "Loading",
                                  onPress: CalendarScreenMsg.LoadedMore(),
                                }).children(t("calendar.loadMore"))
                              : undefined,
                          )
                      : undefined,
                  ),
          ),
          SplitInspector(h, {
            key: "calendar-inspector",
            props: {
              open: model.inspectorOpen,
              title:
                inspectedPost !== undefined
                  ? titleOfRow(inspectedPost)
                  : t("collection.inspector.title"),
              ...(inspectedPost !== undefined
                ? { subtitle: shortEntityCode(inspectedPost.postId) }
                : {}),
            },
            onEmit: {
              RequestedClose: () => CalendarScreenMsg.ClosedInspector(),
              SelectedTab: () => undefined,
            },
            slots: {
              body:
                !model.inspectorOpen || inspectedPost === undefined
                  ? h.p
                      .class("m-0 py-8 text-center text-xs text-ink-tertiary")
                      .children(t("collection.inspector.empty"))
                  : PostInspectorPanel(h, {
                      key: `calendar-post-inspector-${inspectedPost.postId}`,
                      props: {
                        postId: inspectedPost.postId,
                        roster: rosterSummaries,
                        pendingAction:
                          model.pendingInspectorActions.find(
                            (entry) => entry.postId === inspectedPost.postId,
                          )?.action ?? null,
                      },
                      onEmit: {
                        RequestedApprove: ({ postId, requestId, subjectHash }) =>
                          CalendarScreenMsg.InspectorRequestedApprove({
                            postId,
                            requestId,
                            subjectHash,
                          }),
                        RequestedReject: ({ postId, requestId, subjectHash }) =>
                          CalendarScreenMsg.InspectorRequestedReject({
                            postId,
                            requestId,
                            subjectHash,
                          }),
                        RequestedUnschedule: ({ postId }) =>
                          CalendarScreenMsg.InspectorRequestedUnschedule({ postId }),
                        RequestedCancel: ({ postId }) =>
                          CalendarScreenMsg.InspectorRequestedCancel({ postId }),
                        RequestedDelete: ({ postId }) =>
                          CalendarScreenMsg.InspectorRequestedDelete({ postId }),
                        DomainDenied: ({ tag }) => CalendarScreenMsg.DetectedDenial({ tag }),
                      },
                    }),
            },
          }),
        ),
      QuickPostDialog(h, {
        key: `calendar-quick-composer-${model.composerSeq}`,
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
          RequestedClose: () => CalendarScreenMsg.ClosedComposer(),
          CreatedPost: ({ postId }) => CalendarScreenMsg.CreatedPost({ postId }),
          DomainDenied: ({ tag }) => CalendarScreenMsg.DetectedDenial({ tag }),
        },
      }),
    );
  },
});
