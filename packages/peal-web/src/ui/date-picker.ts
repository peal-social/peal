import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { DatePicker as KitDatePicker } from "effect/ui/kit";
import { Calendar as CalendarIcon } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  CalendarHeading,
  CalendarMonthGrid,
  CalendarNav,
  CalendarNext,
  CalendarPrevious,
} from "#ui/calendar";
import { fieldControlClass, overlayPopupClass, overlayPositionerClass } from "#ui/surface";

export type DatePickerParts = Component.Headless.Parts<typeof KitDatePicker>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const DatePickerRoot = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption = {},
) => picker.root(h.div.class(cn("relative flex items-center", options.class)));

export const DatePickerInput = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption & {
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  picker.input(
    h.input
      .attrs({
        placeholder: options.placeholder ?? picker.pattern,
        "aria-label": options.label,
      })
      .class(cn(fieldControlClass, "h-8 pr-8 tabular-nums", options.class)),
  );

export const DatePickerTrigger = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  picker
    .trigger(
      h.button
        .attr("aria-label", options.label ?? "Open calendar")
        .class(
          cn(
            "peal-motion-interactive absolute right-1 inline-flex size-6 cursor-pointer items-center justify-center " +
              "rounded-control text-ink-tertiary hover:bg-surface-active hover:text-ink-primary " +
              "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    )
    .children(icon(h, CalendarIcon, { class: "size-3.5" }));

export const DatePickerPositioner = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption = {},
) => picker.positioner(h.div.class(cn(overlayPositionerClass, options.class)));

export const DatePickerPopup = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption = {},
) => picker.popup(h.div.class(cn(overlayPopupClass, "p-3", options.class)));

export const DatePickerCalendar = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption = {},
) => {
  const [month] = picker.months;
  return h.div
    .class(cn("flex flex-col gap-2.5", options.class))
    .children(
      CalendarNav(h).children(
        CalendarPrevious(h, picker),
        CalendarHeading(h, month),
        CalendarNext(h, picker),
      ),
      CalendarMonthGrid(h, picker, month),
    );
};
