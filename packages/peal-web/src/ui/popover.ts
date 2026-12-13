import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Popover as KitPopover } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type PopoverParts = Component.Headless.Parts<typeof KitPopover>;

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

export const PopoverPositioner = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) => popover.positioner(h.div.class(cn("z-50 outline-none", options.class)));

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
        "relative flex origin-[var(--transform-origin)] flex-col rounded-canvas " +
          "border-[0.5px] border-overlay bg-surface-overlay text-[13px] " +
          "text-ink-primary shadow-popover outline-none " +
          "transition-[opacity,translate,scale] duration-160 ease-[var(--peal-ease-out)] " +
          "data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
          "data-[side=bottom]:data-[starting-style]:-translate-y-1 data-[side=top]:data-[starting-style]:translate-y-1 " +
          "data-[side=right]:data-[starting-style]:-translate-x-1 data-[side=left]:data-[starting-style]:translate-x-1 " +
          "data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-110 " +
          "data-[instant]:transition-none",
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
    h.h2.class(cn("m-0 text-[13px] leading-snug font-medium text-ink-primary", options.class)),
  );

export const PopoverDescription = <Msg>(
  h: Html.H<Msg>,
  popover: PopoverParts,
  options: ClassOption = {},
) =>
  popover.description(h.p.class(cn("m-0 text-xs leading-normal text-ink-tertiary", options.class)));

export const PopoverFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("mt-2 flex flex-wrap items-center justify-end gap-1.5", options.class));
