import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { DateField as KitDateField } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { fieldControlClass } from "#ui/surface";

export type DateFieldParts = Component.Headless.Parts<typeof KitDateField>;

export const DateFieldInput = <Msg>(
  h: Html.H<Msg>,
  dateField: DateFieldParts,
  options: {
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  dateField.input(
    h.input
      .attrs({
        placeholder: options.placeholder ?? dateField.pattern,
        "aria-label": options.label,
      })
      .class(cn(fieldControlClass, "h-8 tabular-nums", options.class)),
  );
