import { DateTime, Option } from "effect";
import { Html } from "effect/ui/html";
import { ChevronLeft, ChevronRight, Plus } from "lucide";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { icon } from "peal-ui/effect/icon";
import { uiBadge, uiButton, uiStatusDot, uiToggleGroup } from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import type { Translator } from "#i18n/translator.ts";
import {
  isFiltering as isCalendarFiltering,
  knownFilter,
  withChoice,
} from "#posts/calendar-filter.ts";
import type { CalendarFilter } from "#posts/calendar-filter.ts";
import { calendarQueryOf } from "#posts/calendar-query.ts";
import type { CalendarView } from "#posts/calendar-query.ts";
import {
  dayRows,
  offsetChangesOn,
  queueSlotsOn,
  slotHolders,
  slotStartOf,
} from "#posts/day-rows.ts";
import { calendarLayoutQuery } from "#posts/posts-layout.ts";
import { startAtOf } from "#posts/start-time.ts";
import { addDays, dateKey, parseDate, wallClockOf, weekdayOf } from "#posts/zoned-time.ts";
import type { CalendarDate } from "#posts/zoned-time.ts";
import { everyPlaced, isPlaced, spanKey } from "#publishing/listing.ts";
import { localizePath } from "#routes.ts";

export interface CalendarChannelOption {
  readonly id: string;
  readonly label: string;
}

const weekDatesAround = (date: CalendarDate): readonly CalendarDate[] => {
  const offset = weekdayOf(date) - 1;
  const monday = addDays(date, -offset);

  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
};

const monthDatesOf = (date: CalendarDate): readonly CalendarDate[] => {
  const first: CalendarDate = { day: 1, month: date.month, year: date.year };
  const startOffset = weekdayOf(first) - 1;
  const start = addDays(first, -startOffset);

  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
};

const dateToUtcNoon = (date: CalendarDate): Date =>
  DateTime.toDateUtc(
    DateTime.makeUnsafe({
      day: date.day,
      hours: 12,
      minutes: 0,
      month: date.month,
      seconds: 0,
      year: date.year,
    }),
  );

const formatTimeInZone = (
  at: DateTime.Utc,
  locale: "en" | "fr",
  timeZone: string,
  withOffset: boolean,
): string => {
  try {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
      ...(withOffset ? { timeZoneName: "shortOffset" } : {}),
    }).format(DateTime.toDateUtc(at));
  } catch {
    return DateTime.formatIso(at).slice(11, 16);
  }
};

/**
 * Renders the Posts Calendar in Month, Week, or Day view using `#posts/calendar-query.ts`,
 * `#posts/calendar-filter.ts`, `#posts/day-rows.ts`, `#posts/zoned-time.ts`, and `#publishing/listing.ts`.
 */
export const renderPostsCalendar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly anchorDate: CalendarDate;
    readonly calendarView: CalendarView;
    readonly channels: readonly CalendarChannelOption[];
    readonly filter: CalendarFilter;
    readonly locale: "en" | "fr";
    readonly onChangeFilter: (filter: CalendarFilter) => Msg;
    readonly onChangeView: (view: CalendarView) => Msg;
    readonly onOpenDay: (dateKeyStr: string) => Msg;
    readonly onShiftDate: (deltaDays: number) => Msg;
    readonly onShiftMonth: (deltaMonths: number) => Msg;
    readonly onToday: Msg;
    readonly postDisplayTitle: (post: PostRow) => string;
    readonly postStatusTone: (status: string, result: string | null) => StatusTone;
    readonly posts: readonly PostRow[];
    readonly timeZone: string;
    readonly today: CalendarDate;
    readonly tr: Translator;
    readonly workspaceId: string;
  },
) => {
  const {
    anchorDate,
    calendarView,
    channels,
    locale,
    postDisplayTitle,
    postStatusTone,
    posts,
    timeZone,
    today,
    tr,
    workspaceId: ws,
  } = options;

  const activeFilter = knownFilter(options.filter, {
    channelIds: channels.map((c) => c.id),
    queueIds: options.filter.queueIds,
    tagIds: options.filter.tagIds,
  });
  const filtering = isCalendarFiltering(activeFilter);

  const visiblePosts = filtering
    ? posts.filter((post) => {
        if (
          activeFilter.channelIds.length > 0 &&
          !post.socialAccountIds.some((id) => activeFilter.channelIds.includes(id))
        ) {
          return false;
        }

        if (
          activeFilter.tagIds.length > 0 &&
          !post.tagIds.some((id) => activeFilter.tagIds.includes(id))
        ) {
          return false;
        }

        if (
          activeFilter.queueIds.length > 0 &&
          (post.queueId === null || !activeFilter.queueIds.includes(post.queueId))
        ) {
          return false;
        }

        return true;
      })
    : posts;

  const hiddenCount = posts.length - visiblePosts.length;
  const todayKeyStr = dateKey(today);
  const anchorKeyStr = dateKey(anchorDate);
  const queryPreview = calendarLayoutQuery(
    calendarQueryOf(
      { date: Option.some(anchorDate), filter: activeFilter, view: calendarView },
      today,
    ),
  );
  const currentSpanKey = spanKey(
    ws,
    DateTime.makeUnsafe(dateToUtcNoon(anchorDate).getTime()),
    DateTime.makeUnsafe(dateToUtcNoon(addDays(anchorDate, 1)).getTime()),
    activeFilter,
  );

  const postsByDay = new Map<string, PostRow[]>();

  for (const post of visiblePosts) {
    const targetAt =
      isPlaced(post) && post.scheduledAt !== null ? post.scheduledAt : post.createdAt;
    const key = Option.match(wallClockOf(targetAt, timeZone), {
      onNone: () => DateTime.formatIsoDateUtc(targetAt),
      onSome: ({ date }) => dateKey(date),
    });
    const list = postsByDay.get(key);

    if (list !== undefined) {
      list.push(post);
    } else {
      postsByDay.set(key, [post]);
    }
  }

  const headerTitle =
    calendarView === "day"
      ? new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
          day: "numeric",
          month: "long",
          timeZone: "UTC",
          weekday: "long",
          year: "numeric",
        }).format(dateToUtcNoon(anchorDate))
      : new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
          month: "long",
          timeZone: "UTC",
          year: "numeric",
        }).format(dateToUtcNoon(anchorDate));

  const toolbar = h.div.class("flex flex-wrap items-center justify-between gap-2").children(
    h.div
      .class("flex items-center gap-2")
      .children(
        h.h2.class("text-sm font-semibold capitalize text-foreground").children(headerTitle),
        hiddenCount > 0 &&
          uiBadge(h, tr.t("Posts.Calendar.hiddenByFilters", { count: hiddenCount }), "secondary"),
      ),
    h.div.class("flex flex-wrap items-center gap-1.5").children(
      uiToggleGroup(h, {
        ariaLabel: tr.t("Posts.Calendar.views"),
        items: [
          { label: tr.t("Posts.Calendar.month"), value: "month" },
          { label: tr.t("Posts.Calendar.week"), value: "week" },
          { label: tr.t("Posts.Calendar.day"), value: "day" },
        ],
        key: `calendar-view-${ws}`,
        onChange: (values) => {
          const picked = values[0];

          return options.onChangeView(
            picked === "day" ? "day" : picked === "week" ? "week" : "month",
          );
        },
        value: [calendarView],
        variant: "pill",
      }),
      uiButton(h, {
        onPress: options.onToday,
        size: "xs",
        variant: "outline",
      }).children(tr.t("Posts.Calendar.today")),
      uiButton(h, {
        ariaLabel:
          calendarView === "day"
            ? tr.t("Posts.Calendar.previousDay")
            : calendarView === "week"
              ? tr.t("Posts.Calendar.previousWeek")
              : tr.t("Posts.Calendar.previousMonth"),
        onPress:
          calendarView === "day"
            ? options.onShiftDate(-1)
            : calendarView === "week"
              ? options.onShiftDate(-7)
              : options.onShiftMonth(-1),
        size: "icon-xs",
        variant: "outline",
      }).children(icon(h, ChevronLeft, "size-3.5")),
      uiButton(h, {
        ariaLabel:
          calendarView === "day"
            ? tr.t("Posts.Calendar.nextDay")
            : calendarView === "week"
              ? tr.t("Posts.Calendar.nextWeek")
              : tr.t("Posts.Calendar.nextMonth"),
        onPress:
          calendarView === "day"
            ? options.onShiftDate(1)
            : calendarView === "week"
              ? options.onShiftDate(7)
              : options.onShiftMonth(1),
        size: "icon-xs",
        variant: "outline",
      }).children(icon(h, ChevronRight, "size-3.5")),
    ),
  );

  const channelFilterBar =
    channels.length > 0
      ? h.div.class("flex flex-wrap items-center gap-1.5").children(
          h.span
            .class("text-ui-xs font-medium text-ink-tertiary")
            .children(
              tr.t("Posts.Calendar.filterChannels", { count: activeFilter.channelIds.length }),
            ),
          ...channels.slice(0, 12).map((ch) => {
            const active = activeFilter.channelIds.includes(ch.id);

            return uiButton(h, {
              className: "rounded-full",
              onPress: options.onChangeFilter({
                ...activeFilter,
                channelIds: withChoice(activeFilter.channelIds, ch.id, !active),
              }),
              pressed: active,
              size: "xs",
              variant: "outline",
            }).children(ch.label);
          }),
          filtering &&
            uiButton(h, {
              onPress: options.onChangeFilter({ channelIds: [], queueIds: [], tagIds: [] }),
              size: "xs",
              variant: "ghost",
            }).children(tr.t("Posts.Calendar.clearFilters")),
        )
      : false;

  if (calendarView === "day") {
    const dayPosts = postsByDay.get(anchorKeyStr) ?? [];
    const placedForDay = dayPosts.map((post) => ({
      at: post.scheduledAt ?? post.createdAt,
      post: { id: post.postId, queueId: post.queueId, row: post },
    }));
    const slots = queueSlotsOn([], anchorDate, timeZone);
    const holders = slotHolders(everyPlaced(posts), DateTime.nowUnsafe());
    const rows = dayRows(placedForDay, slots, holders);
    const dstChange = offsetChangesOn(anchorDate, timeZone);

    return h.div
      .attrs({
        "data-calendar-query": queryPreview,
        "data-calendar-span": currentSpanKey,
        "data-slot": "posts-calendar",
      })
      .class("flex flex-1 flex-col gap-3 p-3")
      .children(
        toolbar,
        channelFilterBar,
        rows.length === 0
          ? h.p
              .class(
                "rounded-card hairline bg-surface-1 p-6 text-center text-ui-xs text-ink-tertiary",
              )
              .children(tr.t("Posts.Calendar.emptyDay"))
          : h.div
              .attrs({ "aria-label": tr.t("Posts.Calendar.dayRows"), role: "list" })
              .class("hairline divide-y divide-hairline-tertiary rounded-card bg-surface-1")
              .children(
                ...rows.map((row) => {
                  const timeLabel = formatTimeInZone(row.at, locale, timeZone, dstChange);
                  const slotStart = slotStartOf(row.at, timeZone);

                  return h.div
                    .key(`day-row-${String(DateTime.toEpochMillis(row.at))}`)
                    .class("flex flex-wrap items-start gap-3 px-4 py-3 text-ui-xs")
                    .children(
                      h.span
                        .class("w-20 shrink-0 font-mono font-medium tabular-nums text-ink-tertiary")
                        .children(timeLabel),
                      h.div.class("flex min-w-0 flex-1 flex-col gap-1.5").children(
                        ...row.posts.map(({ post }) =>
                          h.a
                            .key(post.id)
                            .attr("href", localizePath(`/${ws}/posts/${post.id}`, locale))
                            .class(
                              "hairline flex items-center gap-2 rounded-md bg-surface-2/80 px-2.5 py-1.5 text-foreground hover:bg-surface-3",
                            )
                            .children(
                              uiStatusDot(h, postStatusTone(post.row.status, post.row.result)),
                              h.span
                                .class("truncate font-medium")
                                .children(postDisplayTitle(post.row)),
                            ),
                        ),
                        ...row.openSlots.map((slot) =>
                          Option.match(slotStart, {
                            onNone: () =>
                              h.span
                                .key(`open-${slot.queueId}`)
                                .class("text-ink-tertiary")
                                .children(
                                  tr.t("Posts.Calendar.openSlot", { queue: slot.queueName }),
                                ),
                            onSome: (wall) =>
                              h.a
                                .key(`open-${slot.queueId}`)
                                .attr(
                                  "href",
                                  localizePath(
                                    `/${ws}/posts/new?date=${startAtOf(wall.date, wall.time)}`,
                                    locale,
                                  ),
                                )
                                .class(
                                  "inline-flex items-center gap-1 text-brand underline-offset-4 hover:underline",
                                )
                                .children(
                                  icon(h, Plus, "size-3"),
                                  tr.t("Posts.Calendar.openSlot", { queue: slot.queueName }),
                                ),
                          }),
                        ),
                        ...row.heldSlots.map((slot) =>
                          h.span
                            .key(`held-${slot.queueId}`)
                            .class("italic text-ink-tertiary")
                            .children(tr.t("Posts.Calendar.heldSlot", { queue: slot.queueName })),
                        ),
                      ),
                    );
                }),
              ),
      );
  }

  const days = calendarView === "week" ? weekDatesAround(anchorDate) : monthDatesOf(anchorDate);
  const weekdayLabels = days.slice(0, 7).map((d) =>
    new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
      timeZone: "UTC",
      weekday: "short",
    }).format(dateToUtcNoon(d)),
  );

  return h.div
    .attrs({
      "data-calendar-query": queryPreview,
      "data-calendar-span": currentSpanKey,
      "data-slot": "posts-calendar",
    })
    .class("flex flex-1 flex-col gap-3 p-3")
    .children(
      toolbar,
      channelFilterBar,
      h.div.class("flex-1 overflow-x-auto rounded-card").children(
        h.div
          .class(
            "hairline grid min-w-160 flex-1 grid-cols-7 gap-px overflow-hidden rounded-card bg-hairline-tertiary",
          )
          .children(
            ...weekdayLabels.map((label) =>
              h.div
                .key(`wd-${label}`)
                .class("bg-surface-2/60 px-2.5 py-1.5 text-ui-xs font-medium text-ink-tertiary")
                .children(label),
            ),
            ...days.map((day) => {
              const key = dateKey(day);
              const inMonth = calendarView === "week" || day.month === anchorDate.month;
              const dayPosts = postsByDay.get(key) ?? [];
              const isToday = key === todayKeyStr;

              return h.div
                .key(key)
                .class(
                  inMonth
                    ? "group/day flex min-h-28 flex-col gap-1 bg-surface-1 p-1.5"
                    : "group/day flex min-h-28 flex-col gap-1 bg-canvas/80 p-1.5 opacity-60",
                )
                .children(
                  h.div.class("flex items-center justify-between gap-1").children(
                    uiButton(h, {
                      ariaLabel: tr.t("Posts.Calendar.openDay", { date: key }),
                      className: isToday
                        ? "size-5 rounded-full bg-brand p-0 font-mono text-xs font-semibold tabular-nums text-white"
                        : "h-5 px-1 font-mono text-xs tabular-nums text-ink-tertiary",
                      onPress: options.onOpenDay(key),
                      size: "xs",
                      variant: "ghost",
                    }).children(String(day.day)),
                    h.a
                      .attr("href", localizePath(`/${ws}/posts/new?date=${key}`, locale))
                      .attr("aria-label", `${tr.t("Posts.List.newPost")} (${key})`)
                      .class(
                        "inline-grid size-5 place-items-center rounded-md text-ink-tertiary opacity-100 transition-opacity sm:opacity-0 sm:group-hover/day:opacity-100 focus-visible:opacity-100 hover:bg-surface-3 hover:text-foreground",
                      )
                      .children(icon(h, Plus, "size-3")),
                  ),
                  ...dayPosts.slice(0, calendarView === "week" ? 6 : 3).map((post) =>
                    h.a
                      .key(post.postId)
                      .attr("href", localizePath(`/${ws}/posts/${post.postId}`, locale))
                      .class(
                        "hairline flex items-center gap-1.5 truncate rounded-md bg-surface-2/80 px-1.5 py-0.5 text-ui-xs text-foreground transition-colors hover:bg-surface-3",
                      )
                      .children(
                        uiStatusDot(h, postStatusTone(post.status, post.result)),
                        h.span.class("truncate").children(postDisplayTitle(post)),
                      ),
                  ),
                  dayPosts.length > (calendarView === "week" ? 6 : 3) &&
                    h.span
                      .class("px-1 font-mono text-xs tabular-nums text-ink-tertiary")
                      .children(`+${String(dayPosts.length - (calendarView === "week" ? 6 : 3))}`),
                );
            }),
          ),
      ),
    );
};

export { addDays, dateKey, parseDate };
