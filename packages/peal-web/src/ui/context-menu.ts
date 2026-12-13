import type { Html } from "effect/ui/html";
import { ContextMenu, type ContextMenuParts } from "effect/ui/kit";
import { cn } from "#lib/cn";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuPositioner,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "#ui/menu";

export { ContextMenu };
export type { ContextMenuParts };

type DivBuilder<Msg, R = never> = Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">;

export const ContextMenuTrigger = <Msg, R = never>(
  h: Html.H<Msg>,
  menu: Pick<ContextMenuParts, "trigger">,
  options: {
    readonly id?: string | undefined;
    readonly element?: DivBuilder<Msg, R> | undefined;
    readonly class?: string | undefined;
  } = {},
) => {
  const base = (options.element ?? h.div).class(cn(options.class));
  return menu.trigger(options.id === undefined ? base : base.id(options.id));
};

export const ContextMenuPositioner = MenuPositioner;
export const ContextMenuPopup = MenuPopup;
export const ContextMenuItem = MenuItem;
export const ContextMenuLinkItem = MenuLinkItem;
export const ContextMenuCheckboxItem = MenuCheckboxItem;
export const ContextMenuRadioGroup = MenuRadioGroup;
export const ContextMenuRadioItem = MenuRadioItem;
export const ContextMenuGroup = MenuGroup;
export const ContextMenuGroupLabel = MenuGroupLabel;
export const ContextMenuSeparator = MenuSeparator;
