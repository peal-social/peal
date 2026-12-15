import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export interface PealTabItem<T extends string> {
  readonly badge?: string;
  readonly id: T;
  readonly label: string;
}

export interface PealTabsOptions<T extends string, M> {
  readonly active: T;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly items: readonly PealTabItem<T>[];
  readonly onSelect: (id: T) => M;
}

/** Effectcn segmented pill tab control: calm muted track with elevated active pill. */
export const PealTabs = <T extends string, M>(h: Html.H<M>, options: PealTabsOptions<T, M>) =>
  h.div
    .attrs({ "aria-label": options.ariaLabel, role: "tablist" })
    .class(
      cx(
        "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-zinc-100/90 p-0.5",
        options.className,
      ),
    )
    .children(
      options.items.map((item) => {
        const selected = item.id === options.active;

        return h.button
          .key(item.id)
          .attrs({
            "aria-selected": selected ? "true" : "false",
            role: "tab",
            type: "button",
          })
          .class(
            cx(
              "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-[13px] font-medium transition-all cursor-pointer select-none",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15",
              selected ? "bg-white text-zinc-950 shadow-2xs" : "text-zinc-600 hover:text-zinc-950",
            ),
          )
          .on("click", options.onSelect(item.id))
          .children(
            item.label,
            item.badge !== undefined &&
              h.span
                .class(
                  cx(
                    "text-[11px] font-medium tabular-nums",
                    selected ? "text-zinc-500" : "text-zinc-400",
                  ),
                )
                .children(item.badge),
          );
      }),
    );
