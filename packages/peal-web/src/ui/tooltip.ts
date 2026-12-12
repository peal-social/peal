import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Tooltip as KitTooltip } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type TooltipParts = Component.Headless.Parts<typeof KitTooltip>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const TooltipPositioner = <Msg>(
  h: Html.H<Msg>,
  tooltip: TooltipParts,
  options: ClassOption = {},
) => tooltip.positioner(h.div.class(cn("z-50 outline-none", options.class)));

/**
 * Elevated Peal tooltip pill matching the `0.5px` overlay border & compact
 * shortcut layout (`Close details ⌘ I`).
 */
export const TooltipPopup = <Msg>(
  h: Html.H<Msg>,
  tooltip: TooltipParts,
  options: ClassOption = {},
) =>
  tooltip.popup(
    h.div.class(
      cn(
        "flex origin-[var(--transform-origin)] items-center gap-2 rounded-control " +
          "border-[0.5px] border-overlay bg-surface-overlay px-2.5 py-1 text-xs " +
          "font-[450] text-ink-secondary shadow-popover outline-none " +
          "transition-[opacity,transform] duration-120 ease-out " +
          "data-[starting-style]:scale-95 data-[starting-style]:opacity-0 " +
          "data-[ending-style]:scale-95 data-[ending-style]:opacity-0 " +
          "data-[instant]:duration-0",
        options.class,
      ),
    ),
  );
