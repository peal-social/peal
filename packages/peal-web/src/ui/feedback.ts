import type { Html } from "effect/ui/html";
import { AlertCircle, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Button } from "#ui/button";

/**
 * Shared accessible alert banner (`aria-live="assertive"` + `role="alert"`)
 * with optional dismiss button, reused across workspace screens.
 */
export const AlertBanner = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly message: string | null;
    readonly onDismiss?: Msg | undefined;
    readonly class?: string | undefined;
  },
) =>
  h.div
    .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
    .class(options.message === null ? "sr-only" : undefined)
    .children(
      options.message === null
        ? undefined
        : h.div
            .attrs({ role: "alert" })
            .class(
              cn(
                "mx-3 mt-2 flex items-start justify-between gap-2 rounded-control " +
                  "bg-danger-soft px-3 py-1.5 text-xs text-danger-text",
                options.class,
              ),
            )
            .children(
              h.div
                .class("flex min-w-0 flex-1 items-start gap-2")
                .children(
                  icon(h, AlertCircle, { class: "mt-0.5 size-3.5 shrink-0" }),
                  h.span.class("min-w-0 break-words").children(options.message),
                ),
              options.onDismiss === undefined
                ? undefined
                : Button(h, {
                    variant: "ghost",
                    size: "icon-xs",
                    onPress: options.onDismiss,
                  })
                    .attr("aria-label", t("common.dismissError"))
                    .children(icon(h, X, { class: "size-3" })),
            ),
    );

/**
 * Shared WCAG 1.4.11-compliant switch row (`role="switch"` + `aria-checked`).
 * Unchecked track uses `bg-canvas` with `ring-ink-tertiary` (>= 4.9:1 across
 * Light & Dark) and an `ink-tertiary` thumb (>= 6.1:1 against `bg-canvas`).
 *
 * - `variant: "card"` (default): standalone bordered subtle card.
 * - `variant: "row"`: borderless inset row meant for `divide-y-[0.5px]` cards
 *   (omits `border-*` utility classes so parent `divide-y` hairlines paint, and
 *   insets `:focus-visible` outline inside `overflow-hidden rounded-canvas`).
 */
export const ToggleSwitchRow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly checked: boolean;
    readonly onToggle: Msg;
    readonly hint?: string | undefined;
    readonly disabled?: boolean | undefined;
    readonly variant?: "card" | "row" | undefined;
    readonly class?: string | undefined;
  },
) => {
  const isRow = options.variant === "row";
  return h.button
    .attrs({
      type: "button",
      role: "switch",
      "aria-checked": options.checked ? "true" : "false",
      disabled: options.disabled ? "" : undefined,
    })
    .class(
      cn(
        isRow
          ? "flex w-full cursor-pointer items-center justify-between gap-3 bg-transparent px-4 py-3.5 " +
              "text-left text-[13px] text-ink-primary first:rounded-t-canvas last:rounded-b-canvas " +
              "hover:bg-surface-active/45 focus-visible:outline-offset-[-1.5px] " +
              "disabled:cursor-not-allowed disabled:opacity-50"
          : "flex w-full cursor-pointer items-center justify-between gap-3 rounded-control " +
              "border-[0.5px] border-hairline bg-surface-subtle px-3 py-2.5 text-left text-xs text-ink-primary " +
              "hover:bg-surface-active disabled:cursor-not-allowed disabled:opacity-50",
        options.class,
      ),
    )
    .on("click", options.onToggle)
    .children(
      h.div
        .class("flex min-w-0 flex-col gap-0.5")
        .children(
          h.span.class("font-medium text-ink-primary").children(options.label),
          options.hint === undefined
            ? undefined
            : h.span
                .class(isRow ? "text-xs text-ink-tertiary" : "text-[11px] text-ink-tertiary")
                .children(options.hint),
        ),
      h.span
        .attr("aria-hidden", "true")
        .class(
          cn(
            "relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-[background-color,box-shadow] duration-[var(--peal-duration-fast)]",
            options.checked ? "bg-brand" : "bg-canvas ring-1 ring-inset ring-ink-tertiary",
          ),
        )
        .children(
          h.span.class(
            cn(
              "size-3 rounded-full transition-[translate,background-color] duration-[var(--peal-duration-fast)] ease-[var(--peal-ease-out)]",
              options.checked
                ? "translate-x-3.5 bg-white shadow-xs"
                : "translate-x-0.5 bg-ink-tertiary",
            ),
          ),
        ),
    );
};
