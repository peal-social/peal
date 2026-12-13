import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import type { Menu as KitMenu, MenuTriggerOptions } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { type ButtonSize, type ButtonVariant, buttonVariants } from "#ui/button";

/** Shared styling helpers for both `Menu` and `ContextMenu` from `effect/ui/kit`. */
export type MenuParts = Component.Headless.Parts<typeof KitMenu>;

interface ClassOption {
  readonly class?: string | undefined;
}

const popupClass =
  "max-h-[var(--available-height)] max-w-[min(320px,var(--available-width))] min-w-[192px] " +
  "origin-[var(--transform-origin)] overflow-y-auto rounded-canvas border-[0.5px] border-overlay " +
  "bg-surface-overlay p-1 text-[13px] leading-snug text-ink-secondary shadow-popover outline-none " +
  "transition-[opacity,translate,scale] duration-150 ease-[var(--peal-ease-out)] data-[nested]:min-w-[168px] " +
  "data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
  "data-[side=bottom]:data-[starting-style]:-translate-y-1 data-[side=top]:data-[starting-style]:translate-y-1 " +
  "data-[side=right]:data-[starting-style]:-translate-x-1 data-[side=left]:data-[starting-style]:translate-x-1 " +
  "data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 " +
  "data-[instant]:transition-none";

const itemClass =
  "relative flex h-8 cursor-default items-center gap-2 rounded-control px-2.5 whitespace-nowrap " +
  "text-ink-secondary no-underline outline-none select-none " +
  "data-[highlighted]:bg-surface-overlay-control data-[highlighted]:text-ink-primary " +
  "data-[popup-open]:bg-surface-overlay-control data-[disabled]:opacity-45 " +
  "[&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg:not([data-icon-accent])]:text-ink-tertiary";

const itemVariants = {
  default: "",
  destructive:
    "text-danger-text data-[highlighted]:bg-danger-soft data-[highlighted]:text-danger-text [&_svg:not([data-icon-accent])]:text-danger-text",
} as const;

const insetClass = "pl-7";

const tickClass =
  "before:absolute before:top-1/2 before:left-2.5 before:h-[5px] before:w-[9px] " +
  "before:-translate-y-[70%] before:-rotate-45 before:border-b-[1.75px] before:border-l-[1.75px] " +
  "before:border-brand before:opacity-0 before:content-[''] data-[checked]:before:opacity-100";

const dotClass =
  "before:absolute before:top-1/2 before:left-3 before:size-1.5 before:-translate-y-1/2 " +
  "before:rounded-full before:bg-brand before:opacity-0 before:content-[''] data-[checked]:before:opacity-100";

const submenuArrowClass =
  "after:ml-auto after:size-1.5 after:-translate-x-0.5 after:rotate-45 " +
  "after:border-t-[1.5px] after:border-r-[1.5px] after:border-ink-tertiary after:content-['']";

export type MenuItemVariant = keyof typeof itemVariants;

export const MenuTrigger = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "trigger">,
  options: MenuTriggerOptions &
    ClassOption & {
      readonly variant?: ButtonVariant | undefined;
      readonly size?: ButtonSize | undefined;
    } = {},
) => {
  const { class: className, size, variant = "pill", ...trigger } = options;
  return menu.trigger({
    ...trigger,
    element: h.button.class(buttonVariants({ variant, size, class: cn("group", className) })),
  });
};

export const MenuPositioner = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "positioner">,
  options: ClassOption = {},
) =>
  menu.positioner(
    h.div.class(
      cn("z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none", options.class),
    ),
  );

export const MenuPopup = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "popup">,
  options: ClassOption = {},
) => menu.popup(h.div.class(cn(popupClass, options.class)));

export const MenuItem = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "item">,
  options: ClassOption & {
    readonly value: string;
    readonly variant?: MenuItemVariant | undefined;
    readonly inset?: boolean | undefined;
    readonly closeOnClick?: boolean | undefined;
  },
) =>
  menu.item({
    element: h.div.class(
      cn(
        itemClass,
        itemVariants[options.variant ?? "default"],
        options.inset === true && insetClass,
        options.class,
      ),
    ),
    value: options.value,
    closeOnClick: options.closeOnClick,
  });

export const MenuLinkItem = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "linkItem">,
  options: ClassOption & {
    readonly value: string;
    readonly href: string;
    readonly closeOnClick?: boolean | undefined;
  },
) =>
  menu.linkItem({
    element: h.a.class(cn(itemClass, options.class)).attr("href", options.href),
    value: options.value,
    closeOnClick: options.closeOnClick,
  });

export const MenuCheckboxItem = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "checkboxItem">,
  options: ClassOption & {
    readonly value: string;
    readonly closeOnClick?: boolean | undefined;
  },
) =>
  menu.checkboxItem({
    element: h.div.class(cn(itemClass, insetClass, tickClass, options.class)),
    value: options.value,
    closeOnClick: options.closeOnClick,
  });

export const MenuRadioGroup = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "radioGroup">,
  options: ClassOption & { readonly label?: string | undefined } = {},
) => menu.radioGroup(h.div.class(cn(options.class)).attr("aria-label", options.label));

export const MenuRadioItem = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "radioItem">,
  options: ClassOption & {
    readonly value: string;
    readonly closeOnClick?: boolean | undefined;
  },
) =>
  menu.radioItem({
    element: h.div.class(cn(itemClass, insetClass, dotClass, options.class)),
    value: options.value,
    closeOnClick: options.closeOnClick,
  });

export const MenuSubTrigger = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "item">,
  submenu: Pick<MenuParts, "submenuTrigger">,
  options: ClassOption & {
    readonly value: string;
    readonly inset?: boolean | undefined;
  },
) =>
  menu.item({
    element: submenu.submenuTrigger(
      h.div.class(
        cn(itemClass, submenuArrowClass, options.inset === true && insetClass, options.class),
      ),
    ),
    value: options.value,
  });

export const MenuGroup = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "group">,
  options: ClassOption & { readonly group: string },
) =>
  menu.group({
    element: h.div.class(cn(options.class)),
    group: options.group,
  });

export const MenuSeparator = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "separator">,
  options: ClassOption = {},
) => menu.separator(h.div.class(cn("my-1 h-[0.5px] bg-hairline", options.class)));

export const MenuGroupLabel = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<MenuParts, "groupLabel">,
  options: ClassOption & { readonly group: string },
) =>
  menu.groupLabel({
    element: h.div.class(
      cn("px-2.5 pt-2 pb-1 text-[11px] font-medium text-ink-tertiary select-none", options.class),
    ),
    group: options.group,
  });
