import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type PealButtonSize = "sm" | "md" | "lg";

const variantClasses: Readonly<Record<PealButtonVariant, string>> = {
  danger:
    "border-transparent bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-700",
  ghost:
    "border-transparent bg-transparent text-black hover:bg-gray-200 dark:text-white dark:hover:bg-obsidian-700",
  primary: "border-transparent bg-black text-white hover:opacity-85 dark:bg-white dark:text-black",
  secondary:
    "border-black/4 bg-gray-100 text-black hover:bg-gray-200 dark:border-white/5 dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  lg: "h-12 px-5 text-sm",
  md: "h-10 px-5 text-sm",
  sm: "h-8 px-3 text-xs",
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

/** Pill button built on `effect/ui/kit`'s `Button` with Peal tokens. */
export const pealButton = <M, C extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealButtonOptions<M, C>,
) => {
  const variant = options.variant ?? "primary";
  const size = options.size ?? "md";
  const isDisabled = options.disabled === true;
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
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-full border font-action tracking-[0.01em] whitespace-nowrap select-none",
        "transition-[background-color,opacity] duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        variantClasses[variant],
        isDisabled ? "pointer-events-none cursor-not-allowed opacity-50" : "cursor-pointer",
        sizeClasses[size],
        options.className,
      ),
    );
  const keyedButton = options.key === undefined ? baseButton : baseButton.key(options.key);

  return keyedButton.children(options.children);
};
