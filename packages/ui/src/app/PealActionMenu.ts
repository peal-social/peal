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
                  "inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  options.open
                    ? "border-border bg-muted text-foreground"
                    : "border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground",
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
                  "min-w-44 max-w-64 overflow-hidden rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl outline-none dark:border-obsidian-700 dark:bg-obsidian-800",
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
                          "flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] select-none transition-colors outline-none",
                          item.disabled === true
                            ? "cursor-not-allowed opacity-45"
                            : "cursor-pointer",
                          item.danger === true
                            ? "text-red-700 hover:bg-red-50 data-[highlighted]:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40 dark:data-[highlighted]:bg-red-950/40"
                            : "text-foreground hover:bg-gray-100 data-[highlighted]:bg-gray-100 dark:hover:bg-obsidian-700 dark:data-[highlighted]:bg-obsidian-700",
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
