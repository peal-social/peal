import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { NavigationMenu as KitNavigationMenu } from "effect/ui/kit";
import { ChevronDown } from "lucide";

export { KitNavigationMenu as NavigationMenu };
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";
import { overlayPopupClass, overlayPositionerClass } from "#ui/surface";

export type NavigationMenuParts = Component.Headless.Parts<typeof KitNavigationMenu>;

interface ClassOption {
  readonly class?: string | undefined;
}

export const NavigationMenuRoot = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption & { readonly label?: string | undefined } = {},
) =>
  nav.root(
    h.nav.attr("aria-label", options.label).class(cn("relative flex items-center", options.class)),
  );

export const NavigationMenuList = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) => nav.list(h.ul.class(cn("m-0 flex list-none items-center gap-1 p-0", options.class)));

export const NavigationMenuItem = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) => nav.item(h.li.class(cn("inline-flex", options.class)));

export const NavigationMenuTrigger = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption & {
    readonly value: string;
    readonly disabled?: boolean | undefined;
  },
) =>
  nav.trigger({
    value: options.value,
    disabled: options.disabled,
    element: h.button.class(
      cn(
        "peal-motion-interactive group inline-flex h-7 cursor-pointer items-center gap-1 rounded-control px-2.5 " +
          "text-xs font-medium whitespace-nowrap text-ink-secondary " +
          "hover:bg-surface-active hover:text-ink-primary " +
          "data-[popup-open]:bg-surface-active data-[popup-open]:text-ink-primary " +
          "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        options.class,
      ),
    ),
  });

export const NavigationMenuChevron = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  icon(h, ChevronDown, {
    class: cn(
      "size-3 shrink-0 text-ink-tertiary transition-[rotate] duration-[var(--peal-duration-normal)] " +
        "ease-[var(--peal-ease-out)] group-data-[popup-open]:rotate-180",
      options.class,
    ),
  });

export const NavigationMenuLink = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption & {
    readonly href: string;
    readonly active?: boolean | undefined;
    readonly closeOnClick?: boolean | undefined;
  },
) =>
  nav.link({
    active: options.active,
    closeOnClick: options.closeOnClick,
    element: h.a
      .attr("href", options.href)
      .class(
        cn(
          "peal-motion-interactive flex flex-col gap-0.5 rounded-control px-2.5 py-2 text-xs " +
            "text-ink-secondary no-underline hover:bg-surface-overlay-control hover:text-ink-primary " +
            "data-[active]:bg-surface-overlay-control data-[active]:font-medium data-[active]:text-ink-primary",
          options.class,
        ),
      ),
  });

export const NavigationMenuPortal = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) => nav.portal(h.div.class(cn(options.class)));

export const NavigationMenuPositioner = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) => nav.positioner(h.div.key("positioner").class(cn(overlayPositionerClass, options.class)));

export const NavigationMenuPopup = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) =>
  nav.popup(
    h.div.class(
      cn(
        overlayPopupClass,
        "w-[var(--popup-width,auto)] max-w-[min(560px,var(--available-width))] overflow-hidden p-2 " +
          "transition-[opacity,translate,scale,width,height]",
        options.class,
      ),
    ),
  );

export const NavigationMenuViewport = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) => nav.viewport(h.div.class(cn("relative overflow-hidden", options.class)));

export const NavigationMenuArrow = <Msg>(
  h: Html.H<Msg>,
  nav: NavigationMenuParts,
  options: ClassOption = {},
) =>
  nav.arrow(
    h.div.class(
      cn(
        "size-2 rotate-45 border-t-[0.5px] border-l-[0.5px] border-overlay bg-surface-overlay",
        options.class,
      ),
    ),
  );
