import { DateTime, Schema } from "effect";
import type { Component, Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  Accordion,
  AccordionItem,
  AlertDialog,
  Calendar,
  Combobox,
  ContextMenu,
  DatePicker,
  Dialog,
  Drawer,
  Menu,
  Popover,
  Select,
  Tabs,
  Tooltip,
  TooltipProvider,
} from "effect/ui/kit";
import type { AlertDialogParts as DialogParts } from "effect/ui/kit";
import { Calendar as CalendarIcon, Check, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide";
import type { IconNode } from "lucide";
import { motionMs, overlayPlacementPx } from "../lib/design-tokens";
import { cx } from "./cx";
import { icon } from "./icon";
import { uiCommand } from "./overlays/command";
import type { CommandItem, CommandSubpage } from "./overlays/command";
import { ariaKeyShortcutsOf, buttonClasses, inputClasses, uiKbdSequence } from "./primitives";
import {
  segmentedItemClass,
  segmentedListClass,
  viewTabClass,
  viewTabListClass,
} from "./primitives/toggle";

// ---------------------------------------------------------------------------
// Dialog & AlertDialog
// ---------------------------------------------------------------------------

// DESIGN.md, Dialogs: the backdrop and the surface. A composer-size dialog
// carries data-size="composer", which the motion utilities read for its
// longer timings.
const modalBackdropClass = "modal-backdrop z-50";

const dialogSurfaceClass =
  "overlay-motion border border-hairline bg-popover text-popover-foreground shadow-dialog relative max-h-full w-full overflow-y-auto outline-none";

/** A confirm or form dialog's viewport: its top edge at --dialog-top from `sm` up. */
const dialogViewportClass =
  "fixed inset-0 z-50 flex items-center justify-center p-4 sm:items-start sm:pt-(--dialog-top)";

const dialogTitleClass = "px-6 pt-6 text-regular leading-5.75 font-semibold text-foreground";

/** Wrapping copy: regular at weight 450 on a 25.5px line, paragraphs 12px apart. */
const dialogBodyClass = "flex flex-col gap-3 px-6 py-1";

const dialogCopyClass = "text-regular leading-[25.5px] font-normal text-muted-foreground";

/** Buttons 8px apart at the end; a tertiary action, when there is one, at the start. */
const dialogFooterClass = "flex flex-wrap items-center justify-end gap-2 px-6 pt-4 pb-6";

const dialogCloseClass = buttonClasses("ghost", "icon");

/**
 * Styled modal dialog built over `effect/ui/kit`'s `Dialog` (DESIGN.md,
 * Dialogs): `480px` wide, its top at `21vh`, radius 12, a 1px hairline,
 * opaque `--popover`, `--shadow-dialog`, fading on the spring over the modal
 * backdrop. `size: "composer"` is the 750px fast-create modal: radius 21 and
 * the longer composer timings.
 *
 * The close button comes last in the popup, after the content: the kit
 * focuses the first element Tab reaches, so a dialog opens on its first field.
 */
const uiDialog = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly description?: string;
    readonly closeLabel?: string;
    readonly size?: "composer" | "default";
    readonly className?: string;
    readonly onClose: () => Msg;
    readonly content: View.Input<Msg>;
    readonly footer?: View.Input<Msg>;
    /**
     * The popup's `id`. An element marked with `finalFocusFor` set to it
     * (a row menu that opened the dialog) takes focus back when it closes.
     */
    readonly id?: string;
  },
) => {
  const isComposer = options.size === "composer";
  const size = isComposer ? "composer" : undefined;

  const close = (d: DialogParts) =>
    d
      .close(
        h.button
          .attrs({
            "aria-label": options.closeLabel ?? "Close",
            "data-slot": "dialog-close",
          })
          .class(
            cx(
              dialogCloseClass,
              isComposer ? "absolute end-4 top-4 sm:end-5 sm:top-5" : "absolute end-5 top-5",
            ),
          ),
      )
      .children(icon(h, X, "size-4"));

  return Dialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onClose() : undefined),
    props: { open: options.open, ...(options.id === undefined ? {} : { id: options.id }) },
    view: (d) =>
      d.portal(h.div)?.children(
        d.backdrop(
          h.div
            .attrs({ "data-size": size, "data-slot": "dialog-backdrop" })
            .class(modalBackdropClass),
        ),
        d
          .viewport(
            h.div
              .attr("data-slot", "dialog-viewport")
              .class(
                isComposer
                  ? "fixed inset-0 z-50 flex items-start justify-center px-3 pt-6 pb-4 sm:px-4 sm:pt-29.25"
                  : dialogViewportClass,
              ),
          )
          .children(
            d
              .popup(
                h.div
                  .attrs({ "data-size": size, "data-slot": "dialog-popup" })
                  .class(
                    cx(
                      dialogSurfaceClass,
                      isComposer
                        ? "rounded-composer max-w-187.5 p-4 text-ui leading-copy sm:p-5"
                        : "rounded-overlay flex max-w-(--dialog-width) flex-col",
                      options.className,
                    ),
                  ),
              )
              .children(
                isComposer
                  ? [
                      // The title clears the 32px close button and a 12px gap.
                      h.div
                        .class("flex flex-col gap-1 pe-11")
                        .children(
                          d
                            .title(
                              h.h2
                                .attr("data-slot", "dialog-title")
                                .class("text-modal-title text-foreground"),
                            )
                            .children(options.title),
                          options.description !== undefined &&
                            d
                              .description(
                                h.p
                                  .attr("data-slot", "dialog-description")
                                  .class("text-ui-xs text-muted-foreground"),
                              )
                              .children(options.description),
                        ),
                      h.div.class("mt-4").children(options.content),
                      options.footer !== undefined &&
                        h.div
                          .class("mt-5 flex flex-wrap items-center justify-end gap-2")
                          .children(options.footer),
                      close(d),
                    ]
                  : [
                      d
                        .title(
                          h.h2
                            .attr("data-slot", "dialog-title")
                            .class(cx(dialogTitleClass, "pe-14")),
                        )
                        .children(options.title),
                      h.div
                        .class(cx(dialogBodyClass, options.footer === undefined && "pb-6"))
                        .children(
                          options.description !== undefined &&
                            d
                              .description(
                                h.p.attr("data-slot", "dialog-description").class(dialogCopyClass),
                              )
                              .children(options.description),
                          h.div.class("text-ui leading-copy").children(options.content),
                        ),
                      options.footer !== undefined &&
                        h.div.class(dialogFooterClass).children(options.footer),
                      close(d),
                    ],
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};

/**
 * Destructive or high-stakes confirmation dialog over `effect/ui/kit`'s
 * `AlertDialog` (DESIGN.md, Dialogs). Focus opens on the first field of
 * `body` when one is given, or else on the safe answer (Cancel), never on the
 * destructive one; Escape closes it and focus goes back to what opened it.
 * A destructive confirm is a filled `--destructive` button with white text.
 * `tertiary` puts a third, non-destructive answer at the start of the footer.
 * A dialog a menu item opens loses that item when the menu closes, and the
 * kit doesn't follow the menu's own focus return once the dialog has opened:
 * give the dialog an `id` and mark the menu's trigger with it
 * (`uiContextMenu`'s `finalFocusFor`) so focus goes back there.
 */
const uiAlertDialog = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly description: string;
    readonly cancelLabel?: string;
    readonly confirmLabel: string;
    readonly destructive?: boolean;
    readonly onCancel: () => Msg;
    readonly onConfirm: () => Msg;
    readonly body?: View.Input<Msg>;
    readonly tertiary?: { readonly label: string; readonly onPress: Msg };
    /**
     * The action it confirms can't run yet (another is in flight): the
     * confirm button is disabled and the dialog stays open until it can.
     */
    readonly busy?: boolean;
    /**
     * The popup's `id`. An element marked with `finalFocusFor` set to it
     * (a context menu's row) takes focus back when the dialog closes.
     */
    readonly id?: string;
  },
) =>
  AlertDialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onCancel() : undefined),
    props: { open: options.open, ...(options.id === undefined ? {} : { id: options.id }) },
    view: (d) => {
      const cancel = d.close(
        h.button
          .attrs({ "data-slot": "alert-dialog-cancel", type: "button" })
          .class(buttonClasses("outline", "default")),
      );

      return (
        d.portal(h.div)?.children(
          d.backdrop(h.div.attr("data-slot", "alert-dialog-backdrop").class(modalBackdropClass)),
          d
            .viewport(h.div.attr("data-slot", "alert-dialog-viewport").class(dialogViewportClass))
            .children(
              d
                .popup(
                  h.div
                    .attr("data-slot", "alert-dialog-popup")
                    .class(
                      cx(
                        dialogSurfaceClass,
                        "rounded-overlay flex max-w-(--dialog-width) flex-col",
                      ),
                    ),
                )
                .children(
                  d
                    .title(h.h2.attr("data-slot", "alert-dialog-title").class(dialogTitleClass))
                    .children(options.title),
                  h.div
                    .class(dialogBodyClass)
                    .children(
                      d
                        .description(
                          h.p.attr("data-slot", "alert-dialog-description").class(dialogCopyClass),
                        )
                        .children(options.description),
                      options.body,
                    ),
                  h.div
                    .attr("data-slot", "alert-dialog-footer")
                    .class(dialogFooterClass)
                    .children(
                      options.tertiary !== undefined &&
                        h.button
                          .attrs({ "data-slot": "alert-dialog-tertiary", type: "button" })
                          .class(buttonClasses("outline", "default", "me-auto"))
                          .on("click", () => options.tertiary?.onPress)
                          .children(options.tertiary.label),
                      (options.body === undefined ? d.initialFocus(cancel) : cancel).children(
                        options.cancelLabel ?? "Cancel",
                      ),
                      h.button
                        .attrs({
                          "data-slot": "alert-dialog-confirm",
                          disabled: options.busy === true ? "" : undefined,
                          type: "button",
                        })
                        .class(
                          buttonClasses(
                            options.destructive === true ? "destructive-solid" : "default",
                            "default",
                          ),
                        )
                        .on("click", () => options.onConfirm())
                        .children(options.confirmLabel),
                    ),
                ),
            ),
        ) ?? h.div.class("hidden")
      );
    },
  });

// ---------------------------------------------------------------------------
// Drawer / Sheet
// ---------------------------------------------------------------------------

type DrawerSide = "bottom" | "left" | "right";

const drawerViewportClasses: Readonly<Record<DrawerSide, string>> = {
  bottom: "fixed inset-0 z-50 flex items-end justify-center",
  left: "fixed inset-0 z-50 flex items-stretch justify-start",
  right: "fixed inset-0 z-50 flex items-stretch justify-end",
};

// Drawers take the dialog's surface (DESIGN.md, Dialogs): opaque --popover,
// --shadow-dialog and a 1px --hairline on the edge that faces the page.
const drawerPopupClasses: Readonly<Record<DrawerSide, string>> = {
  bottom:
    "overlay-motion border-t border-hairline bg-popover text-popover-foreground shadow-dialog relative flex max-h-[85dvh] w-full flex-col rounded-t-overlay p-4 outline-none sm:p-5",
  left: "overlay-motion border-r border-hairline bg-popover text-popover-foreground shadow-dialog relative flex h-full w-5/6 max-w-sm flex-col p-4 outline-none sm:p-5",
  right:
    "overlay-motion border-l border-hairline bg-popover text-popover-foreground shadow-dialog relative flex h-full w-11/12 max-w-md flex-col p-4 outline-none sm:p-5",
};

const drawerSwipeDirection: Readonly<Record<DrawerSide, "down" | "left" | "right">> = {
  bottom: "down",
  left: "left",
  right: "right",
};

const uiDrawer = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly side?: DrawerSide;
    readonly title: string;
    readonly description?: string;
    readonly closeLabel?: string;
    readonly className?: string;
    readonly onClose: () => Msg;
    /** Forwarded from `Drawer`'s `Settled` event (`false` once faded out). */
    readonly onSettled?: (open: boolean) => Msg;
    readonly content: View.Input<Msg, R>;
    readonly footer?: View.Input<Msg, R>;
  },
) => {
  const side = options.side ?? "right";

  return Drawer(h, {
    key: options.key,
    onEmit: (event) =>
      event._tag === "RequestedClose"
        ? options.onClose()
        : event._tag === "Settled"
          ? options.onSettled?.(event.open)
          : undefined,
    props: {
      open: options.open,
      swipeDirection: drawerSwipeDirection[side],
    },
    view: (drawer) =>
      drawer.portal(h.div)?.children(
        drawer.backdrop(h.div.attr("data-slot", "drawer-backdrop").class(modalBackdropClass)),
        drawer
          .viewport(h.div.attr("data-slot", "drawer-viewport").class(drawerViewportClasses[side]))
          .children(
            drawer
              .popup(
                h.div
                  .attrs({ "data-side": side, "data-slot": "drawer-popup" })
                  .class(cx(drawerPopupClasses[side], options.className)),
              )
              .children(
                h.div.class("flex items-start justify-between gap-3").children(
                  h.div
                    .class("flex flex-col gap-1")
                    .children(
                      drawer
                        .title(
                          h.h2
                            .attr("data-slot", "drawer-title")
                            .class("text-regular leading-5.75 font-semibold text-foreground"),
                        )
                        .children(options.title),
                      options.description !== undefined &&
                        drawer
                          .description(
                            h.p
                              .attr("data-slot", "drawer-description")
                              .class("text-ui-xs text-muted-foreground"),
                          )
                          .children(options.description),
                    ),
                  drawer
                    .close(
                      h.button
                        .attrs({
                          "aria-label": options.closeLabel ?? "Close",
                          "data-slot": "drawer-close",
                        })
                        .class(dialogCloseClass),
                    )
                    .children(icon(h, X, "size-4")),
                ),
                drawer
                  .content(
                    h.div
                      .attr("data-slot", "drawer-content")
                      .class("mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto"),
                  )
                  .children(options.content),
                options.footer !== undefined &&
                  h.div
                    .class("mt-4 flex items-center justify-end gap-2 border-t border-hairline pt-4")
                    .children(options.footer),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};

const uiSheet = uiDrawer;

// ---------------------------------------------------------------------------
// Shared overlay surfaces (DESIGN.md, Workspace Geometry: Menus, Selects,
// Tooltips; Overlay placement). Popovers, menus, selects, comboboxes and
// tooltips open and close with no animation: only dialogs and drawers use
// `overlay-motion` (and `modal-backdrop`).
// ---------------------------------------------------------------------------

/** Pixels an overlay keeps from the viewport's edges when it flips or shifts. */
const overlayCollisionPadding = 8;

const popoverPositionerClass = "z-50 m-0 overflow-visible border-0 bg-transparent p-0";

/** A tooltip's popup (DESIGN.md, Tooltips). */
const tooltipPopupBaseClass =
  "border-hairline bg-popover text-popover-foreground shadow-tooltip inline-flex items-center gap-2 rounded-lg border px-2 py-1.25 text-ui-xs leading-4.5 font-normal";

const tooltipPopupClass = cx(tooltipPopupBaseClass, "whitespace-nowrap");

/** A tooltip whose text may be long (a calendar event's): it wraps within `320px`. */
const tooltipWrapPopupClass = cx(tooltipPopupBaseClass, "max-w-80 wrap-break-word");

/** A popover, menu, select or combobox list: radius 12, 1px hairline, opaque, overlay shadow. */
const overlaySurfaceClass =
  "rounded-overlay border border-hairline bg-popover text-popover-foreground shadow-overlay outline-none";

const shortcutKeys = (shortcut: string | readonly string[]): readonly string[] =>
  typeof shortcut === "string" ? [shortcut] : shortcut;

// ---------------------------------------------------------------------------
// Popover
// ---------------------------------------------------------------------------

const uiPopover = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly align?: "center" | "end" | "start";
    readonly sideOffset?: number;
    readonly trigger: View.Input<Msg>;
    readonly triggerClassName?: string;
    readonly triggerAriaLabel?: string;
    readonly content: View.Input<Msg>;
    readonly className?: string;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
  },
) =>
  Popover(h, {
    key: options.key,
    onEmit: (event) => {
      let result: Msg | undefined;

      if (event._tag === "RequestedOpen") {
        result = options.onOpen();
      } else if (event._tag === "RequestedClose") {
        result = options.onClose();
      }

      return result;
    },
    props: {
      align: options.align ?? "start",
      collisionPadding: overlayCollisionPadding,
      open: options.open,
      side: options.side ?? "bottom",
      sideOffset: options.sideOffset ?? overlayPlacementPx.popoverOffset,
    },
    view: (popover) => {
      const triggerEl = h.button
        .attr("data-slot", "popover-trigger")
        .attr("type", "button")
        .class(options.triggerClassName ?? buttonClasses("outline", "default"));

      const labeledTrigger =
        options.triggerAriaLabel === undefined
          ? triggerEl
          : triggerEl.attr("aria-label", options.triggerAriaLabel);

      return h.div
        .class("inline-block")
        .children(
          popover.trigger({ element: labeledTrigger }).children(options.trigger),
          popover
            .portal(h.div)
            ?.children(
              popover
                .positioner(
                  h.div.attr("data-slot", "popover-positioner").class(popoverPositionerClass),
                )
                .children(
                  popover
                    .popup(
                      h.div
                        .attr("data-slot", "popover-popup")
                        .class(
                          cx(
                            overlaySurfaceClass,
                            "w-72 p-3 text-ui leading-copy",
                            options.className,
                          ),
                        ),
                    )
                    .children(options.content),
                ),
            ) ?? null,
        );
    },
  });

/**
 * A view bar's popover behind an icon (DESIGN.md, Header & view bars): a
 * `28×28` pill, transparent until the pointer is on it or its popover is
 * open, its `14px` icon in `--ink-tertiary`, named by `label` for assistive
 * tech and in a tooltip. `marked` adds a `6px` `--brand` dot at its top end
 * corner, for a filter or a display that differs from the default; the dot
 * is out of the flow, so it never changes the bar's size. The tooltip hides
 * while the popover is open. Both open states are the caller's;
 * `IconPopover` (overlays/icon-popover.ts) keeps the tooltip's itself.
 */
const uiIconPopover = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly label: string;
    readonly icon: View.Input<Msg>;
    readonly marked?: boolean;
    /** Accessible description announced to screen readers when `marked` is true. */
    readonly markedLabel?: string;
    readonly align?: "center" | "end" | "start";
    readonly content: View.Input<Msg>;
    readonly className?: string;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly tooltipOpen: boolean;
    readonly onTooltipOpen: () => Msg;
    readonly onTooltipClose: () => Msg;
  },
) =>
  // The tooltip holds the popover, so the popover's trigger is drawn in the
  // popover's own view, where its open state and anchor are its own; the
  // tooltip only adds its events and its id to that trigger.
  Tooltip(h, {
    key: `${options.key}-tooltip`,
    onEmit: {
      RequestedClose: () => options.onTooltipClose(),
      RequestedOpen: () => options.onTooltipOpen(),
    },
    props: {
      collisionPadding: overlayCollisionPadding,
      delay: motionMs.tooltipDelay,
      disabled: options.open,
      open: options.tooltipOpen && !options.open,
      side: "bottom",
      sideOffset: overlayPlacementPx.tooltipOffset,
    },
    view: (tooltip) =>
      h.span.class("inline-flex").children(
        Popover(h, {
          key: options.key,
          onEmit: (event) => {
            let result: Msg | undefined;

            if (event._tag === "RequestedOpen") {
              result = options.onOpen();
            } else if (event._tag === "RequestedClose") {
              result = options.onClose();
            }

            return result;
          },
          props: {
            align: options.align ?? "start",
            collisionPadding: overlayCollisionPadding,
            open: options.open,
            side: "bottom",
            sideOffset: overlayPlacementPx.popoverOffset,
          },
          view: (popover) =>
            h.span.class("inline-flex").children(
              popover
                .trigger({
                  element: tooltip.trigger(
                    h.button
                      .attrs({
                        ...(options.marked === true
                          ? {
                              "aria-description": options.markedLabel ?? "Active",
                              "data-marked": "",
                            }
                          : {}),
                        "aria-label": options.label,
                        "data-slot": "icon-popover-trigger",
                        type: "button",
                      })
                      .class(buttonClasses("ghost", "icon-sm", "relative")),
                  ),
                })
                .children(
                  options.icon,
                  options.marked === true &&
                    h.span
                      .attrs({ "aria-hidden": "true", "data-slot": "icon-popover-mark" })
                      .class("absolute top-1 right-1 size-1.5 rounded-full bg-brand"),
                ),
              popover
                .portal(h.div)
                ?.children(
                  popover
                    .positioner(
                      h.div.attr("data-slot", "popover-positioner").class(popoverPositionerClass),
                    )
                    .children(
                      popover
                        .popup(
                          h.div
                            .attr("data-slot", "popover-popup")
                            .class(
                              cx(
                                overlaySurfaceClass,
                                "text-ui leading-copy",
                                options.className ?? "w-72 p-3",
                              ),
                            ),
                        )
                        .children(options.content),
                    ),
                ) ?? null,
            ),
        }),
        tooltip
          .positioner(h.div.attr("data-slot", "tooltip-positioner").class(popoverPositionerClass))
          ?.children(
            tooltip
              .popup(
                h.div
                  .attrs({ "data-slot": "tooltip-content", role: "tooltip" })
                  .class(tooltipPopupClass),
              )
              .children(options.label),
          ) ?? null,
      ),
  });

// ---------------------------------------------------------------------------
// DropdownMenu & ContextMenu
// ---------------------------------------------------------------------------

/**
 * One row of a `uiDropdownMenu` or `uiContextMenu` that opens no submenu.
 * `checked` makes it a checkbox item, or with `radioGroup` a radio item of
 * that group (adjacent entries of one group share a `role="group"`).
 */
interface MenuItemEntry {
  readonly value: string;
  readonly label: string;
  readonly icon?: IconNode;
  readonly shortcut?: string | readonly string[];
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly checked?: boolean;
  readonly radioGroup?: string;
  readonly separatorBefore?: boolean;
  readonly submenu?: never;
}

/** A row that opens a nested menu of plain rows to its side. */
interface SubmenuEntry extends Omit<MenuItemEntry, "checked" | "radioGroup" | "submenu"> {
  readonly checked?: never;
  readonly radioGroup?: never;
  readonly submenu: readonly MenuItemEntry[];
}

type MenuEntry = MenuItemEntry | SubmenuEntry;

/** The open submenu of a menu: which entry's submenu shows, and how it asks to change. */
interface MenuSubmenuState<Msg> {
  readonly submenuOpen?: string | null;
  readonly onSubmenuOpen?: (value: string) => Msg;
  readonly onSubmenuClose?: () => Msg;
}

/**
 * A menu's rows, and its submenu's open state when a row has a submenu:
 * then `submenuOpen`, `onSubmenuOpen` and `onSubmenuClose` are required.
 * The caller sets `submenuOpen` back to `null` when the menu closes
 * (`onClose`) or a row is picked (`onSelect`), or the submenu shows again
 * the next time the menu opens.
 */
type MenuRows<Msg> =
  | {
      readonly items: readonly MenuItemEntry[];
      readonly submenuOpen?: undefined;
      readonly onSubmenuOpen?: undefined;
      readonly onSubmenuClose?: undefined;
    }
  | {
      readonly items: readonly MenuEntry[];
      readonly submenuOpen: string | null;
      readonly onSubmenuOpen: (value: string) => Msg;
      readonly onSubmenuClose: () => Msg;
    };

type MenuParts = Component.Headless.Parts<typeof Menu>;

type MenuEntryParts = Pick<
  MenuParts,
  | "checkboxItem"
  | "checkboxItemIndicator"
  | "item"
  | "radioGroup"
  | "radioItem"
  | "radioItemIndicator"
  | "separator"
>;

/** A menu's popup: list padding 6 0, rows full width with their highlight inset 4. */
const menuPopupClass = cx(overlaySurfaceClass, "min-w-44 py-1.5 text-ui");

/** A menu row: 32 tall, padding 0 18 0 14, small 450, 16px icon, gap 8. */
const menuItemClass = (destructive?: boolean): string =>
  cx(
    "overlay-row data-[disabled]:pointer-events-none data-[disabled]:opacity-50 flex h-8 cursor-pointer items-center gap-2 pr-4.5 pl-3.5 text-ui font-normal outline-none select-none",
    destructive === true
      ? "text-destructive-text [--overlay-row-fill:var(--destructive-tint)]"
      : "text-ink-muted data-[highlighted]:text-foreground",
  );

/** A 1px hairline centred in the 12px gap between sections (globals.css sets the gap). */
const menuSeparatorClass = "h-px bg-hairline";

const menuItemsOf = (entries: readonly MenuEntry[]) =>
  entries.map((entry) => ({
    checked: entry.checked,
    disabled: entry.disabled,
    label: entry.label,
    value: entry.value,
  }));

/**
 * The leading 16px slot of a row: its icon, a check while a checkbox or
 * radio item is checked, or, when a sibling row has an icon or a check, an
 * empty slot so the labels line up.
 */
const menuLeading = <Msg>(
  h: Html.H<Msg>,
  entry: MenuEntry,
  indicator: View.Input<Msg>,
  aligned: boolean,
) => {
  if (entry.icon !== undefined) {
    return icon(h, entry.icon, "size-4 shrink-0 text-ink-tertiary");
  }

  if (entry.checked !== undefined) {
    return h.span
      .class("inline-flex size-4 shrink-0 items-center justify-center")
      .children(indicator);
  }

  return aligned && h.span.attr("aria-hidden", "true").class("size-4 shrink-0");
};

const menuTrailing = <Msg>(h: Html.H<Msg>, entry: MenuItemEntry, indicator: View.Input<Msg>) => [
  entry.icon !== undefined && entry.checked !== undefined
    ? h.span
        .class("ml-auto inline-flex size-4 shrink-0 items-center justify-center")
        .children(indicator)
    : null,
  entry.shortcut !== undefined ? uiKbdSequence(h, shortcutKeys(entry.shortcut), "ml-auto") : null,
];

/**
 * Draws a menu's entries with the kit's parts: plain, checkbox and radio
 * items, separators, and one level of submenus.
 */
const menuEntries = <Msg>(
  h: Html.H<Msg>,
  menu: MenuEntryParts,
  options: MenuSubmenuState<Msg> & {
    readonly entries: readonly MenuEntry[];
    readonly slot: "context-menu" | "dropdown-menu";
    readonly keyPrefix: string;
    readonly onSelect: (value: string) => Msg | undefined;
  },
): readonly View.Input<Msg>[] => {
  const { entries, slot } = options;
  // A row without an icon or a check keeps a 16px leading slot when a
  // sibling has one, so every label starts at the same x.
  const aligned = entries.some((entry) => entry.icon !== undefined || entry.checked !== undefined);

  const row = (entry: MenuEntry): View.Input<Msg> => {
    if (entry.submenu !== undefined) {
      const submenuEntries = entry.submenu;

      return Menu(h, {
        key: `${options.keyPrefix}-sub-${entry.value}`,
        onEmit: (event) => {
          let result: Msg | undefined;

          if (event._tag === "Picked") {
            result = options.onSelect(event.value);
          } else if (event._tag === "RequestedOpen") {
            result = options.onSubmenuOpen?.(entry.value);
          } else if (event._tag === "RequestedClose") {
            result = options.onSubmenuClose?.();
          }

          return result;
        },
        props: {
          collisionPadding: overlayCollisionPadding,
          items: menuItemsOf(submenuEntries),
          open: options.submenuOpen === entry.value,
          parentItem: entry.value,
          side: "right",
          sideOffset: overlayPlacementPx.popoverOffset,
        },
        view: (submenu) =>
          h.div.class("contents").children(
            menu
              .item({
                element: submenu.submenuTrigger(
                  h.div
                    .attr("data-slot", `${slot}-submenu-trigger`)
                    .class(
                      cx(menuItemClass(entry.destructive), "data-[popup-open]:text-foreground"),
                    ),
                ),
                value: entry.value,
              })
              .children(
                menuLeading(h, entry, null, aligned),
                h.span.class("min-w-0 flex-1 truncate").children(entry.label),
                icon(h, ChevronRight, "size-4 shrink-0 text-ink-tertiary"),
              ),
            submenu
              .positioner(
                h.div.attr("data-slot", `${slot}-positioner`).class(popoverPositionerClass),
              )
              ?.children(
                submenu
                  .popup(h.div.attr("data-slot", `${slot}-content`).class(menuPopupClass))
                  .children(
                    ...menuEntries(h, submenu, {
                      entries: submenuEntries,
                      keyPrefix: `${options.keyPrefix}-${entry.value}`,
                      onSelect: options.onSelect,
                      slot,
                    }),
                  ),
              ) ?? null,
          ),
      });
    }

    if (entry.checked === undefined) {
      return menu
        .item({
          element: h.div
            .key(entry.value)
            .attr("data-slot", `${slot}-item`)
            .class(menuItemClass(entry.destructive)),
          value: entry.value,
        })
        .children(
          menuLeading(h, entry, null, aligned),
          h.span.class("min-w-0 flex-1 truncate").children(entry.label),
          entry.shortcut !== undefined && uiKbdSequence(h, shortcutKeys(entry.shortcut)),
        );
    }

    if (entry.radioGroup !== undefined) {
      const indicator =
        menu
          .radioItemIndicator({ element: h.span.class("inline-flex"), value: entry.value })
          ?.children(icon(h, Check, "size-4")) ?? null;

      return menu
        .radioItem({
          element: h.div
            .key(entry.value)
            .attr("data-slot", `${slot}-radio-item`)
            .class(menuItemClass(entry.destructive)),
          value: entry.value,
        })
        .children(
          menuLeading(h, entry, indicator, aligned),
          h.span.class("min-w-0 flex-1 truncate").children(entry.label),
          ...menuTrailing(h, entry, indicator),
        );
    }

    const indicator =
      menu
        .checkboxItemIndicator({ element: h.span.class("inline-flex"), value: entry.value })
        ?.children(icon(h, Check, "size-4")) ?? null;

    return menu
      .checkboxItem({
        element: h.div
          .key(entry.value)
          .attr("data-slot", `${slot}-checkbox-item`)
          .class(menuItemClass(entry.destructive)),
        value: entry.value,
      })
      .children(
        menuLeading(h, entry, indicator, aligned),
        h.span.class("min-w-0 flex-1 truncate").children(entry.label),
        ...menuTrailing(h, entry, indicator),
      );
  };

  const children: View.Input<Msg>[] = [];
  let index = 0;

  while (index < entries.length) {
    const entry = entries[index];

    if (entry === undefined) {
      break;
    }

    if (entry.separatorBefore === true && index > 0) {
      children.push(
        menu.separator(
          h.div
            .key(`sep-${entry.value}`)
            .attr("data-slot", `${slot}-separator`)
            .class(menuSeparatorClass),
        ),
      );
    }

    const group = entry.checked !== undefined ? entry.radioGroup : undefined;

    if (group === undefined) {
      children.push(row(entry));
      index += 1;
    } else {
      const members: MenuItemEntry[] = [];

      while (index < entries.length) {
        const member = entries[index];

        if (
          member === undefined ||
          member.submenu !== undefined ||
          member.radioGroup !== group ||
          member.checked === undefined ||
          (members.length > 0 && member.separatorBefore === true)
        ) {
          break;
        }

        members.push(member);
        index += 1;
      }

      // Keyed by its first member: two runs of one group (split by a
      // separator) keep distinct keys.
      children.push(
        menu
          .radioGroup(
            h.div
              .key(`group-${members[0]?.value ?? group}`)
              .attr("data-slot", `${slot}-radio-group`),
          )
          .children(...members.map(row)),
      );
    }
  }

  return children;
};

const uiDropdownMenu = <Msg>(
  h: Html.H<Msg>,
  options: MenuRows<Msg> & {
    readonly key: string;
    readonly open: boolean;
    readonly trigger: View.Input<Msg>;
    readonly triggerClassName?: string;
    readonly triggerAriaLabel?: string;
    readonly wrapperClassName?: string;
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly align?: "center" | "end" | "start";
    /**
     * The menu was opened from the keyboard elsewhere (a shortcut), so it
     * highlights its first item as a keyboard open on its trigger does. The
     * caller clears it when the menu closes (`onClose`), or the next open
     * with the pointer highlights the first item too.
     */
    readonly openedByKeyboard?: boolean;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg | undefined;
  },
) =>
  Menu(h, {
    key: options.key,
    onEmit: (event) => {
      let result: Msg | undefined;

      if (event._tag === "Picked") {
        result = options.onSelect(event.value);
      } else if (event._tag === "RequestedOpen") {
        result = options.onOpen();
      } else if (event._tag === "RequestedClose") {
        result = options.onClose();
      }

      return result;
    },
    props: {
      align: options.align ?? "start",
      collisionPadding: overlayCollisionPadding,
      items: menuItemsOf(options.items),
      open: options.open,
      ...(options.openedByKeyboard === true ? { openMethod: "keyboard" as const } : {}),
      side: options.side ?? "bottom",
      sideOffset: overlayPlacementPx.popoverOffset,
    },
    view: (menu) => {
      const btn = h.button
        .attr("data-slot", "dropdown-menu-trigger")
        .attr("type", "button")
        .class(options.triggerClassName ?? buttonClasses("outline", "default"));

      const labeledBtn =
        options.triggerAriaLabel === undefined
          ? btn
          : btn.attr("aria-label", options.triggerAriaLabel);

      return h.div.class(options.wrapperClassName ?? "inline-block").children(
        menu.trigger({ element: labeledBtn }).children(options.trigger),
        menu
          .positioner(h.div.attr("data-slot", "menu-positioner").class(popoverPositionerClass))
          ?.children(
            menu
              .popup(h.div.attr("data-slot", "dropdown-menu-content").class(menuPopupClass))
              .children(
                ...menuEntries(h, menu, {
                  entries: options.items,
                  keyPrefix: options.key,
                  onSelect: options.onSelect,
                  slot: "dropdown-menu",
                  ...(options.submenuOpen !== undefined
                    ? { submenuOpen: options.submenuOpen }
                    : {}),
                  ...(options.onSubmenuOpen !== undefined
                    ? { onSubmenuOpen: options.onSubmenuOpen }
                    : {}),
                  ...(options.onSubmenuClose !== undefined
                    ? { onSubmenuClose: options.onSubmenuClose }
                    : {}),
                }),
              ),
          ) ?? null,
      );
    },
  });

// An icon menu's button, with the page's ref when it gives one.
const iconMenuTrigger = <Msg>(
  button: Html.Element<Msg, never, Html.EventsOf<"button">, HTMLButtonElement, "button">,
  ref: Renderer.Ref<HTMLButtonElement> | undefined,
) => (ref === undefined ? button : button.ref(ref));

/**
 * A `⋯` menu behind an icon (DESIGN.md, Detail pages): a `28×28` ghost pill
 * with its `14px` icon in `--ink-tertiary`, named by `label` for assistive
 * tech and in a tooltip, opening a dropdown menu `4px` below it. The tooltip
 * hides while the menu is open. Both open states are the caller's. A confirm
 * a row opened names its popup in `finalFocusFor`, so the trigger takes focus
 * back when it closes (INTERACTIONS.md, Focus when an overlay opens).
 */
const uiIconMenu = <Msg>(
  h: Html.H<Msg>,
  options: MenuRows<Msg> & {
    readonly key: string;
    readonly open: boolean;
    readonly label: string;
    /**
     * The button's name when the tooltip's `label` is too short to tell
     * rows apart ("More actions for @northwind"); the tooltip keeps `label`.
     */
    readonly ariaLabel?: string;
    /** The trigger, so a page can move focus to it. */
    readonly ref?: Renderer.Ref<HTMLButtonElement>;
    readonly icon: View.Input<Msg>;
    /**
     * `"row"`: a list row's menu (DESIGN.md, Data lists), a `32px` pill for a
     * `16px` icon; the default is the header's `28px` one.
     */
    readonly size?: "default" | "row";
    /** The trigger's own look, in place of the ghost pill (the rail's switcher and account). */
    readonly triggerClassName?: string;
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly align?: "center" | "end" | "start";
    /** Where the tooltip opens, below the trigger by default. */
    readonly tooltipSide?: "bottom" | "left" | "right" | "top";
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg | undefined;
    readonly tooltipOpen: boolean;
    readonly onTooltipOpen: () => Msg;
    readonly onTooltipClose: () => Msg;
    /**
     * The `id` of a confirm a row of the menu opened: closing, it gives focus
     * back to the trigger, as the menu's own close already has.
     */
    readonly finalFocusFor?: string;
  },
) =>
  // The tooltip holds the menu, so the menu's trigger is drawn in the menu's
  // own view, where its open state and anchor are its own; the tooltip only
  // adds its events and its id to that trigger.
  Tooltip(h, {
    key: `${options.key}-tooltip`,
    onEmit: {
      RequestedClose: () => options.onTooltipClose(),
      RequestedOpen: () => options.onTooltipOpen(),
    },
    props: {
      collisionPadding: overlayCollisionPadding,
      delay: motionMs.tooltipDelay,
      disabled: options.open,
      open: options.tooltipOpen && !options.open,
      side: options.tooltipSide ?? "bottom",
      sideOffset: overlayPlacementPx.tooltipOffset,
    },
    view: (tooltip) =>
      h.span.class("inline-flex").children(
        Menu(h, {
          key: options.key,
          onEmit: (event) => {
            let result: Msg | undefined;

            if (event._tag === "Picked") {
              result = options.onSelect(event.value);
            } else if (event._tag === "RequestedOpen") {
              result = options.onOpen();
            } else if (event._tag === "RequestedClose") {
              result = options.onClose();
            }

            return result;
          },
          props: {
            align: options.align ?? "start",
            collisionPadding: overlayCollisionPadding,
            items: menuItemsOf(options.items),
            open: options.open,
            side: options.side ?? "bottom",
            sideOffset: overlayPlacementPx.popoverOffset,
          },
          view: (menu) =>
            h.span.class("inline-flex").children(
              menu
                .trigger({
                  element: tooltip.trigger(
                    iconMenuTrigger(
                      h.button
                        .attrs({
                          "aria-label": options.ariaLabel ?? options.label,
                          "data-final-focus": options.finalFocusFor,
                          "data-slot": "icon-menu-trigger",
                          type: "button",
                        })
                        .class(
                          options.triggerClassName ??
                            buttonClasses("ghost", options.size === "row" ? "icon" : "icon-sm"),
                        ),
                      options.ref,
                    ),
                  ),
                })
                .children(options.icon),
              menu
                .positioner(
                  h.div.attr("data-slot", "menu-positioner").class(popoverPositionerClass),
                )
                ?.children(
                  menu
                    .popup(h.div.attr("data-slot", "dropdown-menu-content").class(menuPopupClass))
                    .children(
                      ...menuEntries(h, menu, {
                        entries: options.items,
                        keyPrefix: options.key,
                        onSelect: options.onSelect,
                        slot: "dropdown-menu",
                        ...(options.submenuOpen !== undefined
                          ? { submenuOpen: options.submenuOpen }
                          : {}),
                        ...(options.onSubmenuOpen !== undefined
                          ? { onSubmenuOpen: options.onSubmenuOpen }
                          : {}),
                        ...(options.onSubmenuClose !== undefined
                          ? { onSubmenuClose: options.onSubmenuClose }
                          : {}),
                      }),
                    ),
                ) ?? null,
            ),
        }),
        tooltip
          .positioner(h.div.attr("data-slot", "tooltip-positioner").class(popoverPositionerClass))
          ?.children(
            tooltip
              .popup(
                h.div
                  .attrs({ "data-slot": "tooltip-content", role: "tooltip" })
                  .class(tooltipPopupClass),
              )
              .children(options.label),
          ) ?? null,
      ),
  });

/**
 * Makes an element the area a `uiContextMenu` opens on (`row`): a right
 * click, a long press, the Menu key or Shift+F10 on it opens the menu. The
 * element keeps its own attributes: the kit adds `tabindex="0"` only when
 * it has none.
 */
type ContextMenuTrigger = <B extends View.PartTarget<"div">>(element: B) => ReturnType<B["attr"]>;

const uiContextMenu = <Msg>(
  h: Html.H<Msg>,
  options: MenuRows<Msg> & {
    readonly key: string;
    readonly open: boolean;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg | undefined;
    readonly className?: string;
    /** The `id` of a dialog this menu opened: closing, it gives focus back to the target. */
    readonly finalFocusFor?: string;
  } & (
      | {
          readonly target: View.Input<Msg>;
          /**
           * Attributes of the element the menu opens on, which wraps
           * `target`: in a list of rows it is the list item (`role:
           * "listitem"`), and `tabindex: "-1"` keeps it out of the tab order
           * (the kit makes it a tab stop otherwise), so the Menu key and
           * Shift+F10 open the menu from a control inside it.
           */
          readonly triggerAttributes?: Readonly<Record<string, string>>;
          readonly row?: never;
        }
      | {
          readonly target?: never;
          readonly triggerAttributes?: never;
          /**
           * Draws the element the menu opens on itself, through `trigger`,
           * with no element around it: an option of a listbox (`uiDataRow`'s
           * `trigger`) keeps its own role and roving `tabindex`, so the
           * listbox owns only options and the list stays one tab stop.
           */
          readonly row: (trigger: ContextMenuTrigger) => View.Input<Msg>;
        }
    ),
) =>
  ContextMenu(h, {
    key: options.key,
    onEmit: (event) => {
      let result: Msg | undefined;

      if (event._tag === "Picked") {
        result = options.onSelect(event.value);
      } else if (event._tag === "RequestedOpen") {
        result = options.onOpen();
      } else if (event._tag === "RequestedClose") {
        result = options.onClose();
      }

      return result;
    },
    props: {
      // At the pointer: the popup's corner 4px right of it, level with it.
      alignOffset: overlayPlacementPx.contextMenuOffsetX,
      collisionPadding: overlayCollisionPadding,
      items: menuItemsOf(options.items),
      open: options.open,
      sideOffset: 0,
    },
    // The positioner (and every row in it) is drawn only while the kit shows
    // the menu (`mounted`: open, and through its close): a list of rows each
    // with a context menu keeps no hidden menus in the page, and the kit's
    // close still runs, so focus goes back to the element that had it (the
    // row). A dialog an item opened needs `finalFocusFor` to do the same.
    view: (menu) =>
      h.div.class(cx("contents", options.className)).children(
        options.row !== undefined
          ? options.row((element) =>
              menu.trigger(element.attr("data-final-focus", options.finalFocusFor)),
            )
          : menu
              .trigger(
                h.div.attrs({
                  ...options.triggerAttributes,
                  "data-final-focus": options.finalFocusFor,
                  "data-slot": "context-menu-trigger",
                }),
              )
              .children(options.target),
        menu.mounted
          ? (menu
              .positioner(
                h.div.attr("data-slot", "context-menu-positioner").class(popoverPositionerClass),
              )
              ?.children(
                menu
                  .popup(h.div.attr("data-slot", "context-menu-content").class(menuPopupClass))
                  .children(
                    ...menuEntries(h, menu, {
                      entries: options.items,
                      keyPrefix: options.key,
                      onSelect: options.onSelect,
                      slot: "context-menu",
                      ...(options.submenuOpen !== undefined
                        ? { submenuOpen: options.submenuOpen }
                        : {}),
                      ...(options.onSubmenuOpen !== undefined
                        ? { onSubmenuOpen: options.onSubmenuOpen }
                        : {}),
                      ...(options.onSubmenuClose !== undefined
                        ? { onSubmenuClose: options.onSubmenuClose }
                        : {}),
                    }),
                  ),
              ) ?? null)
          : null,
      ),
  });

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------

const withTooltips = <Msg, R = never>(h: Html.H<Msg>, content: View.Content<Msg, R>) =>
  TooltipProvider(h, {
    props: { timeout: 300 },
    view: () => content,
  });

/**
 * A tooltip on a button or a link (`href`): `--popover` surface, 1px hairline,
 * radius 8, `--shadow-tooltip`, mini text, compact keycaps after an 8px gap;
 * the trigger gets the keys as `aria-keyshortcuts` when they are a chord or
 * one key. It shows
 * `500ms` after the pointer rests on the trigger (at once on keyboard focus),
 * `8px` below it and centred, with no animation. The open state is the
 * caller's; `TooltipTrigger` (overlays/tooltip-trigger.ts) keeps it itself.
 */
const uiTooltip = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly label: string;
    /**
     * What the popup shows in place of `label`, such as a calendar event's
     * text read only once the tooltip opens; `label` still names the trigger.
     */
    readonly content?: View.Input<Msg, R>;
    readonly shortcut?: string | readonly string[];
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly trigger: View.Input<Msg>;
    readonly triggerAriaLabel?: string;
    readonly triggerClassName?: string;
    /** The trigger button, so a caller can move focus to it. */
    readonly triggerRef?: Renderer.Ref<HTMLButtonElement>;
    /** The trigger's `data-slot`, `tooltip-trigger` when left out. */
    readonly triggerSlot?: string;
    /** More attributes for the trigger, such as `aria-current` or `data-active`. */
    readonly triggerAttrs?: Readonly<Record<string, string>>;
    /** The class of the span around the trigger, `inline-flex` when left out. */
    readonly wrapperClassName?: string;
    /** Draws the trigger as a link to `href` instead of a button. */
    readonly href?: string;
    /** The text may be long: it wraps within `320px` rather than keeping one line. */
    readonly wrap?: boolean;
    readonly onPress?: () => Msg | undefined;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
  },
) => {
  const triggerAriaLabel =
    options.triggerAriaLabel ?? (typeof options.trigger === "string" ? undefined : options.label);
  const keyShortcuts =
    options.shortcut === undefined ? undefined : ariaKeyShortcutsOf(shortcutKeys(options.shortcut));

  return Tooltip(h, {
    key: options.key,
    onEmit: {
      RequestedClose: () => options.onClose(),
      RequestedOpen: () => options.onOpen(),
    },
    props: {
      collisionPadding: overlayCollisionPadding,
      delay: motionMs.tooltipDelay,
      open: options.open,
      side: options.side ?? "bottom",
      sideOffset: overlayPlacementPx.tooltipOffset,
    },
    view: (tooltip) => {
      const attrs: Record<string, string> = {
        ...options.triggerAttrs,
        "data-slot": options.triggerSlot ?? "tooltip-trigger",
        ...(triggerAriaLabel !== undefined ? { "aria-label": triggerAriaLabel } : {}),
        // The keys the tooltip shows, for assistive technology too.
        ...(keyShortcuts !== undefined ? { "aria-keyshortcuts": keyShortcuts } : {}),
      };
      const triggerClass = options.triggerClassName ?? "inline-flex items-center justify-center";
      const onPress = options.onPress;

      const baseButton = h.button
        .attrs({ ...attrs, type: "button" })
        .class(triggerClass)
        .on("click", () => onPress?.());
      const triggerButton =
        options.triggerRef === undefined ? baseButton : baseButton.ref(options.triggerRef);

      const trigger =
        options.href === undefined
          ? tooltip.trigger(triggerButton)
          : tooltip.trigger(
              h.a
                .attrs({ ...attrs, href: options.href })
                .class(triggerClass)
                .on("click", () => onPress?.()),
            );

      return h.span
        .class(options.wrapperClassName ?? "inline-flex")
        .children(
          trigger.children(options.trigger),
          tooltip
            .positioner(h.div.attr("data-slot", "tooltip-positioner").class(popoverPositionerClass))
            ?.children(
              tooltip
                .popup(
                  h.div
                    .attrs({ "data-slot": "tooltip-content", role: "tooltip" })
                    .class(options.wrap === true ? tooltipWrapPopupClass : tooltipPopupClass),
                )
                .children(
                  options.content ?? options.label,
                  options.shortcut !== undefined &&
                    uiKbdSequence(h, shortcutKeys(options.shortcut), undefined, "compact"),
                ),
            ) ?? null,
        );
    },
  });
};

// ---------------------------------------------------------------------------
// Select & Combobox
// ---------------------------------------------------------------------------

interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

/** A select or combobox list: padding 4 0 (globals.css makes it the trigger's width plus 24). */
const selectPopupClass = cx(overlaySurfaceClass, "max-h-64 overflow-y-auto py-1 text-ui");

/** A select or combobox option: 32 tall, padding 0 35 0 12, small 450, a 16px check at the end. */
const selectItemClass =
  "overlay-row data-[highlighted]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 flex h-8 cursor-pointer items-center pr-8.75 pl-3 text-ui font-normal text-ink-muted outline-none select-none";

const selectCheckClass = "absolute inset-y-0 right-3 inline-flex items-center text-foreground";

// The select trigger (DESIGN.md, Form controls): a borderless value, 30px
// tall (28px at sm, 24px at xs), padding 1 28 1 10, its 10px chevron 11px from
// the end. It is transparent, so it takes the surface it sits on; under the
// pointer it takes the --control-hover tint, and while its list is open it
// keeps that tint and adds the pressed ring and the panel shadow, which fade
// over 150ms on plain ease when it closes. Focused, it has the text field's
// 1px --brand-focus outline laid over its border; invalid, a --destructive
// border, which the focus outline covers.
const selectTriggerBaseClasses =
  "relative inline-flex cursor-pointer items-center rounded-lg py-0.25 text-left text-ui font-normal text-foreground transition-[background-color,border-color,color,box-shadow] duration-(--speed-control-fade) ease-control outline-none hover:bg-control-hover aria-expanded:bg-control-hover aria-expanded:shadow-control-ring-pressed focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus aria-invalid:border-destructive data-[size=default]:h-7.5 data-[size=sm]:h-7 data-[size=xs]:h-6 data-[size=xs]:text-ui-xs data-[text=mini]:text-ui-xs data-[text=mini]:font-medium data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

const selectTriggerDensityClasses: Readonly<Record<"compact" | "default", string>> = {
  compact: "pr-5 pl-1.5",
  default: "pr-7 pl-2.5",
};

const selectTriggerMaxWidthClasses: Readonly<Record<"compact" | "full", string>> = {
  compact: "max-w-40",
  full: "max-w-full",
};

const selectTriggerSurfaceClasses: Readonly<Record<"ghost" | "outline", string>> = {
  ghost: "border border-transparent bg-transparent",
  outline: "border border-hairline bg-surface-2/40",
};

const selectTriggerClasses = cx(
  selectTriggerBaseClasses,
  selectTriggerDensityClasses.default,
  selectTriggerMaxWidthClasses.full,
  selectTriggerSurfaceClasses.ghost,
);

const selectChevronBaseClass =
  "pointer-events-none absolute top-1/2 inline-flex -translate-y-1/2 text-muted-foreground";

const selectChevronClasses: Readonly<Record<"compact" | "default", string>> = {
  compact: cx(selectChevronBaseClass, "right-1.5"),
  default: cx(selectChevronBaseClass, "right-2.75"),
};

const uiSelect = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly id?: string;
    readonly open: boolean;
    readonly value: string;
    readonly placeholder?: string;
    readonly name?: string;
    readonly disabled?: boolean;
    readonly size?: "default" | "sm" | "xs";
    /** `compact` tightens horizontal padding so paired selects stay on one line in narrow cards. */
    readonly density?: "compact" | "default";
    /** `ghost` (default) is borderless; `outline` adds a hairline border for compact popover pickers. */
    readonly surface?: "ghost" | "outline";
    /**
     * `full` (the default) fills its box; `fit` is as wide as its value, up to
     * the box (an analytics widget's header passes its own `max-w-*`).
     */
    readonly width?: "fit" | "full";
    /**
     * `full` (default) caps width at `max-w-full`; `compact` caps width at
     * `max-w-40` without colliding with `max-w-full` under Tailwind v4 `cx()`.
     */
    readonly maxWidth?: "compact" | "full";
    /** `mini` sets the value in `mini` at weight `500` (an analytics widget's header). */
    readonly text?: "mini" | "small";
    /** Set to `false` when nested inside a `Popover` so sibling controls stay visible and interactive. */
    readonly modal?: boolean;
    /** Defaults to `true` (selected option over trigger); set `false` to anchor below trigger. */
    readonly alignItemWithTrigger?: boolean;
    readonly align?: "center" | "end" | "start";
    readonly ariaLabel?: string;
    readonly invalid?: boolean;
    readonly items: readonly SelectOption[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onChange: (value: string) => Msg;
    readonly className?: string;
  },
) => {
  const size = options.size ?? "default";
  const density = options.density ?? "default";
  const surface = options.surface ?? "ghost";
  const maxWidth = options.maxWidth ?? "full";

  return Select(h, {
    key: options.key,
    onEmit: (event) => {
      let result: Msg | undefined;

      if (event._tag === "Picked") {
        result = options.onChange(String(event.value ?? ""));
      } else if (event._tag === "RequestedOpen") {
        result = options.onOpen();
      } else if (event._tag === "RequestedClose") {
        result = options.onClose();
      }

      return result;
    },
    props: {
      ...(options.align === undefined ? {} : { align: options.align }),
      // Item-aligned by default: the selected option opens over the trigger.
      alignItemWithTrigger: options.alignItemWithTrigger ?? true,
      collisionPadding: overlayCollisionPadding,
      disabled: options.disabled,
      ...(options.id === undefined ? {} : { id: options.id }),
      items: options.items.map((item) => ({
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      ...(options.modal === undefined ? {} : { modal: options.modal }),
      name: options.name,
      open: options.open,
      ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
      sideOffset: overlayPlacementPx.popoverOffset,
      value: options.value,
    },
    view: (select) => {
      const fit = options.width === "fit";
      const triggerBase = h.button
        .attrs({
          "data-size": size,
          "data-slot": "select-trigger",
          ...(options.text === "mini" ? { "data-text": "mini" } : {}),
        })
        .class(
          cx(
            selectTriggerBaseClasses,
            selectTriggerDensityClasses[density],
            selectTriggerMaxWidthClasses[maxWidth],
            selectTriggerSurfaceClasses[surface],
            fit ? "w-auto" : "w-full",
            options.className,
          ),
        );

      const labelled =
        options.ariaLabel === undefined
          ? triggerBase
          : triggerBase.attr("aria-label", options.ariaLabel);

      const trigger = options.invalid === true ? labelled.attr("aria-invalid", "true") : labelled;

      return h.div
        .class(fit ? "relative inline-flex max-w-full min-w-0" : "relative w-full")
        .children(
          select
            .trigger(trigger)
            .children(
              select.value(h.span.class("truncate")),
              select
                .icon(h.span.class(selectChevronClasses[density]))
                .children(icon(h, ChevronDown, "size-2.5")),
            ),
          select
            .positioner(
              // The aligned list keeps 8px from the viewport's top and bottom.
              h.div
                .attr("data-slot", "select-positioner")
                .class("z-50 my-2 overflow-visible border-0 bg-transparent p-0"),
            )
            ?.children(
              select
                .popup(h.div.attr("data-slot", "select-content").class(selectPopupClass))
                .children(
                  ...options.items.map((item) =>
                    select
                      .item({
                        element: h.div
                          .key(item.value)
                          .attr("data-slot", "select-item")
                          .class(selectItemClass),
                        value: item.value,
                      })
                      .children(
                        select.itemText(h.div.class("truncate")).children(item.label),
                        select
                          .itemIndicator({
                            element: h.span.class(selectCheckClass),
                            value: item.value,
                          })
                          ?.children(icon(h, Check, "size-4")) ?? null,
                      ),
                  ),
                ),
            ) ?? null,
        );
    },
  });
};

const uiCombobox = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly value: string | null;
    readonly inputValue: string;
    readonly placeholder?: string;
    readonly emptyText?: string;
    readonly name?: string;
    readonly disabled?: boolean;
    readonly ariaLabel?: string;
    readonly items: readonly SelectOption[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onInputValue: (text: string) => Msg;
    readonly onChange: (value: string | null) => Msg;
    readonly className?: string;
  },
) =>
  Combobox(h, {
    key: options.key,
    onEmit: (event) => {
      let result: Msg | undefined;

      if (event._tag === "Picked") {
        let picked: string | null = null;

        if (Schema.is(Schema.String)(event.value)) {
          picked = event.value;
        } else if (event.value !== null) {
          picked = event.value[0] ?? null;
        }

        result = options.onChange(picked);
      } else if (event._tag === "RequestedInputValue") {
        result = options.onInputValue(event.inputValue);
      } else if (event._tag === "RequestedOpen") {
        result = options.onOpen();
      } else if (event._tag === "RequestedClose") {
        result = options.onClose();
      }

      return result;
    },
    props: {
      align: "start",
      collisionPadding: overlayCollisionPadding,
      disabled: options.disabled,
      inputValue: options.inputValue,
      items: options.items.map((item) => ({
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      name: options.name,
      open: options.open,
      sideOffset: overlayPlacementPx.popoverOffset,
      value: options.value,
    },
    view: (combo) => {
      const inputEl = h.input.attr("data-slot", "combobox-input").class(cx(inputClasses, "pr-8"));

      const labeledInput =
        options.ariaLabel === undefined ? inputEl : inputEl.attr("aria-label", options.ariaLabel);

      const finalInput =
        options.placeholder === undefined
          ? labeledInput
          : labeledInput.attr("placeholder", options.placeholder);

      const query = options.inputValue.trim().toLowerCase();

      const filtered =
        query === ""
          ? options.items
          : options.items.filter((item) => item.label.toLowerCase().includes(query));

      return h.div.class(cx("relative w-full", options.className)).children(
        combo.inputGroup(h.div.class("relative flex items-center")).children(
          combo.input(finalInput),
          combo
            .trigger(
              h.button
                .attrs({
                  "aria-label": "Toggle options",
                  type: "button",
                })
                .class(
                  "absolute right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground",
                ),
            )
            .children(icon(h, ChevronDown, "size-3.5")),
        ),
        combo
          .positioner(h.div.attr("data-slot", "combobox-positioner").class(popoverPositionerClass))
          ?.children(
            combo
              .popup(h.div.attr("data-slot", "combobox-content").class(selectPopupClass))
              .children(
                filtered.length === 0
                  ? h.div
                      .class("px-3 py-4 text-center text-ui text-ink-tertiary")
                      .children(options.emptyText ?? "No matches")
                  : h.div.class("contents").children(
                      ...filtered.map((item) =>
                        combo
                          .item({
                            element: h.div
                              .key(item.value)
                              .attr("data-slot", "combobox-item")
                              .class(selectItemClass),
                            value: item.value,
                          })
                          .children(
                            h.span.class("truncate").children(item.label),
                            combo
                              .itemIndicator({
                                element: h.span.class(selectCheckClass),
                                value: item.value,
                              })
                              ?.children(icon(h, Check, "size-4")) ?? null,
                          ),
                      ),
                    ),
              ),
          ) ?? null,
      );
    },
  });

// ---------------------------------------------------------------------------
// Tabs & Accordion
// ---------------------------------------------------------------------------

/**
 * Styled horizontal tabs built over `effect/ui/kit`'s `Tabs` (`h-8` = `32px`).
 */
/**
 * In-place tab panels on the kit's `Tabs` (`role="tablist"`, roving focus,
 * `aria-selected`). `default` draws the tabs as view tabs, separate pills;
 * `segmented` as a full-width segmented control; `line` as underlined tabs.
 * A switcher that changes the route or a filter is a row of links with
 * `aria-current` instead (`uiViewTabs`).
 */
const uiTabs = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: string;
    readonly variant?: "default" | "line" | "segmented";
    /**
     * View-tab pills only: wrap onto more lines when the row is too narrow,
     * instead of scrolling sideways.
     */
    readonly wrap?: boolean;
    readonly ariaLabel?: string;
    readonly tabs: readonly {
      readonly value: string;
      readonly label: string;
      readonly count?: number;
      readonly disabled?: boolean;
    }[];
    readonly onChange: (value: string) => Msg;
    readonly panel: (active: string) => View.Content<Msg, R>;
  },
) => {
  const variant = options.variant ?? "default";

  return Tabs(h, {
    key: options.key,
    onEmit: {
      Selected: ({ value }) => options.onChange(value),
    },
    props: {
      tabs: options.tabs.map((t) => ({
        disabled: t.disabled,
        value: t.value,
      })),
      value: options.value,
    },
    view: (tabs) =>
      h.div
        .attrs({ "data-orientation": "horizontal", "data-slot": "tabs" })
        .class("group/tabs flex flex-col gap-4")
        .children(
          tabs
            .list(
              h.div
                .attrs({
                  ...(options.ariaLabel !== undefined ? { "aria-label": options.ariaLabel } : {}),
                  "data-slot": "tabs-list",
                  "data-variant": variant,
                })
                .class(
                  variant === "line"
                    ? "group/tabs-list hairline-b inline-flex h-8 w-fit max-w-full items-center justify-start gap-1 overflow-x-auto"
                    : variant === "segmented"
                      ? cx("group/tabs-list", segmentedListClass(true))
                      : cx(
                          "group/tabs-list w-fit max-w-full p-px",
                          options.wrap === true ? "flex-wrap" : "overflow-x-auto",
                          viewTabListClass,
                        ),
                ),
            )
            .children(
              ...options.tabs.map((t) =>
                tabs
                  .tab({
                    element: h.button
                      .attr("data-slot", "tabs-trigger")
                      .class(
                        variant === "line"
                          ? "relative inline-flex h-[calc(100%-1px)] cursor-pointer items-center justify-center gap-1.5 rounded-none border-b-2 border-b-transparent px-2.5 py-0.5 text-ui font-medium whitespace-nowrap text-muted-foreground outline-none transition-[color,border-color] duration-(--speed-control-fade) ease-control hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus disabled:pointer-events-none disabled:opacity-50 data-[active]:border-b-brand data-[active]:text-foreground"
                          : variant === "segmented"
                            ? segmentedItemClass
                            : viewTabClass,
                      ),
                    value: t.value,
                  })
                  .children(
                    t.label,
                    t.count !== undefined &&
                      h.span
                        .class("text-micro font-normal text-ink-muted tabular-nums")
                        .children(String(t.count)),
                  ),
              ),
            ),
          ...options.tabs.map(
            (t) =>
              tabs
                .panel({
                  element: h.div
                    .attr("data-slot", "tabs-content")
                    .class("flex-1 text-sm outline-none"),
                  value: t.value,
                })
                ?.children(t.value === options.value ? options.panel(t.value) : null) ?? null,
          ),
        ),
  });
};

const uiAccordion = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: readonly string[];
    readonly multiple?: boolean;
    readonly items: readonly {
      readonly value: string;
      readonly title: string;
      readonly content: View.Input<Msg>;
      readonly disabled?: boolean;
    }[];
    readonly onChange: (open: readonly string[]) => Msg;
    readonly className?: string;
  },
) =>
  Accordion(h, {
    key: options.key,
    onEmit: {
      Toggled: ({ value }) => options.onChange(value),
    },
    props: {
      multiple: options.multiple,
      value: [...options.value],
    },
    view: (accordion) =>
      accordion
        .root(
          h.div
            .attr("data-slot", "accordion")
            .class(cx("hairline-divide hairline-t hairline-b", options.className)),
        )
        .children(
          ...options.items.map((entry, index) =>
            AccordionItem(h, {
              key: entry.value,
              props: {
                disabled: entry.disabled,
                index,
                value: entry.value,
              },
              view: (item) =>
                item
                  .root(h.div.attr("data-slot", "accordion-item"))
                  .children(
                    item
                      .header(h.h3.class("m-0"))
                      .children(
                        item
                          .trigger(
                            h.button
                              .attr("data-slot", "accordion-trigger")
                              .class(
                                "group/acc focus-visible:ring-brand-focus flex w-full cursor-pointer items-center justify-between gap-4 py-3.5 text-left text-ui font-medium text-foreground transition-colors duration-150 outline-none hover:text-foreground/85 focus-visible:ring-1",
                              ),
                          )
                          .children(
                            h.span.children(entry.title),
                            h.span
                              .class(
                                "text-muted-foreground shrink-0 transition-transform duration-150 group-data-[panel-open]/acc:rotate-180",
                              )
                              .children(icon(h, ChevronDown, "size-4")),
                          ),
                      ),
                    item
                      .panel(
                        h.div
                          .attr("data-slot", "accordion-content")
                          .class("pb-4 text-sm leading-relaxed text-muted-foreground"),
                      )
                      ?.children(entry.content) ?? null,
                  ),
            }),
          ),
        ),
  });

// ---------------------------------------------------------------------------
// Calendar & DatePicker (replaces react-day-picker)
// ---------------------------------------------------------------------------

const uiCalendar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: DateTime.Utc | null;
    readonly month: DateTime.Utc;
    readonly today: DateTime.Utc;
    readonly locale?: string;
    readonly onPick: (date: DateTime.Utc) => Msg;
    readonly onMonthChange: (month: DateTime.Utc) => Msg;
    readonly className?: string;
  },
) =>
  Calendar(h, {
    key: options.key,
    onEmit: {
      Picked: ({ date }) => options.onPick(date),
      RequestedMonth: ({ month }) => options.onMonthChange(month),
    },
    props: {
      locale: options.locale ?? "en-US",
      month: options.month,
      today: options.today,
      value: options.value,
    },
    view: (calendar) =>
      calendar
        .root(
          h.div
            .attr("data-slot", "calendar")
            .class(
              cx(
                "hairline bg-card w-fit max-w-full overflow-x-auto rounded-xl p-3 text-ui tabular-nums",
                options.className,
              ),
            ),
        )
        .children(
          ...calendar.months.map((month, mi) =>
            h.section
              .key(String(mi))
              .class("flex flex-col gap-2.5")
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  calendar
                    .previous(
                      h.button
                        .attrs({
                          "aria-label": "Previous month",
                          type: "button",
                        })
                        .class(buttonClasses("ghost", "icon-sm")),
                    )
                    .children(icon(h, ChevronLeft, "size-4")),
                  month
                    .heading(h.h2.class("text-sm font-medium tracking-tight text-foreground"))
                    .children(month.title),
                  calendar
                    .next(
                      h.button
                        .attrs({
                          "aria-label": "Next month",
                          type: "button",
                        })
                        .class(buttonClasses("ghost", "icon-sm")),
                    )
                    .children(icon(h, ChevronRight, "size-4")),
                ),
                month.grid(h.table.class("border-collapse")).children(
                  h.thead.children(
                    h.tr.children(
                      ...calendar.weekdays.map((day, wi) =>
                        calendar
                          .weekday({
                            element: h.th
                              .key(String(wi))
                              .class(
                                "size-8 text-center text-[11px] font-medium text-muted-foreground",
                              ),
                            index: wi,
                          })
                          .children(day.short),
                      ),
                    ),
                  ),
                  h.tbody.children(
                    ...month.weeks.map((week, wIndex) =>
                      h.tr.key(String(wIndex)).children(
                        ...week.map((date, dIndex) =>
                          month
                            .cell({
                              date,
                              element: h.td.key(String(dIndex)).class("p-0.5 text-center"),
                            })
                            .children(
                              month
                                .day({
                                  date,
                                  element: h.button
                                    .attrs({ "data-slot": "calendar-day", type: "button" })
                                    .class(
                                      "data-[selected]:bg-brand data-[selected]:text-white data-[today]:ring-brand/50 data-[outside-month]:text-ink-tertiary hover:bg-accent inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-xs font-medium transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-brand-focus data-[today]:ring-1 disabled:pointer-events-none disabled:opacity-40",
                                    ),
                                })
                                .children(String(DateTime.getPartUtc(date, "day"))),
                            ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          ),
        ),
  });

const uiDatePicker = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: DateTime.Utc | null;
    readonly open: boolean;
    readonly month: DateTime.Utc;
    readonly today: DateTime.Utc;
    readonly locale?: string;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel: string;
    readonly disabled?: boolean;
    readonly onPick: (date: DateTime.Utc | null) => Msg;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onMonthChange: (month: DateTime.Utc) => Msg;
    readonly className?: string;
  },
) =>
  DatePicker(h, {
    key: options.key,
    onEmit: {
      Picked: ({ date }) => options.onPick(date),
      RequestedClose: () => options.onClose(),
      RequestedMonth: ({ month }) => options.onMonthChange(month),
      RequestedOpen: () => options.onOpen(),
    },
    props: {
      align: "start",
      collisionPadding: overlayCollisionPadding,
      disabled: options.disabled,
      locale: options.locale ?? "en-US",
      month: options.month,
      name: options.name ?? options.key,
      open: options.open,
      sideOffset: overlayPlacementPx.popoverOffset,
      today: options.today,
      value: options.value,
    },
    view: (picker) =>
      h.div
        .attr("data-slot", "date-picker")
        .class(cx("relative inline-flex items-center gap-1.5", options.className))
        .children(
          picker.input(
            h.input
              .attrs({
                "aria-label": options.ariaLabel,
                id: options.id ?? options.key,
              })
              .class(cx(inputClasses, "w-36 tabular-nums")),
          ),
          picker
            .trigger(
              h.button
                .attrs({
                  "aria-label": options.ariaLabel,
                  type: "button",
                })
                .class(buttonClasses("outline", "icon")),
            )
            .children(icon(h, CalendarIcon, "size-4")),
          picker.positioner(h.div.class(popoverPositionerClass))?.children(
            picker
              .popup(
                h.div.attr("aria-label", options.ariaLabel).class(cx(overlaySurfaceClass, "p-3")),
              )
              .children(
                ...picker.months.map((month, mi) =>
                  h.section
                    .key(String(mi))
                    .class("flex flex-col gap-2.5 tabular-nums")
                    .children(
                      h.div.class("flex items-center justify-between gap-2").children(
                        picker
                          .previous(
                            h.button
                              .attrs({
                                "aria-label": "Previous month",
                                type: "button",
                              })
                              .class(buttonClasses("ghost", "icon-sm")),
                          )
                          .children(icon(h, ChevronLeft, "size-4")),
                        month
                          .heading(h.h2.class("text-sm font-medium text-foreground"))
                          .children(month.title),
                        picker
                          .next(
                            h.button
                              .attrs({
                                "aria-label": "Next month",
                                type: "button",
                              })
                              .class(buttonClasses("ghost", "icon-sm")),
                          )
                          .children(icon(h, ChevronRight, "size-4")),
                      ),
                      month.grid(h.table.class("border-collapse")).children(
                        h.thead.children(
                          h.tr.children(
                            ...picker.weekdays.map((day, wi) =>
                              picker
                                .weekday({
                                  element: h.th
                                    .key(String(wi))
                                    .class(
                                      "size-8 text-center text-[11px] font-medium text-muted-foreground",
                                    ),
                                  index: wi,
                                })
                                .children(day.short),
                            ),
                          ),
                        ),
                        h.tbody.children(
                          ...month.weeks.map((week, wIndex) =>
                            h.tr.key(String(wIndex)).children(
                              ...week.map((date, dIndex) =>
                                month
                                  .cell({
                                    date,
                                    element: h.td.key(String(dIndex)).class("p-0.5 text-center"),
                                  })
                                  .children(
                                    month
                                      .day({
                                        date,
                                        element: h.button
                                          .attrs({ "data-slot": "calendar-day", type: "button" })
                                          .class(
                                            "data-[selected]:bg-brand data-[selected]:text-white data-[today]:ring-brand/50 data-[outside-month]:text-ink-tertiary hover:bg-accent inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-xs font-medium transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-brand-focus data-[today]:ring-1",
                                          ),
                                      })
                                      .children(String(DateTime.getPartUtc(date, "day"))),
                                  ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ),
              ),
          ) ?? null,
        ),
  });

export {
  selectTriggerClasses,
  uiAccordion,
  uiAlertDialog,
  uiCalendar,
  uiCombobox,
  uiCommand,
  uiContextMenu,
  uiDatePicker,
  uiDialog,
  uiDrawer,
  uiDropdownMenu,
  uiIconMenu,
  uiIconPopover,
  uiPopover,
  uiSelect,
  uiSheet,
  uiTabs,
  uiTooltip,
  withTooltips,
};

export type {
  CommandItem,
  CommandSubpage,
  ContextMenuTrigger,
  DrawerSide,
  MenuEntry,
  MenuItemEntry,
  SelectOption,
  SubmenuEntry,
};
