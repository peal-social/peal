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
          options.label === undefined
            ? "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-button-transparent-hover hover:text-ui-fg-base active:bg-ui-button-transparent-pressed focus-visible:outline-none focus-visible:shadow-buttons-neutral-focus"
            : "inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-x-1.5 rounded-md bg-ui-button-neutral px-2.5 txt-compact-small-plus text-ui-fg-base shadow-buttons-neutral transition-fg hover:bg-ui-button-neutral-hover active:bg-ui-button-neutral-pressed focus-visible:outline-none focus-visible:shadow-buttons-neutral-focus",
          options.className,
        ),
      )
      .on("click", options.onCopy)
      .children(
        isCopied
          ? pealIcon(h, pealIcons.check, "h-3.5 w-3.5 shrink-0 text-ui-tag-green-icon", 2.1)
          : pealIcon(h, pealIcons.copy, "h-3.5 w-3.5 shrink-0"),
        options.label !== undefined && h.span.children(isCopied ? "Copied" : options.label),
      ),
    h.span
      .attr("role", "status")
      .class("sr-only")
      .children(isCopied ? "Copied to clipboard" : ""),
  );
};
