import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealBadgeTone = "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger";

const toneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "bg-blue-50 text-blue-600 dark:bg-blue-950/90 dark:text-blue-300",
  danger: "bg-red-100 text-red-700 dark:bg-red-950/90 dark:text-red-400",
  lavender:
    "bg-peal-lavender-50 text-violet-700 dark:bg-peal-lavender-600/20 dark:text-peal-lavender-200",
  neutral: "bg-gray-100 text-gray-600 dark:bg-obsidian-700 dark:text-obsidian-300",
  success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/90 dark:text-emerald-400",
  yellow: "bg-peal-yellow-100 text-amber-800 dark:bg-amber-950/80 dark:text-peal-yellow-400",
};

export interface PealBadgeOptions {
  readonly className?: string;
  readonly key?: string;
  readonly label: string;
  readonly pill?: boolean;
  readonly tone?: PealBadgeTone;
}

/** Status / Pill chip styled with Peal Blue, Lavender, and Yellow tones. */
export const PealBadge = <M>(h: Html.H<M>, options: PealBadgeOptions) => {
  const tone = options.tone ?? "neutral";
  const span = h.span.class(
    cx(
      "inline-flex w-fit items-center justify-center px-2 py-0.5 text-xs font-medium leading-tight whitespace-nowrap tabular-nums",
      options.pill === true ? "rounded-full" : "rounded-[0.5em]",
      toneClasses[tone],
      options.className,
    ),
  );

  return (options.key !== undefined ? span.key(options.key) : span).children(options.label);
};
