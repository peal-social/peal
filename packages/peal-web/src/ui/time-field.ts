import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { TimeField as KitTimeField } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { fieldControlClass } from "#ui/surface";

export type TimeFieldParts = Component.Headless.Parts<typeof KitTimeField>;

export const TimeFieldInput = <Msg>(
  h: Html.H<Msg>,
  timeField: TimeFieldParts,
  options: {
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  timeField.input(
    h.input
      .attrs({
        placeholder: options.placeholder ?? timeField.pattern,
        "aria-label": options.label,
      })
      .class(cn(fieldControlClass, "h-8 tabular-nums", options.class)),
  );
