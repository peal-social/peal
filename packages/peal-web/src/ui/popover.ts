import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Popover } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { overlayPopupClass, overlayPositionerClass } from "#ui/surface";

export { Popover };

export type PopoverParts = Component.Headless.Parts<typeof Popover>;

interface ClassOption {
  readonly class?: string | undefined;
}

const sizes = {
  filter: "w-[220px] p-0",
  display: "w-[300px] p-3",
  sm: "w-56 p-3",
  default: "w-72 p-3.5",
  auto: "w-auto p-3",
} as const;

export type PopoverSize = keyof typeof sizes;

export const PopoverPortal = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) => popover.portal(h.div.class(cn(options.class)));

export const PopoverPositioner = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) => popover.positioner(h.div.class(cn(overlayPositionerClass, options.class)));

/**
 * Elevated `12px`-radius popover container with `0.5px` overlay border &
 * GPU-only opacity/scale motion.
 */
export const PopoverPopup = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption & { readonly size?: PopoverSize | undefined } = {},
) =>
  popover.popup(
    h.div.class(
      cn(
        "relative flex flex-col",
        overlayPopupClass,
        sizes[options.size ?? "default"],
        options.class,
      ),
    ),
  );

export const PopoverTitle = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) =>
  popover.title(
    h.h2.class(cn("text-ink-primary m-0 text-[13px] leading-snug font-medium", options.class)),
  );

export const PopoverDescription = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) =>
  popover.description(h.p.class(cn("text-ink-tertiary m-0 text-xs leading-normal", options.class)));

export const PopoverFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("mt-2 flex flex-wrap items-center justify-end gap-1.5", options.class));
