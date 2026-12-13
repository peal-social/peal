import type { Html } from "effect/ui/html";
import type { ContextMenuParts } from "effect/ui/kit";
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

export type { ContextMenuParts };

export const ContextMenuTrigger = <Msg>(
  h: Html.H<Msg>,
  menu: Pick<ContextMenuParts, "trigger">,
  options: { readonly class?: string | undefined } = {},
) => menu.trigger(h.div.class(cn(options.class)));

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
