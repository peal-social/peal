import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";
import { AlertCircle, ChevronLeft, ChevronRight, Plus } from "lucide";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { PostId } from "peal-domain-shared/Post.id";
import { TimeZone, zoneOf } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { applyFilters, FilterRuleSchema } from "#collection/model";
import {
  addDays,
  addMonths,
  buildMonthGridDays,
  buildWeekDays,
  formatIsoDate,
  formatPeriodHeading,
  localDateKeyOfUtc,
  pad2,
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
import { channelSummaryOf } from "#lib/platforms";
import {
  buildPostFacets,
  detectBrowserTimeZone,
  displayStatusOf,
  titleOfRow,
} from "#screens/post-components";
import {
  PostPreviewMessage,
  PostPreviewProvider,
  PublishingUI,
  SocialAccountsUI,
} from "#sync/domain";
import {
  DenialTagSchema,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyCalendarIllustration } from "#ui/empty-illustrations";

export const CalendarViewModeSchema = Schema.Literals(["month", "week"]);
export type CalendarViewMode = typeof CalendarViewModeSchema.Type;

export const normalizeCalendarView = (raw: string | null | undefined): CalendarViewMode =>
  raw === "week" ? "week" : "month";

const MAX_MONTH_PILLS_PER_DAY = 3;
const FALLBACK_ANCHOR_ISO = "2026-01-01";
const CALENDAR_WIDE_QUERY = "(width > 640px)";
const CalendarRegionRef = Html.ref("PostsCalendarRegion", "div");

const TodayDateCommand = Command.make("peal/posts-calendar/TodayDate", {}, () =>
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

const CalendarDateSync = Html.component({
  name: "PostsCalendarDateSync",
  restore: false,
  props: Schema.Struct({
    date: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
  events: UiSchema.TaggedEnum({
    Changed: { date: Schema.NullOr(Schema.String) },
  }),
}).make({
  init: ($) => $.set(null).emit({ _tag: "Changed", date: $.props.date }),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const filterByPostsTab = (rows: ReadonlyArray<PostRow>, tab: string): ReadonlyArray<PostRow> => {
  switch (tab) {
    case "approval":
      return rows.filter((row) => row.status === "pendingApproval");
    case "scheduled":
      return rows.filter((row) => row.status === "scheduled" || row.status === "publishing");
    case "drafts":
      return rows.filter((row) => row.status === "draft");
    default:
      return rows;
  }
};

const daysForCalendar = (viewMode: CalendarViewMode, anchorIso: string) => {
  const anchor = parseIsoDate(anchorIso) ?? { year: 2026, month: 1, day: 1 };
  return {
    anchor,
    days: viewMode === "week" ? buildWeekDays(anchor) : buildMonthGridDays(anchor),
  };
};

const PostsCalendarPaneProps = Schema.Struct({
  workspaceId: WorkspaceId,
  activeTab: Schema.String,
  rules: Schema.Array(FilterRuleSchema),
  calView: CalendarViewModeSchema,
  anchorDate: Schema.NullOr(Schema.String),
  activePostId: Schema.NullOr(Schema.String),
  inspectorOpen: Schema.Boolean,
  shortcutsEnabled: Schema.Boolean,
});

const PostsCalendarPaneModel = Schema.Struct({
  isWide: Schema.Boolean,
  anchorIso: Schema.String,
  anchorReady: Schema.Boolean,
  todayIso: Schema.NullOr(Schema.String),
  timeZone: TimeZone,
});

const PostsCalendarPaneMsg = UiSchema.TaggedEnum({
  TodayLoaded: { todayIso: Schema.String, timeZone: TimeZone },
  TodayJumpLoaded: { todayIso: Schema.String, timeZone: TimeZone },
  ViewportChanged: { isWide: Schema.Boolean },
  SyncedExternalDate: { date: Schema.NullOr(Schema.String) },
  SelectedView: { view: CalendarViewModeSchema },
  SteppedPeriod: { delta: Schema.Literals([1, -1]) },
  JumpedToday: {},
  FocusedWeekDay: { iso: Schema.String },
  SelectedPost: { postId: PostId },
  RequestedScheduleOn: { defaultScheduleAt: Schema.NullOr(Schema.String) },
  RequestedClearFilters: {},
  LoadedMore: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
});

const PostsCalendarPaneEvents = UiSchema.TaggedEnum({
  ChangedPeriod: { calView: CalendarViewModeSchema, date: Schema.NullOr(Schema.String) },
  ActivatedPost: { postId: PostId, title: Schema.String },
  RequestedScheduleOn: { defaultScheduleAt: Schema.NullOr(Schema.String) },
  RequestedClearFilters: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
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
 * Embedded Calendar layout pane rendered inside `PostsScreen` when
 * `display.layout === "calendar"`. Queries `PublishingUI.List` for the active
 * Month or Week window only while mounted, sharing `PostsScreen`'s view tabs,
 * filters, `SplitInspector`, and `QuickPostDialog`.
 */
export const PostsCalendarPane = Html.component({
  name: "PostsCalendarPane",
  restore: false,
  props: PostsCalendarPaneProps,
  model: PostsCalendarPaneModel,
  message: PostsCalendarPaneMsg,
  events: PostsCalendarPaneEvents,
  queries: {
    list: {
      query: PublishingUI.List,
      args: ({ props, model }) => {
        if (!model.anchorReady) {
          return undefined;
        }
        const { days } = daysForCalendar(props.calView, model.anchorIso);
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
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return PostsCalendarPaneMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return PostsCalendarPaneMsg.ListRecovered();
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
        return denial === null ? undefined : PostsCalendarPaneMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ($) => {
    const parsedInitial = parseIsoDate($.props.anchorDate);
    return $.set({
      isWide: true,
      anchorIso: parsedInitial !== null ? formatIsoDate(parsedInitial) : FALLBACK_ANCHOR_ISO,
      anchorReady: parsedInitial !== null,
      todayIso: null,
      timeZone: Schema.decodeSync(TimeZone)("UTC"),
    }).run(
      TodayDateCommand.make({}).pipe(
        Command.map(({ todayIso, timeZone }) =>
          PostsCalendarPaneMsg.TodayLoaded({ todayIso, timeZone }),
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
    TodayJumpLoaded: ($, { todayIso, timeZone }) =>
      $.evolve({
        todayIso,
        timeZone,
        anchorIso: todayIso,
        anchorReady: true,
      }).emit(PostsCalendarPaneEvents.ChangedPeriod({ calView: $.props.calView, date: todayIso })),
    ViewportChanged: ($, { isWide }) =>
      $.model.isWide === isWide ? $.model : $.evolve({ isWide }),
    SyncedExternalDate: ($, { date }) => {
      const parsed = parseIsoDate(date);
      const nextIso =
        parsed !== null ? formatIsoDate(parsed) : ($.model.todayIso ?? $.model.anchorIso);
      const nextReady = parsed !== null || $.model.todayIso !== null;
      if (nextIso === $.model.anchorIso && nextReady === $.model.anchorReady) {
        return $.model;
      }
      return $.evolve({ anchorIso: nextIso, anchorReady: nextReady });
    },
    SelectedView: ($, { view }) =>
      view === $.props.calView
        ? $.model
        : $.emit(
            PostsCalendarPaneEvents.ChangedPeriod({
              calView: view,
              date: $.model.anchorReady ? $.model.anchorIso : null,
            }),
          ),
    SteppedPeriod: ($, { delta }) => {
      if (!$.model.anchorReady) {
        return $.model;
      }
      const current = parseIsoDate($.model.anchorIso) ?? { year: 2026, month: 1, day: 1 };
      const nextDate =
        $.props.calView === "week" ? addDays(current, delta * 7) : addMonths(current, delta);
      const nextIso = formatIsoDate(nextDate);
      return $.evolve({ anchorIso: nextIso, anchorReady: true }).emit(
        PostsCalendarPaneEvents.ChangedPeriod({ calView: $.props.calView, date: nextIso }),
      );
    },
    JumpedToday: ($) =>
      $.run(
        TodayDateCommand.make({}).pipe(
          Command.map(({ todayIso, timeZone }) =>
            PostsCalendarPaneMsg.TodayJumpLoaded({ todayIso, timeZone }),
          ),
        ),
      ),
    FocusedWeekDay: ($, { iso }) => {
      const parsed = parseIsoDate(iso);
      if (parsed === null) {
        return $.model;
      }
      const nextIso = formatIsoDate(parsed);
      return $.evolve({ anchorIso: nextIso, anchorReady: true })
        .emit(PostsCalendarPaneEvents.ChangedPeriod({ calView: "week", date: nextIso }))
        .run(HtmlCommand.Focus.make({ ref: CalendarRegionRef }).pipe(Command.asNoop));
    },
    SelectedPost: ($, { postId }) => {
      const { rows } = extractRowsAndRoster($.queries);
      const row = rows.find((item) => item.postId === postId) ?? null;
      const title = row === null ? t("collection.inspector.title") : titleOfRow(row);
      const base = $.emit(PostsCalendarPaneEvents.ActivatedPost({ postId, title }));
      return row === null
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },
    RequestedScheduleOn: ($, { defaultScheduleAt }) =>
      $.emit(PostsCalendarPaneEvents.RequestedScheduleOn({ defaultScheduleAt })),
    RequestedClearFilters: ($) => $.emit(PostsCalendarPaneEvents.RequestedClearFilters()),
    LoadedMore: ($) => $.loadMore("list"),
    DetectedDenial: ($, { tag }) => $.emit(PostsCalendarPaneEvents.DetectedDenial({ tag })),
    ListRecovered: ($) => $.emit(PostsCalendarPaneEvents.ListRecovered()),
  },
  subscriptions: ({ props }) => [
    HtmlSubscription.onMediaQuery(CALENDAR_WIDE_QUERY, (isWide) =>
      PostsCalendarPaneMsg.ViewportChanged({ isWide }),
    ),
    ...(props.shortcutsEnabled
      ? [
          HtmlSubscription.keySequences(
            [
              { key: "t", message: PostsCalendarPaneMsg.JumpedToday() },
              { key: "m", message: PostsCalendarPaneMsg.SelectedView({ view: "month" }) },
              { key: "w", message: PostsCalendarPaneMsg.SelectedView({ view: "week" }) },
            ],
            { preventDefault: true },
          ),
        ]
      : []),
  ],
  view: (h, model) => {
    const listRes = h.queries.list;
    const listData = Option.getOrUndefined(AsyncResult.value(listRes));
    const { rows, roster } = extractRowsAndRoster(h.queries);

    const { anchor, days } = daysForCalendar(h.props.calView, model.anchorIso);
    const dayIsoSet = new Set(days.map((day) => day.iso));

    const periodRows = filterByPostsTab(
      rows.filter(
        (row) =>
          row.scheduledAt !== null &&
          dayIsoSet.has(localDateKeyOfUtc(row.scheduledAt, model.timeZone)),
      ),
      h.props.activeTab,
    );

    const facets = buildPostFacets(periodRows, roster, h.props.rules);
    const filteredRows = applyFilters(periodRows, h.props.rules, facets);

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

    const listFailedWithoutCache = AsyncResult.isFailure(listRes) && listData === undefined;
    const listLoadingInitial =
      !model.anchorReady || (listRes._tag === "Initial" && listRes.waiting);
    const loadMoreState = listData?.more;
    const periodHeading = formatPeriodHeading(h.props.calView, anchor, days);
    const periodCountLabel =
      filteredRows.length === 1
        ? t("calendar.postsInPeriodSingular")
        : t("calendar.postsInPeriodPlural", { count: filteredRows.length });

    const renderPostPill = (row: PostRow, compact: boolean) => {
      const status = displayStatusOf(row);
      const timeLabel =
        row.scheduledAt === null
          ? ""
          : formatShortTime(DateTime.toEpochMillis(row.scheduledAt), model.timeZone);
      const title = titleOfRow(row);
      const isSelected = h.props.inspectorOpen && h.props.activePostId === row.postId;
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
          .on("click", PostsCalendarPaneMsg.SelectedPost({ postId: row.postId }))
          .children(
            BadgeDot(h, status.color),
            timeLabel === ""
              ? undefined
              : h.span
                  .class(
                    cn(
                      "shrink-0 text-[10px] font-medium tabular-nums",
                      isSelected ? "text-ink-secondary" : "text-ink-tertiary",
                    ),
                  )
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
        .on("click", PostsCalendarPaneMsg.SelectedPost({ postId: row.postId }))
        .children(
          h.div
            .class("flex flex-wrap items-center justify-between gap-1.5")
            .children(
              Badge(h, { class: "max-w-full" }).children(
                BadgeDot(h, status.color),
                h.span.class("min-w-0 truncate").children(status.label),
              ),
              timeLabel === ""
                ? undefined
                : h.span
                    .class(
                      cn(
                        "shrink-0 text-[11px] tabular-nums",
                        isSelected ? "text-ink-secondary" : "text-ink-tertiary",
                      ),
                    )
                    .children(timeLabel),
            ),
          h.p
            .class("m-0 line-clamp-2 text-xs leading-snug font-medium break-words text-ink-primary")
            .children(title),
          channel === null
            ? undefined
            : h.div
                .class(
                  cn(
                    "flex min-w-0 items-center gap-1 text-[11px]",
                    isSelected ? "text-ink-secondary" : "text-ink-tertiary",
                  ),
                )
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
            "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full " +
              "mobile:size-8 [@media(pointer:coarse)]:size-8 " +
              "text-ink-tertiary transition-[opacity,background-color,color] duration-120 " +
              "hover:bg-surface-active hover:text-ink-primary focus-visible:opacity-100",
            alwaysVisible
              ? "opacity-100"
              : "opacity-0 group-hover/day:opacity-100 group-focus-within/day:opacity-100 [@media(hover:none)]:opacity-100",
          ),
        )
        .on(
          "click",
          PostsCalendarPaneMsg.RequestedScheduleOn({ defaultScheduleAt: `${day.iso}T09:00` }),
        )
        .children(icon(h, Plus, { class: "size-3" }));

    const renderMonthGrid = () =>
      h.div
        .ref(CalendarRegionRef)
        .attrs({ role: "region", "aria-label": periodHeading, tabindex: "-1" })
        .class("flex min-h-0 flex-1 flex-col overflow-x-auto outline-none")
        .children(
          h.div.class("flex min-h-0 min-w-[700px] flex-1 flex-col overflow-hidden").children(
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
                                  : "text-ink-tertiary",
                            ),
                          )
                          .children(
                            day.day === 1
                              ? formatCivilShortDate(day.utcMidnightMs)
                              : String(day.day),
                          ),
                        renderDayAddButton(day),
                      ),
                    h.div.class("flex min-w-0 flex-1 flex-col gap-1").children(
                      ...visiblePills.map((post) => renderPostPill(post, true)),
                      overflowCount > 0
                        ? h.button
                            .attrs({
                              type: "button",
                              "aria-label": t("calendar.morePostsOn", {
                                count: overflowCount,
                                date: formatFullDate(day.utcMidnightMs),
                              }),
                            })
                            .class(
                              "w-fit cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium " +
                                "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
                            )
                            .on("click", PostsCalendarPaneMsg.FocusedWeekDay({ iso: day.iso }))
                            .children(t("calendar.morePosts", { count: overflowCount }))
                        : undefined,
                    ),
                  );
              }),
            ),
          ),
        );

    const renderWeekGrid = () =>
      h.div
        .ref(CalendarRegionRef)
        .attrs({ role: "region", "aria-label": periodHeading, tabindex: "-1" })
        .class("flex min-h-0 flex-1 flex-col overflow-x-auto outline-none")
        .children(
          h.div.class("grid min-h-0 min-w-[840px] flex-1 grid-cols-7 overflow-y-auto").children(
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
                              .attr("aria-hidden", "true")
                              .class("m-0 py-4 text-center text-[11px] text-ink-tertiary")
                              .children("—"),
                          ]),
                    ),
                );
            }),
          ),
        );

    const renderLoadMoreButton = () =>
      loadMoreState !== undefined && loadMoreState._tag !== "End"
        ? h.div.class("flex shrink-0 items-center justify-center px-3 py-2").children(
            Button(h, {
              variant: "pill",
              size: "pill",
              loading: loadMoreState._tag === "Loading",
              onPress: PostsCalendarPaneMsg.LoadedMore(),
            }).children(t("calendar.loadMore")),
          )
        : undefined;

    const renderMobileAgenda = () => {
      const agendaDays = days.filter((day) => {
        const count = (postsByDay.get(day.iso) ?? []).length;
        return h.props.calView === "week" ? true : count > 0 || model.todayIso === day.iso;
      });

      if (filteredRows.length === 0 && h.props.calView === "month") {
        return h.div
          .class(
            "flex flex-1 flex-col overflow-y-auto px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))]",
          )
          .children(
            Empty(h, {
              illustration: EmptyCalendarIllustration(h),
              title:
                h.props.rules.length > 0
                  ? t("calendar.filteredEmptyTitle")
                  : t("calendar.emptyTitle"),
              description:
                h.props.rules.length > 0
                  ? t("calendar.filteredEmptyDescription")
                  : t("calendar.emptyDescription"),
              action:
                h.props.rules.length > 0
                  ? Button(h, {
                      variant: "secondary",
                      size: "sm",
                      onPress: PostsCalendarPaneMsg.RequestedClearFilters(),
                    }).children(t("collection.filterClearFilters"))
                  : Button(h, {
                      variant: "default",
                      size: "sm",
                      onPress: PostsCalendarPaneMsg.RequestedScheduleOn({
                        defaultScheduleAt: null,
                      }),
                    }).children(t("posts.new")),
            }),
            renderLoadMoreButton(),
          );
      }

      return h.div
        .ref(CalendarRegionRef)
        .attrs({ role: "region", "aria-label": periodHeading, tabindex: "-1" })
        .class(
          "flex flex-1 flex-col gap-2 overflow-y-auto px-2 py-2 pb-[calc(5.5rem+env(safe-area-inset-bottom))] outline-none",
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
                        h.h3
                          .class(
                            cn(
                              "m-0 text-xs font-medium",
                              isToday ? "text-brand-soft-foreground" : "text-ink-primary",
                            ),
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
          renderLoadMoreButton(),
        );
    };

    const loadMoreAlert = loadMoreState?._tag === "Failed" ? t("calendar.error.loadMore") : null;

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CalendarDateSync(h, {
        key: `cal-date-sync-${h.props.anchorDate ?? ""}`,
        props: { date: h.props.anchorDate },
        onEmit: {
          Changed: ({ date }) => PostsCalendarPaneMsg.SyncedExternalDate({ date }),
        },
      }),
      // Calendar period toolbar: heading + count (left), Month/Week + < Today > (right)
      h.div
        .class(
          "flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 " +
            "border-t-[0.5px] border-b-[0.5px] border-hairline bg-canvas px-3 py-1.5 select-none",
        )
        .children(
          h.div
            .class("flex min-w-0 items-center gap-2")
            .children(
              h.h2
                .class("m-0 truncate text-[13px] font-medium text-ink-primary tabular-nums")
                .children(periodHeading),
              h.span
                .class("hidden shrink-0 text-xs text-ink-tertiary tabular-nums tablet:inline")
                .children(periodCountLabel),
            ),
          h.div.class("flex shrink-0 items-center gap-2").children(
            h.div
              .attrs({ role: "group", "aria-label": t("calendar.title") })
              .class("inline-flex items-center gap-0.5 rounded-full bg-surface-subtle p-0.5")
              .children(
                Button(h, {
                  variant: h.props.calView === "month" ? "pill-active" : "pill-ghost",
                  size: "pill-compact",
                  class: "mobile:h-8 [@media(pointer:coarse)]:h-8",
                  onPress: PostsCalendarPaneMsg.SelectedView({ view: "month" }),
                })
                  .attr("aria-pressed", h.props.calView === "month" ? "true" : "false")
                  .children(t("calendar.tab.month")),
                Button(h, {
                  variant: h.props.calView === "week" ? "pill-active" : "pill-ghost",
                  size: "pill-compact",
                  class: "mobile:h-8 [@media(pointer:coarse)]:h-8",
                  onPress: PostsCalendarPaneMsg.SelectedView({ view: "week" }),
                })
                  .attr("aria-pressed", h.props.calView === "week" ? "true" : "false")
                  .children(t("calendar.tab.week")),
              ),
            h.div.class("flex items-center gap-1").children(
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                class: "mobile:size-8 [@media(pointer:coarse)]:size-8",
                onPress: PostsCalendarPaneMsg.SteppedPeriod({ delta: -1 }),
              })
                .attr("aria-label", t("calendar.previous"))
                .children(icon(h, ChevronLeft, { class: "size-3.5" })),
              Button(h, {
                variant: "pill",
                size: "pill",
                onPress: PostsCalendarPaneMsg.JumpedToday(),
              }).children(t("calendar.today")),
              Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                class: "mobile:size-8 [@media(pointer:coarse)]:size-8",
                onPress: PostsCalendarPaneMsg.SteppedPeriod({ delta: 1 }),
              })
                .attr("aria-label", t("calendar.next"))
                .children(icon(h, ChevronRight, { class: "size-3.5" })),
            ),
          ),
        ),
      loadMoreAlert === null
        ? undefined
        : Alert(h, {
            variant: "danger",
            role: "alert",
            class:
              "mx-2 mt-1.5 items-center gap-1.5 rounded-control border-0 py-1.5 text-xs [&>svg]:mt-0",
          })
            .key("calendar-load-more-alert")
            .children(icon(h, AlertCircle, { class: "size-3.5 shrink-0" }), loadMoreAlert),
      listLoadingInitial
        ? h.div
            .attrs({ role: "status", "aria-live": "polite" })
            .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
            .children(t("calendar.loading"))
        : listFailedWithoutCache
          ? h.div
              .attrs({ role: "alert" })
              .class("flex flex-1 items-center justify-center p-8 text-xs text-danger-text")
              .children(t("calendar.error.load"))
          : h.div
              .class("flex min-h-0 flex-1 flex-col overflow-hidden")
              .children(
                model.isWide
                  ? h.props.calView === "week"
                    ? renderWeekGrid()
                    : renderMonthGrid()
                  : renderMobileAgenda(),
                model.isWide && loadMoreState !== undefined && loadMoreState._tag !== "End"
                  ? h.div
                      .class("shrink-0 border-t-[0.5px] border-hairline bg-canvas")
                      .children(renderLoadMoreButton())
                  : undefined,
              ),
    );
  },
});
