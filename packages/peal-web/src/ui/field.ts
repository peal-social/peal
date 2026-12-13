import type { Component, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type Field as KitField, fieldValidationProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

export { fieldValidationProps };
export type FieldParts = Component.Headless.Parts<typeof KitField>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const FieldRoot = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.root(h.div.class(cn("flex flex-col gap-1.5", options.class)));

export const FieldLabel = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.label(
    h.label.class(
      cn(
        "text-xs leading-snug font-medium text-ink-primary " +
          "data-[disabled]:opacity-50 data-[invalid]:text-danger-text",
        options.class,
      ),
    ),
  );

export const FieldControl = <B extends View.PartTarget<"button" | "input" | "select" | "textarea">>(
  field: FieldParts,
  element: B,
) => field.control(element);

export const FieldMember = <B extends View.PartTarget<"button" | "input" | "select" | "textarea">>(
  field: FieldParts,
  element: B,
) => field.member(element);

export const FieldFocusWithin = <Msg>(
  h: Html.H<Msg>,
  field: FieldParts,
  options: ClassOption = {},
) => field.focusWithin(h.div.class(cn(options.class)));

export const FieldDescription = <Msg>(
  h: Html.H<Msg>,
  field: FieldParts,
  options: ClassOption = {},
) =>
  field.description(h.p.class(cn("m-0 text-xs leading-normal text-ink-tertiary", options.class)));

export const FieldError = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.error(
    h.p.class(cn("m-0 text-xs leading-normal font-medium text-danger-text", options.class)),
  );

export const FieldLegend = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.legend(
    h.div.class(
      cn(
        "text-xs leading-snug font-medium text-ink-primary data-[disabled]:opacity-50",
        options.class,
      ),
    ),
  );

export const FieldGroup = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.group(h.div.class(cn("flex flex-col gap-1.5", options.class)));
