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
  danger: "bg-red-600 text-white border border-red-700 hover:bg-red-700 focus-visible:ring-red-500",
  ghost:
    "bg-transparent text-neutral-700 border border-transparent hover:bg-neutral-100 hover:text-neutral-950 focus-visible:ring-[#415eee]",
  lavender:
    "bg-[#f5f2ff] text-[#4c1d95] border border-[#dcd2ff] hover:bg-[#e8e1ff] focus-visible:ring-[#9278f5]",
  primary:
    "bg-[#415eee] text-white border border-[#2840bd] hover:bg-[#2840bd] focus-visible:ring-[#415eee]",
  secondary:
    "bg-white text-neutral-900 border border-neutral-200 hover:bg-neutral-50 hover:border-neutral-300 focus-visible:ring-[#415eee]",
  yellow:
    "bg-[#ffca00] text-neutral-950 border border-[#e3a800] hover:bg-[#ffd84d] focus-visible:ring-[#e3a800]",
};

const sizeClasses: Readonly<Record<PealButtonSize, string>> = {
  md: "h-9 px-3.5 text-sm font-medium rounded-lg gap-2",
  sm: "h-8 px-2.5 text-xs font-medium rounded-md gap-1.5",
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

/** Accessible button built on `effect/ui/kit`'s `Button` with Peal's color tokens. */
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
      "inline-flex items-center justify-center whitespace-nowrap transition-colors cursor-pointer",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1",
      "data-[disabled]:opacity-50 data-[disabled]:cursor-not-allowed",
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
