import * as DateTime from "effect/DateTime";
import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Calendar } from "effect/ui/kit";
import { ChevronLeft, ChevronRight } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { buttonVariants } from "#ui/button";

export { Calendar };

export type CalendarParts = Component.Headless.Parts<typeof Calendar>;
export type CalendarMonthParts = CalendarParts["months"][number];

interface ClassOption {
  readonly class?: string | undefined;
}

export const CalendarRoot = <Msg>(
  h: Html.H<Msg>,
  calendar: Pick<CalendarParts, "root">,
  options: ClassOption = {},
) => calendar.root(h.div.class(cn("flex w-fit flex-col gap-3 select-none", options.class)));

export const CalendarNav = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex items-center justify-between gap-2", options.class));

export const CalendarPrevious = <Msg>(
  h: Html.H<Msg>,
  calendar: Pick<CalendarParts, "previous">,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  calendar
    .previous(
      h.button
        .attr("aria-label", options.label)
        .class(buttonVariants({ variant: "ghost", size: "icon-xs", class: options.class })),
    )
    .children(icon(h, ChevronLeft, { class: "size-3.5" }));

export const CalendarNext = <Msg>(
  h: Html.H<Msg>,
  calendar: Pick<CalendarParts, "next">,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  calendar
    .next(
      h.button
        .attr("aria-label", options.label)
        .class(buttonVariants({ variant: "ghost", size: "icon-xs", class: options.class })),
    )
    .children(icon(h, ChevronRight, { class: "size-3.5" }));

export const CalendarHeading = <Msg>(
  h: Html.H<Msg>,
  month: Pick<CalendarMonthParts, "heading" | "title">,
  options: ClassOption = {},
) =>
  month
    .heading(
      h.div.class(cn("text-ink-primary text-[13px] font-medium tracking-[-0.01em]", options.class)),
    )
    .children(month.title);

export const CalendarGrid = <Msg>(
  h: Html.H<Msg>,
  month: Pick<CalendarMonthParts, "grid">,
  options: ClassOption = {},
) => month.grid(h.table.class(cn("w-full border-collapse", options.class)));

const isWeekendUtc = (date: DateTime.Utc): boolean => {
  const day = DateTime.toDateUtc(date).getUTCDay();
  return day === 0 || day === 6;
};

export const CalendarWeekday = <Msg>(
  h: Html.H<Msg>,
  calendar: Pick<CalendarParts, "weekday">,
  options: ClassOption & {
    readonly index: number;
    readonly label: string;
    readonly longLabel?: string | undefined;
  },
) =>
  calendar
    .weekday({
      index: options.index,
      element: h.th
        .key(`weekday-${String(options.index)}`)
        .attr("aria-label", options.longLabel)
        .class(
          cn(
            "text-ink-tertiary h-7 w-8 p-0 text-center text-[11px] font-medium select-none",
            options.class,
          ),
        ),
    })
    .children(options.label.slice(0, 2));

export const CalendarCell = <Msg>(
  h: Html.H<Msg>,
  month: Pick<CalendarMonthParts, "cell">,
  options: ClassOption & { readonly date: DateTime.Utc },
) =>
  month.cell({
    date: options.date,
    element: h.td
      .key(`cell-${DateTime.formatIsoDateUtc(options.date)}`)
      .class(
        cn(
          "p-0.5 text-center align-middle",
          isWeekendUtc(options.date) && "bg-surface-subtle/50",
          options.class,
        ),
      ),
  });

export const CalendarDay = <Msg>(
  h: Html.H<Msg>,
  month: Pick<CalendarMonthParts, "day">,
  options: ClassOption & {
    readonly date: DateTime.Utc;
    readonly unavailable?: boolean | undefined;
  },
) =>
  month
    .day({
      date: options.date,
      unavailable: options.unavailable,
      element: h.button
        .key(`day-${DateTime.formatIsoDateUtc(options.date)}`)
        .class(
          cn(
            "peal-motion-interactive inline-flex size-7 cursor-pointer items-center justify-center rounded-full " +
              "text-ink-primary hover:bg-surface-overlay-active text-[12px] font-[450] tabular-nums " +
              "data-[today]:ring-control data-[today]:font-semibold data-[today]:ring-1 data-[today]:ring-inset " +
              "data-[outside-month]:text-ink-quaternary " +
              "data-[selected]:not-data-[in-range]:bg-brand data-[selected]:not-data-[in-range]:text-brand-foreground data-[selected]:not-data-[in-range]:font-medium data-[selected]:not-data-[in-range]:ring-0 " +
              "data-[in-range]:bg-brand-soft data-[in-range]:text-brand-soft-foreground data-[in-range]:rounded-none " +
              "data-[range-start]:bg-brand data-[range-start]:text-brand-foreground data-[range-start]:rounded-l-full data-[range-start]:font-medium " +
              "data-[range-end]:bg-brand data-[range-end]:text-brand-foreground data-[range-end]:rounded-r-full data-[range-end]:font-medium " +
              "data-[disabled]:pointer-events-none data-[disabled]:opacity-30 " +
              "data-[unavailable]:line-through data-[unavailable]:opacity-40",
            options.class,
          ),
        ),
    })
    .children(String(DateTime.getPartUtc(options.date, "day")));

/** Renders a complete Peal-styled month grid with weekday headers and day buttons. */
export const CalendarMonthGrid = <Msg>(
  h: Html.H<Msg>,
  calendar: Pick<CalendarParts, "weekday" | "weekdays">,
  month: Pick<CalendarMonthParts, "grid" | "cell" | "day" | "weeks">,
  options: ClassOption & {
    readonly isUnavailable?: ((date: DateTime.Utc) => boolean) | undefined;
  } = {},
) =>
  CalendarGrid(h, month, options).children(
    h.thead.children(
      h.tr.children(
        ...calendar.weekdays.map((weekday, index) =>
          CalendarWeekday(h, calendar, {
            index,
            label: weekday.short,
            longLabel: weekday.long,
          }),
        ),
      ),
    ),
    h.tbody.children(
      ...month.weeks.map((week, weekIndex) =>
        h.tr.key(`week-${String(weekIndex)}`).children(
          ...week.map((date) =>
            CalendarCell(h, month, { date }).children(
              CalendarDay(h, month, {
                date,
                unavailable: options.isUnavailable?.(date),
              }),
            ),
          ),
        ),
      ),
    ),
  );
