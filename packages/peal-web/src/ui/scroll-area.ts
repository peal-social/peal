import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { ScrollArea as KitScrollArea, ScrollAreaOrientation } from "effect/ui/kit";
import { cn } from "#lib/cn";

export type ScrollAreaParts = Component.Headless.Parts<typeof KitScrollArea>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const ScrollAreaRoot = <Msg>(
  h: Html.H<Msg>,
  area: ScrollAreaParts,
  options: ClassOption = {},
) => area.root(h.div.class(cn("relative overflow-hidden", options.class)));

export const ScrollAreaViewport = <Msg>(
  h: Html.H<Msg>,
  area: ScrollAreaParts,
  options: ClassOption = {},
) =>
  area.viewport(h.div.class(cn("size-full overflow-auto [scrollbar-width:none]", options.class)));

export const ScrollAreaContent = <Msg>(
  h: Html.H<Msg>,
  area: ScrollAreaParts,
  options: ClassOption = {},
) => area.content(h.div.class(cn("min-w-full", options.class)));

export const ScrollAreaScrollbar = <Msg>(
  h: Html.H<Msg>,
  area: ScrollAreaParts,
  options: ClassOption & {
    readonly orientation?: ScrollAreaOrientation | undefined;
    readonly keepMounted?: boolean | undefined;
    readonly thumbClass?: string | undefined;
  } = {},
) => {
  const orientation = options.orientation ?? "vertical";
  return area.scrollbar({
    orientation,
    keepMounted: options.keepMounted,
    element: h.div.class(
      cn(
        "pointer-events-auto flex touch-none select-none opacity-0 " +
          "transition-opacity duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
          "data-[hovering]:opacity-100 data-[scrolling]:opacity-100",
        orientation === "vertical"
          ? "absolute top-0 right-0 bottom-0 w-2 p-[2px]"
          : "absolute right-0 bottom-0 left-0 h-2 p-[2px]",
        options.class,
      ),
    ),
    thumb: h.div.class(
      cn(
        "relative flex-1 rounded-full bg-ink-quaternary/80 hover:bg-ink-tertiary",
        options.thumbClass,
      ),
    ),
  });
};

export const ScrollAreaCorner = <Msg>(
  h: Html.H<Msg>,
  area: ScrollAreaParts,
  options: ClassOption = {},
) => area.corner(h.div.class(cn("bg-transparent", options.class)));
