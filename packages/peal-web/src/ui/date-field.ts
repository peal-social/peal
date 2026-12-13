import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { DateField, type InputElement } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs, fieldControlClass } from "#ui/surface";

export { DateField };

export type DateFieldParts = Component.Headless.Parts<typeof DateField>;

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

export const DateFieldInput = <Msg, R = never>(
  h: Html.H<Msg>,
  dateField: DateFieldParts,
  options: {
    readonly element?: InputBuilder<Msg, R> | undefined;
    readonly placeholder?: string | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) =>
  dateField.input(
    (options.element ?? h.input)
      .attrs(
        definedAttrs({
          placeholder: options.placeholder ?? dateField.pattern,
          "aria-label": options.label,
        }),
      )
      .class(cn(fieldControlClass, "h-8 tabular-nums", options.class)),
  );
