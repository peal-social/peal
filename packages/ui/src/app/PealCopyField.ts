import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealCopyButton } from "./PealCopyButton.ts";
import { pealFieldLabel } from "./PealFieldLabel.ts";

export interface PealCopyFieldOptions<M> {
  readonly className?: string;
  readonly copied: boolean;
  readonly hideLabel?: boolean;
  readonly id: string;
  readonly label: string;
  readonly onCopy: M;
  readonly value: string;
}

/** Read-only value in a field with a copy button at its end. */
export const pealCopyField = <M>(h: Html.H<M>, options: PealCopyFieldOptions<M>) =>
  h.div
    .key(options.id)
    .class(cx("w-full min-w-0 space-y-2", options.className))
    .children(
      pealFieldLabel(h, options),
      h.div
        .class(
          "flex h-10 items-center gap-1 rounded-xl border border-gray-200 bg-white pr-1.5 pl-3 shadow-xs focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 pointer-coarse:h-11 dark:border-obsidian-700 dark:bg-obsidian-800",
        )
        .children(
          h.input
            .attrs({ id: options.id, name: options.id, readonly: "", type: "text" })
            .class(
              "min-w-0 flex-1 truncate bg-transparent font-mono text-[13px] text-gray-700 focus:outline-none dark:text-obsidian-200",
            )
            .value(options.value),
          pealCopyButton(h, {
            ariaLabel: `Copy ${options.label}`,
            copied: options.copied,
            onCopy: options.onCopy,
          }),
        ),
    );
