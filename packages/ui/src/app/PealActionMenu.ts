import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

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
  readonly onClose: M;
  readonly onToggle: M;
  readonly open: boolean;
}

/** Compact row-level `⋯` kebab action menu popover. */
export const PealActionMenu = <M>(h: Html.H<M>, options: PealActionMenuOptions<M>) => {
  const root = options.open
    ? h.div
        .class("relative inline-flex")
        .on("keydown", ({ key }) => (key === "Escape" ? options.onClose : undefined), {
          preventDefault: true,
        })
    : h.div.class("relative inline-flex");

  return root.children(
    options.open &&
      h.div
        .attrs({ "aria-hidden": "true" })
        .class("fixed inset-0 z-30 bg-transparent")
        .on("click", options.onClose),
    h.button
      .attrs({
        "aria-expanded": options.open ? "true" : "false",
        "aria-haspopup": "menu",
        "aria-label": options.ariaLabel,
        "data-slot": "icon-button",
        type: "button",
      })
      .class(
        cx(
          "inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee]/30 cursor-pointer",
          options.open
            ? "border-border bg-muted text-foreground"
            : "border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground",
        ),
      )
      .on("click", options.onToggle)
      .children(PealIcon(h, pealIcons.ellipsis, "h-4 w-4")),
    options.open &&
      h.div
        .attrs({ "aria-label": options.ariaLabel, role: "menu" })
        .class(
          "absolute top-full right-0 z-40 mt-1 w-44 overflow-hidden rounded-2xl border border-gray-200 bg-white p-1 shadow-xl shadow-black/10 dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-black/60",
        )
        .children(
          options.items.map((item) =>
            h.button
              .key(item.id)
              .attrs({
                "aria-disabled": item.disabled === true ? "true" : undefined,
                disabled: item.disabled === true ? "" : undefined,
                role: "menuitem",
                type: "button",
              })
              .class(
                cx(
                  "flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25",
                  item.disabled === true ? "cursor-not-allowed opacity-45" : "cursor-pointer",
                  item.danger === true
                    ? "text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    : "text-foreground hover:bg-muted",
                ),
              )
              .on("click", item.onSelect)
              .children(item.label),
          ),
        ),
  );
};
