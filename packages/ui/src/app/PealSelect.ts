import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealFieldLabel } from "./PealFieldLabel.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

export interface PealSelectOption {
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

export interface PealSelectOptions<M> {
  readonly className?: string;
  /** Id of the text that explains the choice, for screen readers. */
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly hideLabel?: boolean;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => M | undefined;
  readonly options: readonly PealSelectOption[];
  readonly size?: "sm" | "md";
  readonly title?: string;
  readonly value: string;
}

/** Native select with the same height, corners, and focus ring as `PealInput`. */
export const PealSelect = <M>(h: Html.H<M>, options: PealSelectOptions<M>) => {
  const isSmall = options.size === "sm";
  const isDisabled = options.disabled === true;

  return h.div
    .key(options.id)
    .class(cx("space-y-1.5", options.className))
    .children(
      PealFieldLabel(h, options),
      h.div.class("relative").children(
        h.select
          .attrs({
            "aria-describedby": options.describedBy,
            "data-slot": "select",
            disabled: isDisabled ? "" : undefined,
            id: options.id,
            name: options.id,
            title: options.title,
          })
          .class(
            cx(
              "block w-full appearance-none border border-gray-200 bg-white text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150",
              "focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15",
              "dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:focus:border-obsidian-500 dark:focus:ring-obsidian-500/20",
              isSmall
                ? "h-8 rounded-lg pr-8 pl-3 text-xs font-medium"
                : "h-10 rounded-xl pr-9 pl-3.5 text-sm",
              isDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
            ),
          )
          .value(options.value)
          .on("change", ({ value }) => options.onChange(value))
          .children(
            options.options.map((option) =>
              h.option
                .key(option.value)
                .attrs({ disabled: option.disabled === true ? "" : undefined, value: option.value })
                .class("bg-white text-gray-950 dark:bg-obsidian-800 dark:text-white")
                .children(option.label),
            ),
          ),
        PealIcon(
          h,
          pealIcons.chevronDown,
          cx(
            "pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-500 dark:text-obsidian-400",
            isSmall ? "right-2.5" : "right-3",
          ),
        ),
      ),
    );
};
