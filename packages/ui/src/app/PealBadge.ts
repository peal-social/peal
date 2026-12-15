import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealBadgeTone = "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger";

const toneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "border-[#415eee]/20 bg-[#415eee]/8 text-[#2840bd]",
  danger: "border-red-500/20 bg-red-500/8 text-red-700",
  lavender: "border-[#9278f5]/25 bg-[#9278f5]/10 text-[#5b21b6]",
  neutral: "border-zinc-200/90 bg-zinc-100/75 text-zinc-700",
  success: "border-emerald-500/20 bg-emerald-500/10 text-emerald-700",
  yellow: "border-amber-500/25 bg-amber-500/10 text-amber-800",
};

export interface PealBadgeOptions {
  readonly className?: string;
  readonly key?: string;
  readonly label: string;
  readonly tone?: PealBadgeTone;
}

/** Calm effectcn-style pill badge with tabular-nums alignment and soft translucent tints. */
export const PealBadge = <M>(h: Html.H<M>, options: PealBadgeOptions) => {
  const tone = options.tone ?? "neutral";
  const span = h.span.class(
    cx(
      "inline-flex h-5 items-center rounded-md border px-2 text-[11px] font-medium leading-none whitespace-nowrap tabular-nums",
      toneClasses[tone],
      options.className,
    ),
  );

  return (options.key !== undefined ? span.key(options.key) : span).children(options.label);
};
