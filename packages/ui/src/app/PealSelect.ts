import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { renderFieldFeedback, resolveFieldFeedback } from "./PealField.ts";
import { pealFieldLabel } from "./PealFieldLabel.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

export interface PealSelectOption {
  readonly disabled?: boolean;
  readonly label: string;
  /** Shown on hover, for example why the option is disabled. */
  readonly title?: string;
  readonly value: string;
}

export interface PealSelectOptions<M> {
  readonly className?: string;
  /** Id of the text that explains the choice, for screen readers. */
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly hideLabel?: boolean;
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onChange: (value: string) => M | undefined;
  readonly options: readonly PealSelectOption[];
  readonly size?: "sm" | "md";
  readonly title?: string;
  readonly value: string;
}

/** Native select with the same height, corners, and focus ring as `pealInput`. */
export const pealSelect = <M>(h: Html.H<M>, options: PealSelectOptions<M>) => {
  const isSmall = options.size === "sm";
  const isDisabled = options.disabled === true;
  const feedback = resolveFieldFeedback({
    ariaDescribedBy: options.describedBy,
    error: options.error,
    hint: options.hint,
    id: options.id,
  });

  return h.div
    .key(options.id)
    .class(cx("space-y-1.5", options.className))
    .children(
      pealFieldLabel(h, options),
      h.div.class("relative").children(
        h.select
          .attrs({
            "aria-describedby": feedback.describedBy,
            "aria-invalid": feedback.hasError ? "true" : undefined,
            "data-slot": "select",
            disabled: isDisabled ? "" : undefined,
            id: options.id,
            name: options.id,
            title: options.title,
          })
          .class(
            cx(
              "w-full appearance-none rounded-md transition-fg outline-hidden",
              isSmall ? "h-7 pr-7 pl-2.5 txt-compact-small" : "h-8 pr-8 pl-2.5 txt-compact-small",
              feedback.hasError
                ? "shadow-borders-error focus-visible:shadow-borders-error"
                : "shadow-buttons-neutral focus-visible:shadow-borders-interactive-with-active",
              isDisabled
                ? "bg-ui-bg-disabled text-ui-fg-disabled cursor-not-allowed"
                : "bg-ui-bg-field hover:bg-ui-bg-field-hover text-ui-fg-base cursor-pointer",
            ),
          )
          .value(options.value)
          .on("change", ({ value }) => options.onChange(value))
          .children(
            options.options.map((option) =>
              h.option
                .key(option.value)
                .attrs({
                  disabled: option.disabled === true ? "" : undefined,
                  title: option.title,
                  value: option.value,
                })
                .class("bg-ui-bg-base text-ui-fg-base")
                .children(option.label),
            ),
          ),
        pealIcon(
          h,
          pealIcons.chevronsUpDown,
          cx(
            "pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2",
            isDisabled ? "text-ui-fg-disabled" : "text-ui-fg-muted",
            isSmall ? "right-2" : "right-2.5",
          ),
        ),
      ),
      renderFieldFeedback(h, feedback),
    );
};
