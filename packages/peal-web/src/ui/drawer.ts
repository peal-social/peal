import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Drawer, DrawerProvider } from "effect/ui/kit";
import { cn } from "#lib/cn";

export { Drawer, DrawerProvider };

export type DrawerParts = Component.Headless.Parts<typeof Drawer>;

interface ClassOption {
  readonly class?: string | undefined;
}

export type DrawerSide = "left" | "right" | "bottom";

export const DrawerPortal = <Msg>(h: Html.H<Msg>, drawer: DrawerParts, options: ClassOption = {}) =>
  drawer.portal(h.div.class(cn(options.class)));

export const DrawerBackdrop = <Msg>(
  h: Html.H<Msg>,
  drawer: DrawerParts,
  options: ClassOption = {},
) =>
  drawer.backdrop(
    h.div.class(
      cn(
        "fixed inset-0 z-50 bg-black/35 transition-opacity duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
          "data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--peal-duration-fast)] data-[starting-style]:opacity-0 dark:bg-black/55",
        options.class,
      ),
    ),
  );

const viewportAlign: Readonly<Record<DrawerSide, string>> = {
  left: "items-stretch justify-start",
  right: "items-stretch justify-end",
  bottom: "items-end justify-center",
};

export const DrawerViewport = <Msg>(
  h: Html.H<Msg>,
  drawer: DrawerParts,
  options: ClassOption & {
    readonly side?: DrawerSide | undefined;
    readonly inPlace?: boolean | undefined;
  } = {},
) =>
  drawer.viewport(
    h.div.class(
      cn(
        options.inPlace
          ? "pointer-events-none absolute inset-0 z-30 flex outline-none"
          : "fixed inset-0 z-50 flex outline-none",
        viewportAlign[options.side ?? "right"],
        options.class,
      ),
    ),
  );

const popupBySide: Readonly<Record<DrawerSide, string>> = {
  left:
    "h-full w-[min(330px,calc(100vw-48px))] border-r-[0.5px] border-hairline bg-chrome " +
    "data-[starting-style]:-translate-x-full data-[ending-style]:-translate-x-full " +
    "data-[swiping]:duration-0 [transform:translateX(var(--drawer-swipe-movement-x,0px))]",
  right:
    "h-full w-[min(440px,100vw)] border-l-[0.5px] border-hairline bg-surface-subtle " +
    "data-[starting-style]:translate-x-full data-[ending-style]:translate-x-full " +
    "data-[swiping]:duration-0 [transform:translateX(var(--drawer-swipe-movement-x,0px))]",
  bottom:
    "max-h-[88dvh] w-full rounded-t-canvas border-t-[0.5px] border-overlay bg-surface-overlay " +
    "data-[starting-style]:translate-y-full data-[ending-style]:translate-y-full " +
    "data-[swiping]:duration-0 [transform:translateY(var(--drawer-swipe-movement-y,0px))]",
};

/**
 * Swipe-aware drawer sheet for tablet sidebar (`left`), compact inspector
 * (`right`), and mobile bottom sheets (`bottom`).
 */
export const DrawerPopup = <Msg>(
  h: Html.H<Msg>,
  drawer: DrawerParts,
  options: ClassOption & { readonly side?: DrawerSide | undefined } = {},
) =>
  drawer.popup(
    h.div.class(
      cn(
        "text-ink-primary shadow-palette relative flex flex-col overflow-hidden text-[13px] outline-none " +
          "transition-[transform,translate] duration-[var(--peal-duration-layout)] ease-[var(--peal-ease-out)]",
        popupBySide[options.side ?? "right"],
        options.class,
      ),
    ),
  );

export const DrawerTitle = <Msg>(h: Html.H<Msg>, drawer: DrawerParts, options: ClassOption = {}) =>
  drawer.title(
    h.h2.class(cn("text-ink-primary m-0 text-[14px] leading-snug font-medium", options.class)),
  );
