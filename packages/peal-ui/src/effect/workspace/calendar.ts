import { Schema } from "effect";
import type { View } from "effect/ui";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { cx } from "../cx";
import { uiPopover } from "../overlays";
import { uiStatusDot } from "../primitives/display";
import type { StatusTone } from "../primitives/display";

// The Posts calendar's parts (DESIGN.md, Calendar; `calendarPx`): the
// toolbar line under the view bar, the month and week grid as a table, a
// day's cell, an event row and the "+N" popover of a day's posts.

/**
 * The calendar's toolbar: one `43px` line under the view bar, padded
 * `0 16px`, the title at the start (`regular` at weight `600` on a `23px`
 * line, a `time` with its `datetime`) and the controls at the end, `8px`
 * apart. When the panel is too narrow the controls take a line of their
 * own, still ending at the line's end.
 */
export const uiCalendarToolbar = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    /** The `datetime` of the period the title names: `2026-12`, `2026-12-11`. */
    readonly dateTime: string;
    /** After the title, such as how many posts the filters hide. */
    readonly note?: View.Input<Msg, R>;
    readonly controls: View.Input<Msg, R>;
  },
) =>
  h.div
    .attr("data-slot", "calendar-toolbar")
    .class(
      "flex min-h-(--workspace-view-bar-height) shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-4 py-1.5",
    )
    .children(
      h.div
        .class("flex min-w-0 items-center gap-2")
        .children(
          h.h2
            .attr("data-slot", "calendar-title")
            .class(
              "min-w-0 truncate text-regular leading-5.75 font-semibold text-foreground first-letter:uppercase",
            )
            .children(h.time.attr("datetime", options.dateTime).children(options.title)),
          options.note,
        ),
      h.div
        .attr("data-slot", "calendar-controls")
        .class("ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2")
        .children(options.controls),
    );

/** A weekday's name in the grid's header: short on screen, the whole name for assistive tech. */
export interface CalendarWeekday {
  readonly short: string;
  readonly long: string;
}

/**
 * The month or week grid: a table named by its caption (the month, or the
 * week, for assistive tech only), the weekdays as column headers (`mini` at
 * weight `500` in `--ink-muted`, `28px` tall, no fill), then a row per
 * week of `uiCalendarDay` cells. The cells' `1px` `--hairline` tops draw
 * the line under the header. At least `640px` wide: a narrower panel
 * scrolls it sideways.
 */
export const uiCalendarGrid = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly caption: string;
    readonly weekdays: readonly CalendarWeekday[];
    readonly weeks: readonly (readonly View.Input<Msg, R>[])[];
  },
) =>
  h.div
    .attr("data-slot", "calendar-grid-scroll")
    .class("min-h-0 w-full max-w-full min-w-0 flex-1 overflow-x-auto")
    .children(
      h.table
        .attr("data-slot", "calendar-grid")
        .class("w-full min-w-160 table-fixed border-collapse")
        .children(
          h.caption.class("sr-only").children(options.caption),
          h.thead.children(
            h.tr.children(
              ...options.weekdays.map((weekday) =>
                h.th
                  .key(weekday.long)
                  .attrs({ abbr: weekday.long, scope: "col" })
                  .class("h-7 px-2 text-start align-middle text-ui-xs font-medium text-ink-muted")
                  .children(weekday.short),
              ),
            ),
          ),
          h.tbody.children(
            ...options.weeks.map((week, index) =>
              h.tr.key(`week-${String(index)}`).children(...week),
            ),
          ),
        ),
    );

/**
 * A day of the grid (a `td`): `1px` `--hairline` lines between days,
 * `--surface-2` outside the month shown. At `(8, 8)` its number, `mini` at
 * weight `450`, Geist Sans `tabular-nums`, in a `20px` box: a button that
 * opens the day, `--ink-muted` (`--ink-tertiary` outside the month), and
 * today a `20px` `--brand` circle with its number `micro` at weight `600`
 * in white; today's cell carries `aria-current="date"`. The new-post link
 * sits at the line's end. The events follow `4px` under the number, `2px`
 * apart, inset `4px` from the cell's sides; then the "+N" button. At least
 * `112px` tall in a month, `288px` in a week.
 */
export const uiCalendarDay = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    /** The day's `datetime`: `2026-12-11`. */
    readonly dateTime: string;
    /** The day's number as the page's locale writes it. */
    readonly dayNumber: string;
    /** The number's button: its name ("Open Friday, December 11 in the day view") and message. */
    readonly openLabel: string;
    readonly onOpen: Msg;
    readonly today: boolean;
    /** Outside the month shown. */
    readonly outside: boolean;
    readonly size: "month" | "week";
    /** The link to a new post on this day, shown under the pointer and on focus. */
    readonly newPost?: {
      readonly href: string;
      readonly label: string;
      readonly icon: View.Input<Msg, R>;
    };
    readonly events: readonly View.Input<Msg, R>[];
    /** The "+N" button (`CalendarMore`) when the day has more posts than it shows. */
    readonly more?: View.Input<Msg, R>;
  },
) =>
  h.td
    .attrs({
      ...(options.today ? { "aria-current": "date" } : {}),
      "data-outside": options.outside ? "true" : "false",
      "data-slot": "calendar-day-cell",
    })
    .class(
      cx(
        "group/day border-t border-l border-hairline p-0 align-top first:border-l-0",
        options.outside && "bg-surface-2",
      ),
    )
    .children(
      h.div
        .class(cx("flex flex-col gap-1 pb-1", options.size === "week" ? "min-h-72" : "min-h-28"))
        .children(
          h.div.class("flex items-center justify-between gap-1 px-2 pt-2").children(
            h.button
              .attrs({
                "aria-label": options.openLabel,
                "data-slot": "calendar-day-open",
                "data-today": options.today ? "true" : "false",
                type: "button",
              })
              .class(
                cx(
                  "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 tabular-nums outline-none transition-colors duration-(--speed-control-fade) ease-control focus-visible:ring-1 focus-visible:ring-brand-focus focus-visible:ring-offset-1 focus-visible:ring-offset-card",
                  options.today
                    ? "bg-brand text-micro font-semibold text-white hover:bg-brand-hover"
                    : cx(
                        "text-ui-xs font-normal hover:bg-control-hover hover:text-foreground",
                        options.outside ? "text-ink-tertiary" : "text-ink-muted",
                      ),
                ),
              )
              .on("click", () => options.onOpen)
              .children(h.time.attr("datetime", options.dateTime).children(options.dayNumber)),
            options.newPost !== undefined &&
              h.a
                .attrs({
                  "aria-label": options.newPost.label,
                  "data-slot": "calendar-new-post",
                  href: options.newPost.href,
                })
                .class(
                  "inline-grid size-5 place-items-center rounded-segmented text-ink-tertiary outline-none transition-[background-color,color,opacity] duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-brand-focus pointer-fine:opacity-0 pointer-fine:group-hover/day:opacity-100",
                )
                .children(options.newPost.icon),
          ),
          options.events.length > 0 &&
            h.ul
              .attr("data-slot", "calendar-day-events")
              .class("flex min-w-0 flex-col gap-0.5 px-1")
              .children(
                ...options.events.map((event, index) =>
                  h.li
                    .key(`event-${String(index)}`)
                    .class("flex min-w-0")
                    .children(event),
                ),
              ),
          options.more !== undefined &&
            h.div.attr("data-slot", "calendar-day-more").class("flex px-1").children(options.more),
        ),
    );

/**
 * A calendar event's box: `20px` tall, `5px` radius (`rounded-segmented`),
 * padding `0 6px`, a `--surface-2` fill (`--surface-3` in a day outside the
 * month, which is `--surface-2` itself) and, under the pointer, the
 * `--control-hover` tint laid over it; a `1px` `--brand-focus` ring when
 * focused. `mini` text at weight `500` in `--foreground`.
 */
export const calendarEventClass = (outside: boolean): string =>
  cx(
    "flex h-5 w-full min-w-0 items-center gap-1.5 rounded-segmented px-1.5 text-ui-xs font-medium text-foreground outline-none hover:bg-linear-to-r hover:from-control-hover hover:to-control-hover focus-visible:ring-1 focus-visible:ring-brand-focus",
    outside ? "bg-surface-3" : "bg-surface-2",
  );

/**
 * What a calendar event shows: its `6px` status dot, in the week and day
 * views its time (`mini` at weight `450` in `--ink-muted`, `tabular-nums`),
 * `6px` apart, then the post's first line, truncating.
 */
export const uiCalendarEventBody = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly tone: StatusTone;
    readonly title: string;
    readonly time?: string;
  },
) => [
  uiStatusDot(h, options.tone, { size: "small" }),
  options.time !== undefined &&
    h.span
      .attr("data-slot", "calendar-event-time")
      .class("shrink-0 font-normal tabular-nums text-ink-muted")
      .children(options.time),
  // Its own direction: a post's first line may be written right to left.
  h.span
    .attr("data-slot", "calendar-event-title")
    .attr("dir", "auto")
    .class("min-w-0 truncate")
    .children(options.title),
];

/** The "+N" button: a `20px` ghost text button, `mini` at weight `500` in `--ink-tertiary`. */
export const calendarMoreClass =
  "inline-flex h-5 items-center rounded-segmented px-1.5 text-ui-xs font-medium tabular-nums text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus aria-expanded:bg-control-hover aria-expanded:text-foreground";

const CalendarMoreMessage = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedOpen: {},
});

export const CalendarMoreProps = Schema.Struct({
  /** The button's text: "+9". */
  label: Schema.String,
  /** Its name for assistive tech: "Show all 12 posts on Friday, December 11". */
  ariaLabel: Schema.String,
  /** The popover's heading: the day, as the page's locale writes it. */
  heading: Schema.String,
  /** The heading's `datetime`: `2026-12-11`. */
  dateTime: Schema.String,
});

/**
 * A day's "+N" button and the popover it opens with every post of the day
 * (DESIGN.md, Calendar): `4px` below it, `288px` wide, padded `8px`, the
 * day as its heading (`mini` at weight `500` in `--ink-muted`), then the
 * events `2px` apart, scrolling past `320px`. It keeps its open state
 * itself; the kit moves focus into it and gives it back to the button on
 * Escape. The parent fills the `content` slot with the events.
 */
export const CalendarMore = Html.component({
  message: CalendarMoreMessage,
  model: Schema.Boolean,
  name: "PealCalendarMore",
  props: CalendarMoreProps,
  restore: false,
  slots: ["content"],
}).make({
  init: () => false,
  update: {
    RequestedClose: ($) => $.set(false),
    RequestedOpen: ($) => $.set(true),
  },
  view: (h, open) =>
    uiPopover(h, {
      className: "w-72 p-2",
      content: h.div
        .class("flex flex-col gap-1.5")
        .children(
          h.p
            .attr("data-slot", "calendar-more-heading")
            .class("px-1.5 text-ui-xs font-medium text-ink-muted first-letter:uppercase")
            .children(h.time.attr("datetime", h.props.dateTime).children(h.props.heading)),
          h.div.class("max-h-80 overflow-y-auto").children(h.slots.content),
        ),
      key: "popover",
      onClose: () => CalendarMoreMessage.RequestedClose(),
      onOpen: () => CalendarMoreMessage.RequestedOpen(),
      open,
      trigger: h.props.label,
      triggerAriaLabel: h.props.ariaLabel,
      triggerClassName: calendarMoreClass,
    }),
});

/** A list of events in the "+N" popover, `2px` apart. */
export const uiCalendarEventList = <Msg, R = never>(
  h: Html.H<Msg>,
  events: readonly View.Input<Msg, R>[],
) =>
  h.ul
    .attr("data-slot", "calendar-event-list")
    .class("flex flex-col gap-0.5")
    .children(
      ...events.map((event, index) =>
        h.li
          .key(`event-${String(index)}`)
          .class("flex min-w-0")
          .children(event),
      ),
    );
