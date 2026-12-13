import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Select as KitSelect } from "effect/ui/kit";
import { Check, ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import {
  definedAttrs,
  optionItemClass,
  overlayPopupClass,
  overlayPositionerClass,
} from "#ui/surface";

export type SelectParts = Component.Headless.Parts<typeof KitSelect>;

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

/**
 * Compact `24px`-tall overlay select trigger (`120px` min width, `8px` radius)
 * matching Peal's Display popover controls.
 */
export const SelectTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & {
    readonly element?: ButtonBuilder<Msg, R> | undefined;
    readonly label?: string | undefined;
  } = {},
) =>
  select
    .trigger(
      (options.element ?? h.button)
        .attrs(definedAttrs({ "aria-label": options.label }))
        .class(
          cn(
            "peal-motion-interactive inline-flex h-6 min-w-[120px] cursor-pointer items-center justify-between gap-1.5 " +
              "rounded-control bg-surface-overlay-control px-2 text-xs font-[450] text-ink-primary " +
              "hover:bg-surface-overlay-active " +
              "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
            options.class,
          ),
        ),
    )
    .children(
      select.value(h.span.class("min-w-0 truncate text-left")),
      select
        .icon(h.span.class("inline-flex shrink-0 text-ink-tertiary"))
        .children(icon(h, ChevronDown, { class: "size-3" })),
    );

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

export const SelectItem = <Msg>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & { readonly value: string; readonly label: string },
) =>
  select
    .item({
      value: options.value,
      element: h.div.class(cn(optionItemClass, options.class)),
    })
    .children(
      select.itemText(h.div.class("min-w-0 flex-1 truncate")).children(options.label),
      select
        .itemIndicator({
          value: options.value,
          element: h.span.class("inline-flex shrink-0 text-ink-primary"),
        })
        ?.children(icon(h, Check, { class: "size-3" })),
    );
