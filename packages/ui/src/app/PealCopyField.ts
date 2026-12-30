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
          "flex min-h-8 w-full items-center gap-1 rounded-md bg-ui-bg-field pr-1 pl-2.5 shadow-borders-base transition-fg focus-within:shadow-borders-interactive-with-active",
        )
        .children(
          h.input
            .attrs({ id: options.id, name: options.id, readonly: "", type: "text" })
            .class(
              "min-w-0 flex-1 bg-transparent font-mono txt-compact-small text-ui-fg-base outline-none",
            )
            .value(options.value),
          pealCopyButton(h, {
            ariaLabel: `Copy ${options.label}`,
            copied: options.copied,
            onCopy: options.onCopy,
          }),
        ),
    );
