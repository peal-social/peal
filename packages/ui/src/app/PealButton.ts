import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type PealButtonSize = "sm" | "md" | "lg";

const variantClasses: Readonly<Record<PealButtonVariant, string>> = {
  danger:
    "bg-ui-button-danger text-ui-fg-on-color shadow-buttons-danger hover:bg-ui-button-danger-hover active:bg-ui-button-danger-pressed focus-visible:shadow-buttons-danger-focus disabled:bg-ui-bg-disabled disabled:text-ui-fg-disabled disabled:shadow-buttons-neutral aria-disabled:bg-ui-bg-disabled aria-disabled:text-ui-fg-disabled aria-disabled:shadow-buttons-neutral",
  ghost:
    "bg-ui-button-transparent text-ui-fg-base hover:bg-ui-button-transparent-hover active:bg-ui-button-transparent-pressed focus-visible:bg-ui-bg-base focus-visible:shadow-buttons-neutral-focus disabled:bg-transparent disabled:text-ui-fg-disabled disabled:shadow-none aria-disabled:bg-transparent aria-disabled:text-ui-fg-disabled aria-disabled:shadow-none",
  primary:
    "bg-ui-button-inverted text-ui-contrast-fg-primary shadow-buttons-inverted hover:bg-ui-button-inverted-hover active:bg-ui-button-inverted-pressed focus-visible:shadow-buttons-inverted-focus disabled:bg-ui-bg-disabled disabled:text-ui-fg-disabled disabled:shadow-buttons-neutral aria-disabled:bg-ui-bg-disabled aria-disabled:text-ui-fg-disabled aria-disabled:shadow-buttons-neutral",
  secondary:
    "bg-ui-button-neutral text-ui-fg-base shadow-buttons-neutral hover:bg-ui-button-neutral-hover active:bg-ui-button-neutral-pressed focus-visible:shadow-buttons-neutral-focus disabled:bg-ui-bg-disabled disabled:text-ui-fg-disabled disabled:shadow-buttons-neutral aria-disabled:bg-ui-bg-disabled aria-disabled:text-ui-fg-disabled aria-disabled:shadow-buttons-neutral",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  lg: "h-10 gap-x-1.5 px-4 py-2.5 txt-compact-medium-plus",
  md: "h-8 gap-x-1.5 px-3 py-1.5 txt-compact-small-plus",
  sm: "h-7 gap-x-1.5 px-2.5 py-1 txt-compact-small-plus",
};

export interface PealButtonOptions<M, C extends View.Children<M> = []> {
  readonly ariaBusy?: boolean;
  readonly ariaDescribedBy?: string;
  readonly ariaLabel?: string;
  readonly children: C;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly focusableWhenDisabled?: boolean;
  readonly key?: string;
  readonly onPress?: M;
  readonly size?: PealButtonSize;
  readonly title?: string;
  readonly type?: "button" | "submit" | "reset";
  readonly variant?: PealButtonVariant;
}

/** Button built on `effect/ui/kit`'s `Button` with Medusa UI semantic tokens. */
export const pealButton = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealButtonOptions<M, C>,
) => {
  const variant = options.variant ?? "primary";
  const size = options.size ?? "md";
  const baseButton = Button(h, {
    onPress: options.onPress,
    props: {
      disabled: options.disabled,
      focusableWhenDisabled: options.focusableWhenDisabled,
      type: options.type ?? "button",
    },
  })
    .attrs({
      "aria-busy": options.ariaBusy === true ? "true" : undefined,
      "aria-describedby": options.ariaDescribedBy,
      "aria-label": options.ariaLabel,
      "data-size": size,
      "data-slot": "button",
      title: options.title,
    })
    .class(
      cx(
        "transition-fg inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md font-medium whitespace-nowrap outline-hidden select-none disabled:cursor-not-allowed aria-disabled:cursor-not-allowed",
        variantClasses[variant],
        sizeClasses[size],
        options.className,
      ),
    );
  const keyedButton = options.key === undefined ? baseButton : baseButton.key(options.key);

  return keyedButton.children(options.children);
};
