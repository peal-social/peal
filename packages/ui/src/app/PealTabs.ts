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

/** Accessible horizontal tab bar with optional badge counts and Peal Blue active underline. */
export const PealTabs = <T extends string, M>(h: Html.H<M>, options: PealTabsOptions<T, M>) =>
  h.div
    .attrs({ "aria-label": options.ariaLabel, role: "tablist" })
    .class(
      cx(
        "flex items-center gap-1 overflow-x-auto border-b border-neutral-200 pb-px",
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
              "inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#415eee] focus-visible:ring-offset-1",
              selected
                ? "border-[#415eee] text-[#2840bd]"
                : "border-transparent text-neutral-600 hover:border-neutral-300 hover:text-neutral-950",
            ),
          )
          .on("click", options.onSelect(item.id))
          .children(
            item.label,
            item.badge !== undefined &&
              h.span
                .class(
                  cx(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-medium",
                    selected ? "bg-[#eef1fe] text-[#2840bd]" : "bg-neutral-100 text-neutral-600",
                  ),
                )
                .children(item.badge),
          );
      }),
    );
