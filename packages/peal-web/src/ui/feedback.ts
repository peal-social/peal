import type { Html } from "effect/ui/html";
import { AlertCircle, X } from "lucide";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { Alert } from "#ui/alert";
import { Button } from "#ui/button";
import { definedAttrs } from "#ui/surface";
import { Switch } from "#ui/switch";

const hashLabelFallback = (label: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < label.length; i += 1) {
    hash ^= label.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
};

const slugifySwitchId = (label: string): string => {
  const slug = label
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return `peal-switch-${slug || hashLabelFallback(label)}`;
};

/**
 * Shared accessible alert banner (`role="alert"`, single live region)
 * built on `#ui/alert` with optional dismiss button, reused across workspace screens.
 */
export const AlertBanner = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key?: string | undefined;
    readonly message: string | null;
    readonly onDismiss?: Msg | undefined;
    readonly class?: string | undefined;
  },
) =>
  options.message === null
    ? undefined
    : Alert(h, {
        variant: "danger",
        role: "alert",
        class: cn(
          "mx-3 mt-2 items-start justify-between rounded-control border-0 px-3 py-1.5 text-xs",
          options.class,
        ),
      })
        .key(options.key ?? "peal-alert-banner")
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
        );

/**
 * Shared labeled switch row built on `#ui/switch` (`Switch` from `effect/ui/kit`):
 * - Semantic row container with clickable `<label for={id}>`, title linked via
 *   `aria-labelledby`, optional `hint` linked via `aria-describedby`, and an
 *   isolated Peal `Switch` on the right.
 * - `variant: "card"` (default): standalone bordered subtle card (`sm` switch).
 * - `variant: "row"`: borderless inset row meant for `divide-y-[0.5px]` Settings
 *   cards (`default` `32×18px` switch).
 */
export const ToggleSwitchRow = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly id?: string | undefined;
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
  const switchId = options.id ?? slugifySwitchId(options.label);
  const titleId = `${switchId}-label`;
  const hintId = options.hint === undefined ? undefined : `${switchId}-hint`;
  return h.div
    .class(
      cn(
        isRow
          ? "flex w-full items-center justify-between gap-4 px-4 py-3.5 text-[13px] text-ink-primary"
          : "flex w-full items-center justify-between gap-3 rounded-control " +
              "border-[0.5px] border-hairline bg-surface-subtle px-3 py-2.5 text-xs text-ink-primary",
        options.class,
      ),
    )
    .children(
      h.label
        .attrs({ for: switchId })
        .class(
          cn(
            "flex min-w-0 flex-1 flex-col gap-0.5 select-none",
            options.disabled === true ? "cursor-not-allowed opacity-45" : "cursor-pointer",
          ),
        )
        .children(
          h.span.id(titleId).class("font-medium text-ink-primary").children(options.label),
          options.hint === undefined
            ? undefined
            : h.span
                .attrs(definedAttrs({ id: hintId }))
                .class(isRow ? "text-xs text-ink-tertiary" : "text-[11px] text-ink-tertiary")
                .children(options.hint),
        ),
      Switch(h, {
        size: isRow ? "default" : "sm",
        element: h.button.attrs(
          definedAttrs({
            id: switchId,
            "aria-labelledby": titleId,
            "aria-describedby": hintId,
          }),
        ),
        props: {
          checked: options.checked,
          disabled: options.disabled,
        },
        onToggle: () => options.onToggle,
      }),
    );
};
