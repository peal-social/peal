import type { Component, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Field, fieldValidationProps } from "effect/ui/kit";
import { cn } from "#lib/cn";

export { Field, fieldValidationProps };
export type FieldParts = Component.Headless.Parts<typeof Field>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const FieldRoot = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.root(h.div.class(cn("flex flex-col gap-1.5", options.class)));

export const FieldLabel = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.label(
    h.label.class(
      cn(
        "text-ink-primary text-xs leading-snug font-medium " +
          "data-[invalid]:text-danger-text data-[disabled]:opacity-50",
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
  field.description(h.p.class(cn("text-ink-tertiary m-0 text-xs leading-normal", options.class)));

export const FieldError = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.error(
    h.p.class(cn("text-danger-text m-0 text-xs leading-normal font-medium", options.class)),
  );

export const FieldLegend = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.legend(
    h.div.class(
      cn(
        "text-ink-primary text-xs leading-snug font-medium data-[disabled]:opacity-50",
        options.class,
      ),
    ),
  );

export const FieldGroup = <Msg>(h: Html.H<Msg>, field: FieldParts, options: ClassOption = {}) =>
  field.group(h.div.class(cn("flex flex-col gap-1.5", options.class)));
