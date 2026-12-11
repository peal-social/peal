import { DateTime, Schema } from "effect";
import type { View } from "effect/ui";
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
import { Calendar as CalendarIcon, Check, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide";
import { cx } from "./cx";
import { icon } from "./icon";
import { uiCommand } from "./overlays/command";
import type { CommandItem, CommandSubpage } from "./overlays/command";
import { buttonClasses, inputClasses, uiKbd } from "./primitives";

// ---------------------------------------------------------------------------
// Dialog & AlertDialog
// ---------------------------------------------------------------------------

const modalBackdropClass =
  "fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px] transition-opacity duration-100 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0";

/**
 * Styled modal dialog built over `effect/ui/kit`'s `Dialog`
 * using Peal's hairline + floating overlay elevation (`DESIGN.md`, `12px` radius).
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
  },
) => {
  const isComposer = options.size === "composer";

  return Dialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onClose() : undefined),
    props: { open: options.open },
    view: (d) =>
      d.portal(h.div)?.children(
        d.backdrop(h.div.attr("data-slot", "dialog-backdrop").class(modalBackdropClass)),
        d
          .viewport(
            h.div
              .attr("data-slot", "dialog-viewport")
              .class(
                isComposer
                  ? "fixed inset-0 z-50 flex items-start justify-center px-3 pt-6 pb-4 sm:px-4 sm:pt-29.25"
                  : "fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4",
              ),
          )
          .children(
            d
              .popup(
                h.div
                  .attr("data-slot", "dialog-popup")
                  .class(
                    cx(
                      "overlay-motion hairline-strong rounded-dialog bg-popover/98 text-popover-foreground shadow-dialog relative max-h-full w-full overflow-y-auto p-4 text-ui leading-copy backdrop-blur-xl outline-none sm:p-5",
                      isComposer ? "max-w-187.5" : "max-w-md",
                      options.className,
                    ),
                  ),
              )
              .children(
                h.div.class("flex items-start justify-between gap-3").children(
                  h.div
                    .class("flex flex-col gap-1")
                    .children(
                      d
                        .title(
                          h.h2
                            .attr("data-slot", "dialog-title")
                            .class(
                              isComposer
                                ? "text-modal-title text-foreground"
                                : "text-[15px] font-semibold tracking-tight text-foreground",
                            ),
                        )
                        .children(options.title),
                      options.description !== undefined &&
                        d
                          .description(
                            h.p
                              .attr("data-slot", "dialog-description")
                              .class("text-xs text-muted-foreground"),
                          )
                          .children(options.description),
                    ),
                  d
                    .close(
                      h.button
                        .attrs({
                          "aria-label": options.closeLabel ?? "Close",
                          "data-slot": "dialog-close",
                        })
                        .class(
                          "inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus outline-none",
                        ),
                    )
                    .children(icon(h, X, "size-4")),
                ),
                h.div.class("mt-4").children(options.content),
                options.footer !== undefined &&
                  h.div
                    .class("mt-5 flex flex-wrap items-center justify-end gap-2")
                    .children(options.footer),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};

/**
 * Destructive or high-stakes confirmation dialog over `effect/ui/kit`'s `AlertDialog`.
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
  },
) =>
  AlertDialog(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onCancel() : undefined),
    props: { open: options.open },
    view: (d) =>
      d.portal(h.div)?.children(
        d.backdrop(h.div.attr("data-slot", "alert-dialog-backdrop").class(modalBackdropClass)),
        d
          .viewport(
            h.div
              .attr("data-slot", "alert-dialog-viewport")
              .class("fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"),
          )
          .children(
            d
              .popup(
                h.div
                  .attr("data-slot", "alert-dialog-popup")
                  .class(
                    "overlay-motion hairline-strong rounded-dialog bg-popover/98 text-popover-foreground shadow-dialog relative max-h-full w-full max-w-md overflow-y-auto p-4 text-ui backdrop-blur-xl outline-none sm:p-5",
                  ),
              )
              .children(
                d
                  .title(
                    h.h2
                      .attr("data-slot", "alert-dialog-title")
                      .class("text-[15px] font-semibold tracking-tight text-foreground"),
                  )
                  .children(options.title),
                d
                  .description(
                    h.p
                      .attr("data-slot", "alert-dialog-description")
                      .class("mt-1.5 text-sm text-muted-foreground"),
                  )
                  .children(options.description),
                options.body !== undefined && h.div.class("mt-3").children(options.body),
                h.div.class("mt-5 flex flex-wrap items-center justify-end gap-2").children(
                  d
                    .close(
                      h.button.attr("type", "button").class(buttonClasses("outline", "default")),
                    )
                    .children(options.cancelLabel ?? "Cancel"),
                  h.button
                    .attr("type", "button")
                    .class(
                      buttonClasses(
                        options.destructive === true ? "destructive" : "default",
                        "default",
                      ),
                    )
                    .on("click", () => options.onConfirm())
                    .children(options.confirmLabel),
                ),
              ),
          ),
      ) ?? h.div.class("hidden"),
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

const drawerPopupClasses: Readonly<Record<DrawerSide, string>> = {
  bottom:
    "overlay-motion hairline-t bg-popover/98 text-popover-foreground shadow-dialog relative flex max-h-[85dvh] w-full flex-col rounded-t-xl p-4 backdrop-blur-xl outline-none sm:p-5",
  left: "overlay-motion hairline-r bg-popover/98 text-popover-foreground shadow-dialog relative flex h-full w-5/6 max-w-sm flex-col p-4 backdrop-blur-xl outline-none sm:p-5",
  right:
    "overlay-motion hairline-l bg-popover/98 text-popover-foreground shadow-dialog relative flex h-full w-11/12 max-w-md flex-col p-4 backdrop-blur-xl outline-none sm:p-5",
};

const drawerSwipeDirection: Readonly<Record<DrawerSide, "down" | "left" | "right">> = {
  bottom: "down",
  left: "left",
  right: "right",
};

const uiDrawer = <Msg>(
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
    readonly content: View.Input<Msg>;
    readonly footer?: View.Input<Msg>;
  },
) => {
  const side = options.side ?? "right";

  return Drawer(h, {
    key: options.key,
    onEmit: (event) => (event._tag === "RequestedClose" ? options.onClose() : undefined),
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
                            .class("text-[15px] font-semibold tracking-tight text-foreground"),
                        )
                        .children(options.title),
                      options.description !== undefined &&
                        drawer
                          .description(
                            h.p
                              .attr("data-slot", "drawer-description")
                              .class("text-xs text-muted-foreground"),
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
                        .class(
                          "inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus outline-none",
                        ),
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
                    .class("hairline-t mt-4 flex items-center justify-end gap-2 pt-4")
                    .children(options.footer),
              ),
          ),
      ) ?? h.div.class("hidden"),
  });
};

const uiSheet = uiDrawer;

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
      open: options.open,
      side: options.side ?? "bottom",
      sideOffset: options.sideOffset ?? 6,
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
                            "overlay-motion hairline-strong bg-popover/96 text-popover-foreground shadow-overlay w-72 rounded-xl p-3 text-ui leading-copy backdrop-blur-xl outline-none",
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

// ---------------------------------------------------------------------------
// DropdownMenu & ContextMenu
// ---------------------------------------------------------------------------

interface MenuEntry {
  readonly value: string;
  readonly label: string;
  readonly shortcut?: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly checked?: boolean;
  readonly separatorBefore?: boolean;
}

const popoverPositionerClass = "z-50 m-0 overflow-visible border-0 bg-transparent p-0";

const menuPopupClass =
  "overlay-motion hairline-strong bg-popover/96 text-popover-foreground shadow-overlay min-w-44 rounded-xl p-1.5 text-ui backdrop-blur-xl outline-none";

const menuItemClass = (destructive?: boolean): string =>
  cx(
    "data-[highlighted]:bg-foreground/8 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 relative flex min-h-8 cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-ui transition-colors duration-100 outline-none select-none",
    destructive === true
      ? "text-destructive-text data-[highlighted]:bg-destructive-tint"
      : "text-ink-muted data-[highlighted]:text-foreground",
  );

const uiDropdownMenu = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly items: readonly MenuEntry[];
    readonly trigger: View.Input<Msg>;
    readonly triggerClassName?: string;
    readonly triggerAriaLabel?: string;
    readonly wrapperClassName?: string;
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly align?: "center" | "end" | "start";
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg;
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
      align: options.align ?? "end",
      items: options.items.map((item) => ({
        checked: item.checked,
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      open: options.open,
      side: options.side ?? "bottom",
      sideOffset: 6,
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
                ...options.items.flatMap((item) => [
                  item.separatorBefore === true
                    ? menu.separator(h.div.key(`sep-${item.value}`).class("hairline-t my-1"))
                    : null,
                  item.checked === undefined
                    ? menu
                        .item({
                          element: h.div
                            .key(item.value)
                            .attr("data-slot", "dropdown-menu-item")
                            .class(menuItemClass(item.destructive)),
                          value: item.value,
                        })
                        .children(
                          h.span.class("truncate").children(item.label),
                          item.shortcut !== undefined && uiKbd(h, item.shortcut, "ml-auto"),
                        )
                    : menu
                        .checkboxItem({
                          element: h.div
                            .key(item.value)
                            .attr("data-slot", "dropdown-menu-checkbox-item")
                            .class(menuItemClass(item.destructive)),
                          value: item.value,
                        })
                        .children(
                          h.span.class("inline-flex items-center gap-2").children(
                            h.span
                              .class("inline-flex size-3.5 items-center justify-center")
                              .children(
                                menu
                                  .checkboxItemIndicator({
                                    element: h.span.class("text-brand-text"),
                                    value: item.value,
                                  })
                                  ?.children(icon(h, Check, "size-3.5")) ?? null,
                              ),
                            item.label,
                          ),
                          item.shortcut !== undefined && uiKbd(h, item.shortcut, "ml-auto"),
                        ),
                ]),
              ),
          ) ?? null,
      );
    },
  });

const uiContextMenu = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly items: readonly MenuEntry[];
    readonly target: View.Input<Msg>;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onSelect: (value: string) => Msg;
    readonly className?: string;
  },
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
      items: options.items.map((item) => ({
        checked: item.checked,
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      open: options.open,
    },
    view: (menu) =>
      h.div.class(cx("contents", options.className)).children(
        menu.trigger(h.div.attr("data-slot", "context-menu-trigger")).children(options.target),
        menu.positioner(h.div.class(popoverPositionerClass))?.children(
          menu
            .popup(h.div.attr("data-slot", "context-menu-content").class(menuPopupClass))
            .children(
              ...options.items.flatMap((item) => [
                item.separatorBefore === true
                  ? menu.separator(h.div.key(`sep-${item.value}`).class("hairline-t my-1"))
                  : null,
                item.checked === undefined
                  ? menu
                      .item({
                        element: h.div
                          .key(item.value)
                          .attr("data-slot", "context-menu-item")
                          .class(menuItemClass(item.destructive)),
                        value: item.value,
                      })
                      .children(
                        h.span.class("truncate").children(item.label),
                        item.shortcut !== undefined && uiKbd(h, item.shortcut, "ml-auto"),
                      )
                  : menu
                      .checkboxItem({
                        element: h.div
                          .key(item.value)
                          .attr("data-slot", "context-menu-checkbox-item")
                          .class(menuItemClass(item.destructive)),
                        value: item.value,
                      })
                      .children(
                        h.span.class("inline-flex items-center gap-2").children(
                          h.span.class("inline-flex size-3.5 items-center justify-center").children(
                            menu
                              .checkboxItemIndicator({
                                element: h.span.class("text-brand-text"),
                                value: item.value,
                              })
                              ?.children(icon(h, Check, "size-3.5")) ?? null,
                          ),
                          item.label,
                        ),
                        item.shortcut !== undefined && uiKbd(h, item.shortcut, "ml-auto"),
                      ),
              ]),
            ),
        ) ?? null,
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

const uiTooltip = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly label: string;
    readonly shortcut?: string;
    readonly side?: "bottom" | "left" | "right" | "top";
    readonly trigger: View.Input<Msg>;
    readonly triggerAriaLabel?: string;
    readonly triggerClassName?: string;
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
  },
) => {
  const triggerAriaLabel =
    options.triggerAriaLabel ?? (typeof options.trigger === "string" ? undefined : options.label);

  return Tooltip(h, {
    key: options.key,
    onEmit: {
      RequestedClose: () => options.onClose(),
      RequestedOpen: () => options.onOpen(),
    },
    props: {
      open: options.open,
      side: options.side ?? "top",
      sideOffset: 6,
    },
    view: (tooltip) => {
      let triggerButton = h.button
        .attr("type", "button")
        .class(options.triggerClassName ?? "inline-flex items-center justify-center");

      if (triggerAriaLabel !== undefined) {
        triggerButton = triggerButton.attr("aria-label", triggerAriaLabel);
      }

      return h.span
        .class("inline-flex")
        .children(
          tooltip.trigger(triggerButton).children(options.trigger),
          tooltip
            .positioner(h.div.class(popoverPositionerClass))
            ?.children(
              tooltip
                .popup(
                  h.div
                    .attrs({ "data-slot": "tooltip-content", role: "tooltip" })
                    .class(
                      "overlay-motion hairline bg-popover text-popover-foreground shadow-overlay inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-ui-xs font-medium whitespace-nowrap",
                    ),
                )
                .children(
                  options.label,
                  options.shortcut !== undefined && uiKbd(h, options.shortcut),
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

const uiSelect = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly value: string;
    readonly placeholder?: string;
    readonly name?: string;
    readonly disabled?: boolean;
    readonly size?: "default" | "sm" | "xs";
    readonly ariaLabel?: string;
    readonly items: readonly SelectOption[];
    readonly onOpen: () => Msg;
    readonly onClose: () => Msg;
    readonly onChange: (value: string) => Msg;
    readonly className?: string;
  },
) => {
  const size = options.size ?? "default";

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
      disabled: options.disabled,
      items: options.items.map((item) => ({
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      name: options.name,
      open: options.open,
      value: options.value,
    },
    view: (select) => {
      const triggerBase = h.button
        .attrs({ "data-size": size, "data-slot": "select-trigger" })
        .class(
          cx(
            "hairline-strong bg-surface-2/55 text-foreground focus-visible:border-brand-focus focus-visible:ring-brand-focus inline-flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-ui transition-[background-color,border-color,box-shadow] duration-150 outline-none focus-visible:ring-1 data-[size=default]:h-8 data-[size=sm]:h-7.5 data-[size=sm]:text-ui data-[size=xs]:h-6 data-[size=xs]:px-2 data-[size=xs]:text-ui-xs data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
            options.className,
          ),
        );

      const trigger =
        options.ariaLabel === undefined
          ? triggerBase
          : triggerBase.attr("aria-label", options.ariaLabel);

      return h.div.class("relative w-full").children(
        select
          .trigger(trigger)
          .children(
            select.value(h.span.class("truncate")).children(options.placeholder ?? ""),
            select
              .icon(h.span.class("text-muted-foreground"))
              .children(icon(h, ChevronDown, "size-3.5")),
          ),
        select.positioner(h.div.class(popoverPositionerClass))?.children(
          select
            .popup(
              h.div
                .attr("data-slot", "select-content")
                .class(
                  "overlay-motion hairline-strong bg-popover/96 text-popover-foreground shadow-overlay max-h-64 min-w-[var(--anchor-width,12rem)] overflow-y-auto rounded-xl p-1.5 text-ui backdrop-blur-xl outline-none",
                ),
            )
            .children(
              ...options.items.map((item) =>
                select
                  .item({
                    element: h.div
                      .key(item.value)
                      .attr("data-slot", "select-item")
                      .class(
                        "data-[highlighted]:bg-foreground/8 data-[highlighted]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 relative flex min-h-8 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-ui text-ink-muted outline-none select-none",
                      ),
                    value: item.value,
                  })
                  .children(
                    select.itemText(h.div.class("truncate")).children(item.label),
                    select
                      .itemIndicator({
                        element: h.span.class("text-brand-text"),
                        value: item.value,
                      })
                      ?.children(icon(h, Check, "size-3.5")) ?? null,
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
      disabled: options.disabled,
      inputValue: options.inputValue,
      items: options.items.map((item) => ({
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      name: options.name,
      open: options.open,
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
        combo.positioner(h.div.class(popoverPositionerClass))?.children(
          combo
            .popup(
              h.div
                .attr("data-slot", "combobox-content")
                .class(
                  "overlay-motion hairline-strong bg-popover/96 text-popover-foreground shadow-overlay max-h-64 min-w-[var(--anchor-width,14rem)] overflow-y-auto rounded-xl p-1.5 text-ui backdrop-blur-xl outline-none",
                ),
            )
            .children(
              filtered.length === 0
                ? h.div
                    .class("px-2.5 py-4 text-center text-xs text-muted-foreground")
                    .children(options.emptyText ?? "No matches")
                : h.div.class("contents").children(
                    ...filtered.map((item) =>
                      combo
                        .item({
                          element: h.div
                            .key(item.value)
                            .attr("data-slot", "combobox-item")
                            .class(
                              "data-[highlighted]:bg-foreground/8 data-[highlighted]:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 flex min-h-8 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-ui text-ink-muted outline-none select-none",
                            ),
                          value: item.value,
                        })
                        .children(
                          h.span.class("truncate").children(item.label),
                          combo
                            .itemIndicator({
                              element: h.span.class("text-brand-text"),
                              value: item.value,
                            })
                            ?.children(icon(h, Check, "size-3.5")) ?? null,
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
const uiTabs = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: string;
    readonly variant?: "default" | "line";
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
                .attrs({ "data-slot": "tabs-list", "data-variant": variant })
                .class(
                  cx(
                    "group/tabs-list text-muted-foreground inline-flex h-8 w-fit max-w-full items-center justify-start overflow-x-auto sm:justify-center",
                    variant === "line"
                      ? "hairline-b gap-1 rounded-none bg-transparent p-0"
                      : "rounded-lg bg-surface-2/60 p-[3px]",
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
                        cx(
                          "text-muted-foreground hover:text-foreground focus-visible:border-brand-focus focus-visible:ring-brand-focus relative inline-flex h-[calc(100%-1px)] flex-1 cursor-pointer items-center justify-center gap-1.5 px-2.5 py-0.5 text-ui font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-1 disabled:pointer-events-none disabled:opacity-50",
                          variant === "line"
                            ? "rounded-none border-b-2 border-b-transparent data-[active]:border-b-brand data-[active]:text-foreground"
                            : "rounded-md data-[active]:bg-surface-3 data-[active]:text-foreground data-[active]:shadow-control",
                        ),
                      ),
                    value: t.value,
                  })
                  .children(
                    t.label,
                    t.count !== undefined &&
                      h.span
                        .class("text-[11px] text-muted-foreground tabular-nums")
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
      disabled: options.disabled,
      locale: options.locale ?? "en-US",
      month: options.month,
      name: options.name ?? options.key,
      open: options.open,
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
                h.div
                  .attr("aria-label", options.ariaLabel)
                  .class(
                    "overlay-motion hairline-strong bg-popover/96 text-popover-foreground shadow-overlay rounded-xl p-3 backdrop-blur-xl outline-none",
                  ),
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
  uiPopover,
  uiSelect,
  uiSheet,
  uiTabs,
  uiTooltip,
  withTooltips,
};

export type { CommandItem, CommandSubpage, DrawerSide, MenuEntry, SelectOption };
