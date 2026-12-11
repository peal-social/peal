import { DateTime, Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ChevronLeft, ChevronRight, Plus } from "lucide";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { icon } from "peal-ui/effect/icon";
import { TooltipTrigger } from "peal-ui/effect/overlays/tooltip-trigger";
import { buttonClasses, uiButton, uiEmptyState, uiToggleGroup } from "peal-ui/effect/primitives";
import type { StatusTone } from "peal-ui/effect/primitives";
import {
  CalendarMore,
  uiCalendarDay,
  uiCalendarEventList,
  uiCalendarGrid,
  uiCalendarToolbar,
} from "peal-ui/effect/workspace/calendar";
import { calendarPx } from "peal-ui/lib/design-tokens";
import type { Translator } from "#i18n/translator.ts";
import { CalendarEvent } from "#pages/posts/calendar-event.ts";
import { isFiltering as isCalendarFiltering, knownFilter } from "#posts/calendar-filter.ts";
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

const localeTag = (locale: "en" | "fr"): string => (locale === "fr" ? "fr-FR" : "en-US");

const formatDateTimeInZone = (at: DateTime.Utc, locale: "en" | "fr", timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat(localeTag(locale), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(DateTime.toDateUtc(at));
  } catch {
    return DateTime.formatIso(at).slice(0, 16).replace("T", " ");
  }
};

const formatTimeInZone = (
  at: DateTime.Utc,
  locale: "en" | "fr",
  timeZone: string,
  withOffset: boolean,
): string => {
  try {
    return new Intl.DateTimeFormat(localeTag(locale), {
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
    readonly onChangeView: (view: CalendarView) => Msg;
    readonly onOpenDay: (dateKeyStr: string) => Msg;
    readonly onShiftDate: (deltaDays: number) => Msg;
    readonly onShiftMonth: (deltaMonths: number) => Msg;
    readonly onToday: Msg;
    readonly postDisplayTitle: (post: PostRow) => string;
    readonly postStatusTone: (status: string, result: string | null) => StatusTone;
    readonly posts: readonly PostRow[];
    readonly search?: string;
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
    search,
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
  const normalizedSearch = (search ?? "").trim().toLowerCase();
  const hasSearch = normalizedSearch !== "";

  const visiblePosts =
    filtering || hasSearch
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

          if (hasSearch) {
            const firstLine = (post.firstLine ?? "").toLowerCase();
            const title = postDisplayTitle(post).toLowerCase();

            if (
              !firstLine.includes(normalizedSearch) &&
              !title.includes(normalizedSearch) &&
              !post.postId.toLowerCase().includes(normalizedSearch) &&
              !post.status.toLowerCase().includes(normalizedSearch)
            ) {
              return false;
            }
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

  const tag = localeTag(locale);
  const longDate = (date: CalendarDate): string =>
    new Intl.DateTimeFormat(tag, {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
      weekday: "long",
      year: "numeric",
    }).format(dateToUtcNoon(date));
  const monthTitle = new Intl.DateTimeFormat(tag, {
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(dateToUtcNoon(anchorDate));
  const headerTitle = calendarView === "day" ? longDate(anchorDate) : monthTitle;
  const headerDateTime =
    calendarView === "day" ? anchorKeyStr : anchorKeyStr.slice(0, "yyyy-mm".length);

  const shift =
    calendarView === "day"
      ? {
          next: options.onShiftDate(1),
          nextLabel: tr.t("Posts.Calendar.nextDay"),
          previous: options.onShiftDate(-1),
          previousLabel: tr.t("Posts.Calendar.previousDay"),
        }
      : calendarView === "week"
        ? {
            next: options.onShiftDate(7),
            nextLabel: tr.t("Posts.Calendar.nextWeek"),
            previous: options.onShiftDate(-7),
            previousLabel: tr.t("Posts.Calendar.previousWeek"),
          }
        : {
            next: options.onShiftMonth(1),
            nextLabel: tr.t("Posts.Calendar.nextMonth"),
            previous: options.onShiftMonth(-1),
            previousLabel: tr.t("Posts.Calendar.previousMonth"),
          };

  const toolbar = uiCalendarToolbar(h, {
    controls: [
      uiToggleGroup(h, {
        ariaLabel: tr.t("Posts.Calendar.views"),
        fullWidth: false,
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
        size: "toolbar",
        value: [calendarView],
      }),
      uiButton(h, {
        onPress: options.onToday,
        size: "xs",
        variant: "secondary",
      }).children(tr.t("Posts.Calendar.today")),
      h.div
        .attr("data-slot", "calendar-shift")
        .class("flex items-center gap-0.5")
        .children(
          TooltipTrigger(h, {
            key: "calendar-previous",
            onEmit: { Pressed: () => shift.previous },
            props: {
              className: buttonClasses("ghost", "icon-xs"),
              label: shift.previousLabel,
            },
            slots: { content: icon(h, ChevronLeft, "size-3.5") },
          }),
          TooltipTrigger(h, {
            key: "calendar-next",
            onEmit: { Pressed: () => shift.next },
            props: {
              className: buttonClasses("ghost", "icon-xs"),
              label: shift.nextLabel,
            },
            slots: { content: icon(h, ChevronRight, "size-3.5") },
          }),
        ),
    ],
    dateTime: headerDateTime,
    ...(hiddenCount > 0
      ? {
          note: h.span
            .attr("data-slot", "calendar-hidden-note")
            .class("shrink-0 text-ui-xs text-ink-muted")
            .children(tr.t("Posts.Calendar.hiddenByFilters", { count: hiddenCount })),
        }
      : {}),
    title: headerTitle,
  });

  const timeOf = (at: DateTime.Utc, withOffset: boolean): string =>
    formatTimeInZone(at, locale, timeZone, withOffset);
  const whenOf = (post: PostRow): string =>
    isPlaced(post) && post.scheduledAt !== null
      ? formatDateTimeInZone(post.scheduledAt, locale, timeZone)
      : tr.t("PostDetail.notScheduled");
  const eventOf = (post: PostRow, view: "day" | "month" | "week", outside: boolean) =>
    CalendarEvent(h, {
      key: post.postId,
      props: {
        channels: postDisplayTitle(post),
        firstLine: post.firstLine,
        href: localizePath(`/${ws}/posts/${post.postId}`, locale),
        outside,
        tone: postStatusTone(post.status, post.result),
        when: whenOf(post),
        ...(view === "week" && isPlaced(post) && post.scheduledAt !== null
          ? { time: timeOf(post.scheduledAt, false) }
          : {}),
      },
    });

  const frame = <R>(content: View.Input<Msg, R>) =>
    h.div
      .attrs({
        "data-calendar-query": queryPreview,
        "data-calendar-span": currentSpanKey,
        "data-calendar-view": calendarView,
        "data-slot": "posts-calendar",
      })
      .class("flex min-h-0 flex-1 flex-col")
      .children(toolbar, content);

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

    return frame(
      rows.length === 0
        ? uiEmptyState(h, {
            headingLevel: 3,
            title: tr.t("Posts.Calendar.emptyDay"),
            variant: "list",
          })
        : h.ul
            .attrs({
              "aria-label": tr.t("Posts.Calendar.dayRows"),
              "data-slot": "calendar-day-rows",
            })
            .class("border-t border-hairline")
            .children(
              ...rows.map((row) => {
                const slotStart = slotStartOf(row.at, timeZone);

                return h.li
                  .key(`day-row-${String(DateTime.toEpochMillis(row.at))}`)
                  .class("flex items-start gap-3 border-b border-hairline-tertiary px-4 py-2")
                  .children(
                    h.time
                      .attr("datetime", DateTime.formatIso(row.at))
                      .class(
                        "flex h-5 w-20 shrink-0 items-center text-ui-xs tabular-nums text-ink-muted",
                      )
                      .children(timeOf(row.at, dstChange)),
                    h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                      ...row.posts.map(({ post }) => eventOf(post.row, "day", false)),
                      ...row.openSlots.map((slot) =>
                        Option.match(slotStart, {
                          onNone: () =>
                            h.span
                              .key(`open-${slot.queueId}`)
                              .class("flex h-5 items-center text-ui-xs text-ink-muted")
                              .children(tr.t("Posts.Calendar.openSlot", { queue: slot.queueName })),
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
                                "inline-flex h-5 items-center gap-1 self-start text-ui-xs font-medium text-brand-text underline-offset-4 hover:underline",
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
                          .class("flex h-5 items-center text-ui-xs italic text-ink-muted")
                          .children(tr.t("Posts.Calendar.heldSlot", { queue: slot.queueName })),
                      ),
                    ),
                  );
              }),
            ),
    );
  }

  const view = calendarView === "week" ? "week" : "month";
  const days = view === "week" ? weekDatesAround(anchorDate) : monthDatesOf(anchorDate);
  const shown = calendarPx.eventsShown[view];
  const weekdays = days.slice(0, 7).map((d) => ({
    long: new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "long" }).format(
      dateToUtcNoon(d),
    ),
    short: new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "short" }).format(
      dateToUtcNoon(d),
    ),
  }));
  const dayNumberFormat = new Intl.DateTimeFormat(tag, { day: "numeric", timeZone: "UTC" });
  const firstDay = days[0] ?? anchorDate;
  const lastDay = days[days.length - 1] ?? anchorDate;
  const caption =
    view === "week"
      ? new Intl.DateTimeFormat(tag, {
          day: "numeric",
          month: "long",
          timeZone: "UTC",
          year: "numeric",
        }).formatRange(dateToUtcNoon(firstDay), dateToUtcNoon(lastDay))
      : monthTitle;

  const cells = days.map((day) => {
    const key = dateKey(day);
    const outside = view === "month" && day.month !== anchorDate.month;
    const dayPosts = postsByDay.get(key) ?? [];
    const dayName = longDate(day);
    const hidden = dayPosts.length - shown;

    return uiCalendarDay(h, {
      dateTime: key,
      dayNumber: dayNumberFormat.format(dateToUtcNoon(day)),
      events: dayPosts.slice(0, shown).map((post) => eventOf(post, view, outside)),
      newPost: {
        href: localizePath(`/${ws}/posts/new?date=${key}`, locale),
        icon: icon(h, Plus, "size-3"),
        label: tr.t("Posts.Calendar.newPostOn", { date: dayName }),
      },
      onOpen: options.onOpenDay(key),
      openLabel: tr.t("Posts.Calendar.openDay", { date: dayName }),
      outside,
      size: view,
      today: key === todayKeyStr,
      ...(hidden > 0
        ? {
            more: CalendarMore(h, {
              key: `more-${key}`,
              props: {
                ariaLabel: tr.t("Posts.Calendar.showDay", {
                  count: dayPosts.length,
                  date: dayName,
                }),
                dateTime: key,
                heading: dayName,
                label: `+${String(hidden)}`,
              },
              slots: {
                content: uiCalendarEventList(
                  h,
                  dayPosts.map((post) => eventOf(post, "week", false)),
                ),
              },
            }),
          }
        : {}),
    }).key(key);
  });

  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7),
  );

  return frame(uiCalendarGrid(h, { caption, weekdays, weeks }));
};

export { addDays, dateKey, parseDate };
