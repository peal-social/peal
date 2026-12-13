import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type InputElement, NumberField as KitNumberField } from "effect/ui/kit";
import { Minus, Plus } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { definedAttrs } from "#ui/surface";

export { KitNumberField as NumberField };

export type NumberFieldParts = Component.Headless.Parts<typeof KitNumberField>;

interface ClassOption {
  readonly class?: string | undefined;
}

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

export const NumberFieldRoot = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption = {},
) => field.root(h.div.class(cn("inline-flex flex-col gap-1", options.class)));

export const NumberFieldScrubArea = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption & {
    readonly direction?: "horizontal" | "vertical" | undefined;
    readonly pixelSensitivity?: number | undefined;
    readonly teleportDistance?: number | undefined;
  } = {},
) =>
  field.scrubArea({
    direction: options.direction,
    pixelSensitivity: options.pixelSensitivity,
    teleportDistance: options.teleportDistance,
    element: h.div.class(
      cn(
        "inline-flex w-fit cursor-ew-resize items-center gap-1 text-xs font-medium text-ink-secondary select-none",
        options.direction === "vertical" && "cursor-ns-resize",
        options.class,
      ),
    ),
  });

export const NumberFieldScrubAreaCursor = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption = {},
) =>
  field.scrubAreaCursor(
    h.span.class(
      cn("pointer-events-none fixed z-50 text-ink-primary drop-shadow-xs", options.class),
    ),
  );

export const NumberFieldGroup = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption = {},
) =>
  field.group(
    h.div.class(
      cn(
        "inline-flex h-8 items-stretch overflow-hidden rounded-control border border-control bg-canvas " +
          "focus-within:border-brand focus-within:ring-2 focus-within:ring-[var(--peal-focus-ring)] " +
          "data-[disabled]:opacity-50",
        options.class,
      ),
    ),
  );

const stepButtonClass =
  "peal-motion-interactive inline-flex w-7 shrink-0 cursor-pointer items-center justify-center " +
  "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary " +
  "disabled:pointer-events-none disabled:opacity-35 data-[disabled]:pointer-events-none data-[disabled]:opacity-35";

export const NumberFieldDecrement = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption & {
    readonly disabled?: boolean | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  field
    .decrement({
      disabled: options.disabled,
      element: h.button
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(cn(stepButtonClass, "border-r-[0.5px] border-hairline", options.class)),
    })
    .children(icon(h, Minus, { class: "size-3" }));

export const NumberFieldIncrement = <Msg>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption & {
    readonly disabled?: boolean | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  field
    .increment({
      disabled: options.disabled,
      element: h.button
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(cn(stepButtonClass, "border-l-[0.5px] border-hairline", options.class)),
    })
    .children(icon(h, Plus, { class: "size-3" }));

export const NumberFieldInput = <Msg, R = never>(
  h: Html.H<Msg>,
  field: NumberFieldParts,
  options: ClassOption & {
    readonly element?: InputBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  field.input(
    (options.element ?? h.input)
      .attrs(definedAttrs({ "aria-label": options.label }))
      .class(
        cn(
          "w-16 min-w-0 bg-transparent px-2 text-center text-[13px] tabular-nums text-ink-primary " +
            "outline-none placeholder:text-ink-tertiary disabled:cursor-not-allowed",
          options.class,
        ),
      ),
  );
