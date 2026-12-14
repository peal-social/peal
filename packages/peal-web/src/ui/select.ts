import type { Component, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { makeSelect, Select } from "effect/ui/kit";
import { Check, ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  definedAttrs,
  optionItemClass,
  overlayPopupClass,
  overlayPositionerClass,
} from "#ui/surface";

export { makeSelect, Select };

export type SelectParts = Component.Headless.Parts<typeof Select>;

interface ClassOption {
  readonly class?: string | undefined;
}

type ButtonBuilder<Msg, R = never> = Html.Element<
  Msg,
  R,
  Html.EventsOf<"button">,
  HTMLButtonElement,
  "button"
>;

const triggerVariants = {
  /** Compact elevated trigger inside popovers (`DisplayPopover`). */
  overlay: "bg-surface-overlay-control text-ink-primary hover:bg-surface-overlay-active",
  /** Bordered canvas form trigger matching `Input` and `Textarea` in Settings & dialogs. */
  field:
    "border border-control bg-canvas text-ink-primary hover:bg-surface-subtle " +
    "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-solid " +
    "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
    "data-[invalid]:border-danger aria-[invalid=true]:border-danger",
  /** Borderless quiet trigger inside dense rows (`CustomizeSidebarDialog`). */
  ghost: "bg-transparent text-ink-secondary hover:bg-surface-active hover:text-ink-primary",
} as const;

const triggerSizes = {
  xs: "h-6 px-2 text-xs font-[450]",
  sm: "h-7 px-2.5 text-xs font-normal",
  default: "h-8 px-2.5 text-[13px] font-normal",
} as const;

export type SelectTriggerVariant = keyof typeof triggerVariants;
export type SelectTriggerSize = keyof typeof triggerSizes;

export const SelectLabel = <Msg>(h: Html.H<Msg>, select: SelectParts, options: ClassOption = {}) =>
  select.label(
    h.div.class(cn("text-ink-secondary text-xs font-medium select-none", options.class)),
  );

/**
 * Styled trigger for `Select`:
 * - `variant: "overlay"` (default, `size: "xs"`): compact `24px` popover control.
 * - `variant: "field"` (`size: "default"` `32px`, or `"sm"` `28px`): form/settings canvas control.
 * - `variant: "ghost"` (`size: "xs"`): quiet inline row control.
 *
 * Pass `id` on `Select`'s `props` rather than here (Effect UI's `select.trigger` owns `id`),
 * and use `SelectLabel` inside `Select` whenever a visible label is rendered.
 */
export const SelectTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
    readonly leading?: View.Input<Msg, R> | undefined;
    readonly variant?: SelectTriggerVariant | undefined;
    readonly size?: SelectTriggerSize | undefined;
  } = {},
) => {
  const variant = options.variant ?? "overlay";
  const size = options.size ?? (variant === "field" ? "default" : "xs");
  return select
    .trigger(
      (options.element ?? h.button)
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "peal-motion-interactive inline-flex min-w-[120px] cursor-pointer items-center justify-between gap-1.5 " +
              "rounded-control data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
            triggerVariants[variant],
            triggerSizes[size],
            options.class,
          ),
        ),
    )
    .children(
      h.span
        .class("flex min-w-0 items-center gap-1.5")
        .children(options.leading, select.value(h.span.class("min-w-0 truncate text-left"))),
      select
        .icon(h.span.class("inline-flex shrink-0 text-ink-tertiary"))
        .children(icon(h, ChevronDown, { class: "size-3" })),
    );
};

export const SelectPositioner = <Msg>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption = {},
) => select.positioner(h.div.class(cn(overlayPositionerClass, options.class)));

export const SelectPopup = <Msg>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  select.popup(
    h.div
      .attrs(definedAttrs({ "aria-label": options.label }))
      .class(
        cn(
          overlayPopupClass,
          "max-h-[var(--available-height)] min-w-[max(140px,var(--anchor-width))] overflow-y-auto p-1",
          options.class,
        ),
      ),
  );

export const SelectItem = <Msg, R = never>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & {
    readonly value: string;
    readonly label: string;
    readonly leading?: View.Input<Msg, R> | undefined;
  },
) =>
  select
    .item({
      value: options.value,
      element: h.div.class(cn(optionItemClass, options.class)),
    })
    .children(
      options.leading,
      select.itemText(h.div.class("min-w-0 flex-1 truncate")).children(options.label),
      select
        .itemIndicator({
          value: options.value,
          element: h.span.class("inline-flex shrink-0 text-ink-primary"),
        })
        ?.children(icon(h, Check, { class: "size-3" })),
    );
