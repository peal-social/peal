import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Button } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "dangerSolid";
export type PealButtonSize = "sm" | "md" | "lg";

const variantClasses: Readonly<Record<PealButtonVariant, string>> = {
  danger:
    "border-red-200 bg-white text-red-700 shadow-xs hover:bg-red-50 hover:border-red-300 focus-visible:ring-ring dark:border-red-500/30 dark:bg-obsidian-800 dark:text-red-400 dark:hover:bg-red-950/60 dark:hover:border-red-500/50",
  dangerSolid:
    "border-red-600 bg-red-600 text-white shadow-xs hover:bg-red-700 hover:border-red-700 focus-visible:ring-ring dark:border-red-600 dark:bg-red-600 dark:text-white dark:hover:bg-red-700",
  ghost:
    "border-transparent bg-transparent text-gray-700 hover:bg-gray-200/75 hover:text-black focus-visible:ring-ring dark:text-obsidian-200 dark:hover:bg-obsidian-700 dark:hover:text-white",
  outline:
    "border-gray-200 bg-transparent text-gray-900 hover:bg-gray-100 hover:border-gray-300 focus-visible:ring-ring dark:border-obsidian-700 dark:bg-transparent dark:text-white dark:hover:bg-obsidian-700",
  primary:
    "border-black bg-black text-white hover:opacity-85 focus-visible:ring-ring dark:border-white dark:bg-white dark:text-black dark:hover:opacity-90",
  secondary:
    "border-black/[0.04] bg-gray-100 text-gray-900 hover:bg-gray-200/80 focus-visible:ring-ring dark:border-white/[0.06] dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  lg: "h-11 px-5 text-sm font-medium rounded-full gap-2",
  md: "h-9.5 px-4 text-[13.5px] font-medium rounded-full gap-2",
  sm: "h-8 px-3.5 text-xs font-medium rounded-full gap-1.5",
};

const shortcutBadgeBase =
  "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 font-mono text-[10.5px] font-medium leading-none max-sm:hidden pointer-coarse:hidden";

const shortcutBadgeClasses = (variant: PealButtonVariant, disabled: boolean): string => {
  if (disabled) {
    return cx(
      shortcutBadgeBase,
      "bg-gray-200/80 text-gray-500 dark:bg-obsidian-800 dark:text-obsidian-400",
    );
  }

  if (variant === "primary") {
    return cx(shortcutBadgeBase, "bg-white/15 text-gray-200 dark:bg-black/15 dark:text-black");
  }

  if (variant === "dangerSolid") {
    return cx(shortcutBadgeBase, "bg-white/20 text-white");
  }

  return cx(
    shortcutBadgeBase,
    "border border-gray-200/80 bg-white/80 text-gray-500 dark:border-obsidian-600 dark:bg-obsidian-800 dark:text-obsidian-300",
  );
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
  readonly shortcut?: string;
  readonly size?: PealButtonSize;
  readonly title?: string;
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
      "aria-busy": options.ariaBusy === true ? "true" : undefined,
      "aria-describedby": options.ariaDescribedBy,
      "aria-label": options.ariaLabel,
      "data-size": size,
      "data-slot": "button",
      title: options.title,
    })
    .class(
      cx(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap border select-none tracking-[0.01em]",
        "transition-[background-color,border-color,color,opacity,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-3",
        isDisabled
          ? "cursor-not-allowed border-gray-200 bg-gray-100 text-gray-500 shadow-none focus-visible:ring-ring dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-400"
          : cx("cursor-pointer active:scale-[0.99]", variantClasses[variant]),
        sizeClasses[size],
        options.className,
      ),
    );
  const keyedButton = options.key === undefined ? baseButton : baseButton.key(options.key);

  return keyedButton.children(
    options.children,
    options.shortcut !== undefined &&
      h.kbd
        .attr("aria-hidden", "true")
        .class(shortcutBadgeClasses(variant, isDisabled))
        .children(options.shortcut),
  );
};
