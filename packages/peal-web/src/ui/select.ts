import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Select as KitSelect } from "effect/ui/kit";
import { Check, ChevronDown } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

export type SelectParts = Component.Headless.Parts<typeof KitSelect>;

interface ClassOption {
  readonly class?: string | undefined;
}

/**
 * Compact `24px`-tall overlay select trigger (`117px` min width, `8px` radius)
 * matching Peal's Display popover controls.
 */
export const SelectTrigger = <Msg>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  select
    .trigger(
      h.button
        .attr("aria-label", options.label)
        .class(
          cn(
            "inline-flex h-6 min-w-[120px] cursor-pointer items-center justify-between gap-1.5 " +
              "rounded-control bg-surface-overlay-control px-2 text-xs font-[450] text-ink-primary " +
              "transition-[background-color] duration-120 hover:bg-surface-overlay-active " +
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
) =>
  select.positioner(
    h.div.class(
      cn("z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none", options.class),
    ),
  );

export const SelectPopup = <Msg>(
  h: Html.H<Msg>,
  select: SelectParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  select.popup(
    h.div
      .attr("aria-label", options.label)
      .class(
        cn(
          "max-h-[var(--available-height)] min-w-[max(140px,var(--anchor-width))] origin-[var(--transform-origin)] " +
            "overflow-y-auto rounded-canvas border-[0.5px] border-overlay bg-surface-overlay p-1 " +
            "text-ink-primary shadow-popover outline-none " +
            "transition-[opacity,translate,scale] duration-150 ease-[var(--peal-ease-out)] " +
            "data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
            "data-[side=bottom]:data-[starting-style]:-translate-y-1 data-[side=top]:data-[starting-style]:translate-y-1 " +
            "data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 " +
            "data-[instant]:transition-none",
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
      element: h.div.class(
        cn(
          "flex h-7 cursor-default items-center justify-between gap-2 rounded-control px-2 " +
            "text-xs text-ink-secondary outline-none select-none " +
            "data-[highlighted]:bg-surface-overlay-control data-[highlighted]:text-ink-primary " +
            "data-[selected]:font-medium data-[selected]:text-ink-primary " +
            "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
          options.class,
        ),
      ),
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
