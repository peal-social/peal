import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealBadgeTone = "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger";

const toneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "bg-[#eef1fe] text-[#2840bd] border-[#c3cffc]",
  danger: "bg-red-50 text-red-700 border-red-200",
  lavender: "bg-[#f5f2ff] text-[#5b21b6] border-[#dcd2ff]",
  neutral: "bg-neutral-100 text-neutral-700 border-neutral-200",
  success: "bg-emerald-50 text-emerald-800 border-emerald-200",
  yellow: "bg-[#fffbeb] text-[#92400e] border-[#ffe899]",
};

export interface PealBadgeOptions {
  readonly className?: string;
  readonly key?: string;
  readonly label: string;
  readonly tone?: PealBadgeTone;
}

/** Compact semantic pill badge for platform tags, status, and safety states. */
export const PealBadge = <M>(h: Html.H<M>, options: PealBadgeOptions) => {
  const tone = options.tone ?? "neutral";
  const span = h.span.class(
    cx(
      "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
      toneClasses[tone],
      options.className,
    ),
  );

  return (options.key !== undefined ? span.key(options.key) : span).children(options.label);
};
