import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

export interface PealCopyButtonOptions<M> {
  readonly ariaLabel: string;
  readonly className?: string;
  readonly copied?: boolean;
  readonly label?: string;
  readonly onCopy: M;
}

const resolveCopyAriaLabel = ({
  ariaLabel,
  isCopied,
  label,
}: {
  readonly ariaLabel: string;
  readonly isCopied: boolean;
  readonly label: string | undefined;
}): string | undefined => {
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
export const pealCopyButton = <M>(h: Html.H<M>, options: PealCopyButtonOptions<M>) => {
  const isCopied = options.copied === true;
  const resolvedAriaLabel = resolveCopyAriaLabel({
    ariaLabel: options.ariaLabel,
    isCopied,
    label: options.label,
  });

  return h.span.class("inline-flex items-center").children(
    h.button
      .attrs({
        ...(resolvedAriaLabel !== undefined ? { "aria-label": resolvedAriaLabel } : {}),
        "data-slot": options.label === undefined ? "icon-button" : "button",
        title: isCopied ? "Copied" : options.ariaLabel,
        type: "button",
      })
      .class(
        cx(
          "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          options.label === undefined
            ? "h-7 w-7 text-muted-foreground hover:bg-muted hover:text-foreground"
            : "h-8 border border-black/[0.04] bg-gray-100 px-3.5 text-gray-900 hover:bg-gray-200/80 dark:border-white/[0.06] dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
          options.className,
        ),
      )
      .on("click", options.onCopy)
      .children(
        isCopied
          ? pealIcon(
              h,
              pealIcons.check,
              "h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400",
              2.1,
            )
          : pealIcon(h, pealIcons.copy, "h-3.5 w-3.5 shrink-0"),
        options.label !== undefined && h.span.children(isCopied ? "Copied" : options.label),
      ),
    h.span
      .attr("role", "status")
      .class("sr-only")
      .children(isCopied ? "Copied to clipboard" : ""),
  );
};
