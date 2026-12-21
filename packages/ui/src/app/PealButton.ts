import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealButtonVariant =
  | "primary"
  | "brand"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "dangerSolid"
  | "lavender"
  | "yellow";
export type PealButtonSize = "sm" | "md" | "lg";

const variantClasses: Readonly<Record<PealButtonVariant, string>> = {
  brand:
    "border-blue-500 bg-blue-500 text-white shadow-xs hover:bg-blue-600 hover:border-blue-600 focus-visible:ring-blue-500/25 dark:border-blue-500 dark:bg-blue-500 dark:text-white dark:hover:bg-blue-400",
  danger:
    "border-red-200 bg-white text-red-600 shadow-xs hover:bg-red-50 hover:border-red-300 focus-visible:ring-red-500/25 dark:border-red-500/30 dark:bg-obsidian-800 dark:text-red-400 dark:hover:bg-red-950/60 dark:hover:border-red-500/50",
  dangerSolid:
    "border-red-500 bg-red-500 text-white shadow-xs hover:bg-red-400 hover:border-red-400 focus-visible:ring-red-500/25 dark:border-red-600 dark:bg-red-600 dark:text-white dark:hover:bg-red-500",
  ghost:
    "border-transparent bg-transparent text-gray-700 hover:bg-gray-200/75 hover:text-black focus-visible:ring-gray-400/25 dark:text-obsidian-200 dark:hover:bg-obsidian-700 dark:hover:text-white",
  lavender:
    "border-[#dcd2ff] bg-[#f5f2ff] text-[#5b21b6] hover:bg-[#e8e1ff] focus-visible:ring-[#9278f5]/25 dark:border-[#9278f5]/35 dark:bg-[#9278f5]/15 dark:text-[#dcd2ff] dark:hover:bg-[#9278f5]/25",
  outline:
    "border-gray-200 bg-transparent text-gray-900 hover:bg-gray-100 hover:border-gray-300 focus-visible:ring-gray-400/25 dark:border-obsidian-700 dark:bg-transparent dark:text-white dark:hover:bg-obsidian-700",
  primary:
    "border-black bg-black text-white hover:opacity-85 focus-visible:ring-blue-500/25 dark:border-white dark:bg-white dark:text-black dark:hover:opacity-90",
  secondary:
    "border-black/[0.04] bg-gray-100 text-gray-900 hover:bg-gray-200/80 focus-visible:ring-gray-400/25 dark:border-white/[0.06] dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
  yellow:
    "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 focus-visible:ring-amber-500/25 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  lg: "h-11 px-5 text-sm font-medium rounded-full gap-2",
  md: "h-9.5 px-4 text-[13.5px] font-medium rounded-full gap-2",
  sm: "h-8 px-3.5 text-xs font-medium rounded-full gap-1.5",
};

const shortcutBadgeBase =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-none";

const shortcutBadgeClasses = (variant: PealButtonVariant, disabled: boolean): string => {
  if (disabled) {
    return cx(
      shortcutBadgeBase,
      "bg-zinc-200/80 text-zinc-400 dark:bg-obsidian-800 dark:text-obsidian-500",
    );
  }

  if (variant === "primary") {
    return cx(shortcutBadgeBase, "bg-white/15 text-zinc-200 dark:bg-black/15 dark:text-black");
  }

  if (variant === "brand" || variant === "dangerSolid") {
    return cx(shortcutBadgeBase, "bg-white/20 text-white");
  }

  return cx(
    shortcutBadgeBase,
    "border border-gray-200/80 bg-white/80 text-gray-500 dark:border-obsidian-600 dark:bg-obsidian-800 dark:text-obsidian-300",
  );
};

export interface PealButtonOptions<M, C extends View.Children<M> = []> {
  readonly ariaLabel?: string;
  readonly children: C;
  readonly className?: string;
  readonly disabled?: boolean;
  readonly focusableWhenDisabled?: boolean;
  readonly key?: string;
  readonly onPress?: M;
  readonly shortcut?: string;
  readonly size?: PealButtonSize;
  readonly type?: "button" | "submit" | "reset";
  readonly variant?: PealButtonVariant;
}

/** Pill button built on `effect/ui/kit`'s `Button` with Peal tokens. */
export const PealButton = <M, C extends View.Children<M> = []>(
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
      "data-size": size,
      "data-slot": "button",
    })
    .class(
      cx(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap border select-none tracking-[0.01em]",
        "transition-[background-color,border-color,color,opacity,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-3",
        isDisabled
          ? "cursor-not-allowed border-gray-200 bg-gray-100 text-gray-400 shadow-none focus-visible:ring-gray-400/20 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-500"
          : cx("cursor-pointer active:scale-[0.99]", variantClasses[variant]),
        sizeClasses[size],
        options.className,
      ),
    );
  const keyedButton = options.key === undefined ? baseButton : baseButton.key(options.key);
  const labelled =
    options.ariaLabel === undefined
      ? keyedButton
      : keyedButton.attr("aria-label", options.ariaLabel);

  return labelled.children(
    options.children,
    options.shortcut !== undefined &&
      h.kbd
        .attr("aria-hidden", "true")
        .class(shortcutBadgeClasses(variant, isDisabled))
        .children(options.shortcut),
  );
};
