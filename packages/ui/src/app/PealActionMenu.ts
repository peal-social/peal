import type { Html } from "effect/ui/html";
import { Menu } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

export interface PealActionMenuItem<M> {
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly id: string;
  readonly label: string;
  readonly onSelect: M;
}

export interface PealActionMenuOptions<M> {
  readonly ariaLabel: string;
  readonly items: readonly PealActionMenuItem<M>[];
  readonly key?: string;
  readonly onClose: M;
  readonly onToggle: M;
  readonly open: boolean;
}

/**
 * Compact row-level `⋯` kebab action menu built on `effect/ui/kit`'s `Menu`.
 * Renders in the browser top layer (`popover="manual"`) so card `overflow-hidden`
 * never clips lower items, with full WAI-ARIA keyboard navigation and focus return.
 */
export const pealActionMenu = <M>(h: Html.H<M>, options: PealActionMenuOptions<M>) => {
  const itemsById = new Map(options.items.map((item) => [item.id, item]));

  return Menu(h, {
    key: options.key ?? `action-menu-${options.ariaLabel}`,
    onEmit: {
      Highlighted: () => undefined,
      Picked: ({ value }) => itemsById.get(value)?.onSelect,
      RequestedClose: ({ reason }) => (reason === "item-press" ? undefined : options.onClose),
      RequestedOpen: () => options.onToggle,
      RequestedQuery: () => undefined,
      Settled: () => undefined,
    },
    props: {
      align: "end",
      items: options.items.map((item) => ({
        disabled: item.disabled === true,
        label: item.label,
        value: item.id,
      })),
      modal: false,
      open: options.open,
      side: "bottom",
      sideOffset: 4,
    },
    view: (menu) =>
      h.div.class("relative inline-flex").children(
        menu
          .trigger({
            element: h.button
              .attrs({
                "aria-label": options.ariaLabel,
                "data-slot": "icon-button",
                type: "button",
              })
              .class(
                cx(
                  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition-fg focus-visible:outline-none focus-visible:shadow-buttons-neutral-focus",
                  options.open
                    ? "border-border bg-ui-bg-base-hover text-ui-fg-base"
                    : "border-transparent text-ui-fg-subtle hover:bg-ui-bg-base-hover hover:text-ui-fg-base",
                ),
              ),
          })
          .children(pealIcon(h, pealIcons.ellipsis, "h-4 w-4")),
        menu.positioner(h.div.attrs({ "data-slot": "menu-positioner" }).class("z-50")).children(
          menu
            .popup(
              h.div
                .attrs({
                  "aria-label": options.ariaLabel,
                  "data-slot": "menu-popup",
                })
                .class(
                  "motion-menu min-w-44 max-w-64 overflow-hidden rounded-lg bg-ui-bg-component p-1 text-ui-fg-base shadow-elevation-flyout outline-hidden",
                ),
            )
            .children(
              options.items.map((item) =>
                menu
                  .item({
                    element: h.div
                      .attr("data-slot", "menu-item")
                      .class(
                        cx(
                          "flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left txt-compact-small select-none transition-colors outline-hidden",
                          item.disabled === true
                            ? "cursor-not-allowed opacity-45"
                            : "cursor-pointer",
                          item.danger === true
                            ? "text-ui-fg-error hover:bg-ui-tag-red-bg data-[highlighted]:bg-ui-tag-red-bg"
                            : "text-ui-fg-base hover:bg-ui-bg-component-hover data-[highlighted]:bg-ui-bg-component-hover",
                        ),
                      ),
                    value: item.id,
                  })
                  .children(item.label),
              ),
            ),
        ),
      ),
  });
};
