import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "lavender"
  | "yellow";
export type PealButtonSize = "sm" | "md";

const variantClasses: Readonly<Record<PealButtonVariant, string>> = {
  danger:
    "border-red-200 bg-white text-red-600 shadow-2xs hover:bg-red-50 hover:border-red-300 focus-visible:ring-red-500/25 dark:border-red-500/30 dark:bg-zinc-900 dark:text-red-400 dark:hover:bg-red-950/50 dark:hover:border-red-500/50",
  ghost:
    "border-transparent bg-transparent text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 focus-visible:ring-zinc-900/15 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-50 dark:focus-visible:ring-zinc-400/25",
  lavender:
    "border-zinc-200 bg-white text-[#5b21b6] shadow-2xs hover:bg-[#f5f2ff] hover:border-[#dcd2ff] focus-visible:ring-[#9278f5]/25 dark:border-zinc-800 dark:bg-zinc-900 dark:text-[#d8ccff] dark:hover:bg-[#9278f5]/15 dark:hover:border-[#9278f5]/40",
  primary:
    "border-zinc-900 bg-zinc-900 text-zinc-50 shadow-2xs hover:bg-zinc-800 focus-visible:ring-zinc-900/20 dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 dark:focus-visible:ring-zinc-300/30",
  secondary:
    "border-zinc-200 bg-white text-zinc-900 shadow-2xs hover:bg-zinc-50 hover:border-zinc-300 focus-visible:ring-zinc-900/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800/80 dark:hover:border-zinc-700 dark:focus-visible:ring-zinc-400/25",
  yellow:
    "border-amber-200 bg-amber-50/70 text-amber-900 shadow-2xs hover:bg-amber-100/80 focus-visible:ring-amber-500/25 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  md: "h-8.5 px-3.5 text-[13px] font-medium rounded-md gap-1.5",
  sm: "h-7.5 px-2.5 text-xs font-medium rounded-md gap-1.5",
};

export interface PealButtonOptions<M, C extends View.Children<M> = []> {
  readonly ariaLabel?: string;
  readonly children: C;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly focusableWhenDisabled?: boolean;
  readonly key?: string;
  readonly onPress?: M;
  readonly size?: PealButtonSize;
  readonly type?: "button" | "submit" | "reset";
  readonly variant?: PealButtonVariant;
}

/** Calm effectcn-style button built on `effect/ui/kit`'s `Button`. */
export const PealButton = <M, C extends View.Children<M> = []>(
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
  }).class(
    cx(
      "inline-flex shrink-0 items-center justify-center whitespace-nowrap border select-none cursor-pointer",
      "transition-[background-color,border-color,color,opacity] duration-150 active:translate-y-px",
      "focus-visible:outline-none focus-visible:ring-3",
      "data-[disabled]:opacity-45 data-[disabled]:cursor-not-allowed",
      variantClasses[variant],
      sizeClasses[size],
      options.className,
    ),
  );
  const keyedButton = options.key === undefined ? baseButton : baseButton.key(options.key);
  const labelled =
    options.ariaLabel === undefined
      ? keyedButton
      : keyedButton.attr("aria-label", options.ariaLabel);

  return labelled.children(options.children);
};
