import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  formatTimeOfDay,
  type InputElement,
  TimeField,
  TimeOfDay,
  timeOfDayParts,
} from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs, fieldControlClass } from "#ui/surface";

export { formatTimeOfDay, TimeField, TimeOfDay, timeOfDayParts };

export type TimeFieldParts = Component.Headless.Parts<typeof TimeField>;

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

export const TimeFieldInput = <Msg, R = never>(
  h: Html.H<Msg>,
  timeField: TimeFieldParts,
  options: {
    readonly element?: InputBuilder<Msg, R> | undefined;
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  timeField.input(
    (options.element ?? h.input)
      .attrs(
        definedAttrs({
          placeholder: options.placeholder ?? timeField.pattern,
          "aria-label": options.label,
        }),
      )
      .class(cn(fieldControlClass, "h-8 tabular-nums", options.class)),
  );
