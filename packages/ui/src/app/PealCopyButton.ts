import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

export interface PealCopyButtonOptions<M> {
  readonly ariaLabel: string;
  readonly className?: string;
  readonly copied?: boolean;
  readonly label?: string;
  readonly onCopy: M;
}

const resolveCopyAriaLabel = (
  ariaLabel: string,
  label: string | undefined,
  isCopied: boolean,
): string | undefined => {
  if (label === undefined) {
    return isCopied ? "Copied" : ariaLabel;
  }
  const visibleLabel = isCopied ? "Copied" : label;
  if (ariaLabel.toLowerCase().includes(visibleLabel.toLowerCase())) {
    return ariaLabel;
  }

  return undefined;
};

/** Compact inline copy button switching cleanly from clipboard icon to green checkmark. */
export const PealCopyButton = <M>(h: Html.H<M>, options: PealCopyButtonOptions<M>) => {
  const isCopied = options.copied === true;
  const resolvedAriaLabel = resolveCopyAriaLabel(options.ariaLabel, options.label, isCopied);

  return h.button
    .attrs({
      ...(resolvedAriaLabel !== undefined ? { "aria-label": resolvedAriaLabel } : {}),
      "data-slot": options.label === undefined ? "icon-button" : "button",
      title: isCopied ? "Copied" : options.ariaLabel,
      type: "button",
    })
    .class(
      cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-background text-xs font-medium text-muted-foreground transition-colors hover:border-zinc-300 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:hover:border-zinc-700 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
        options.label === undefined ? "h-7 w-7" : "h-7 px-2.5",
        options.className,
      ),
    )
    .on("click", options.onCopy)
    .children(
      isCopied
        ? PealIcon(
            h,
            pealIcons.check,
            "h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400",
            2.1,
          )
        : PealIcon(h, pealIcons.copy, "h-3.5 w-3.5 shrink-0"),
      options.label !== undefined && h.span.children(isCopied ? "Copied" : options.label),
    );
};
