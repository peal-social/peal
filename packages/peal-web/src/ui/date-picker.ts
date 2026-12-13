import type * as DateTime from "effect/DateTime";
import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { DatePicker as KitDatePicker, type InputElement } from "effect/ui/kit";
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
import { definedAttrs, fieldControlClass, overlayPositionerClass } from "#ui/surface";

export { KitDatePicker as DatePicker };

export type DatePickerParts = Component.Headless.Parts<typeof KitDatePicker>;

interface ClassOption {
  readonly class?: string | undefined;
}

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

/**
 * Inline wrapper positioning `DatePickerInput` and `DatePickerTrigger` together.
 * Note: `picker.root` belongs inside `DatePickerPopup` (applied by `DatePickerCalendar`)
 * so keyboard month navigation keeps focus inside the popup's positioner boundary.
 */
export const DatePickerControl = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("relative flex items-center", options.class));

export const DatePickerInput = <Msg, R = never>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption & {
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
    readonly element?: InputBuilder<Msg, R> | undefined;
  } = {},
) =>
  picker.input(
    (options.element ?? h.input)
      .attrs(
        definedAttrs({
          placeholder: options.placeholder ?? picker.pattern,
          "aria-label": options.label,
        }),
      )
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
        .attrs(definedAttrs({ "aria-label": options.label }))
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
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  picker.popup(
    h.div
      .attrs(definedAttrs({ "aria-label": options.label }))
      .class(
        cn(
          "origin-[var(--transform-origin)] rounded-canvas border-[0.5px] border-overlay " +
            "bg-surface-overlay p-3 text-[13px] text-ink-primary shadow-popover outline-none " +
            "transition-[opacity,translate,scale] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
            "starting:scale-[0.97] starting:opacity-0 " +
            "data-[side=bottom]:starting:-translate-y-1 data-[side=top]:starting:translate-y-1",
          options.class,
        ),
      ),
  );

/**
 * Renders the calendar root (`picker.root`) and all visible months inside
 * `DatePickerPopup`, preserving focus containment during month transitions.
 */
export const DatePickerCalendar = <Msg>(
  h: Html.H<Msg>,
  picker: DatePickerParts,
  options: ClassOption & {
    readonly isUnavailable?: ((date: DateTime.Utc) => boolean) | undefined;
  } = {},
) =>
  picker.root(h.div.class(cn("flex flex-col gap-3 select-none", options.class))).children(
    CalendarNav(h).children(
      CalendarPrevious(h, picker),
      h.div
        .class("flex flex-1 items-center justify-around gap-4")
        .children(
          ...picker.months.map((month, idx) =>
            h.div.key(`heading-${String(idx)}`).children(CalendarHeading(h, month)),
          ),
        ),
      CalendarNext(h, picker),
    ),
    h.div.class("flex flex-wrap items-start gap-4").children(
      ...picker.months.map((month, idx) =>
        h.div.key(`month-${String(idx)}`).children(
          CalendarMonthGrid(h, picker, month, {
            isUnavailable: options.isUnavailable,
          }),
        ),
      ),
    ),
  );
