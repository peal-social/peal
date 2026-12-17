import type { SocialPlatform } from "@peal/shared/Platforms";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { socialPlatformMeta } from "../tokens/index.ts";

export type PealBadgeTone = "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger";

const toneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "border-[#415eee]/20 bg-[#415eee]/8 text-[#2840bd] dark:border-[#6c83f3]/30 dark:bg-[#415eee]/20 dark:text-[#c3cffc]",
  danger:
    "border-red-500/20 bg-red-500/8 text-red-700 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-300",
  lavender:
    "border-[#9278f5]/25 bg-[#9278f5]/10 text-[#5b21b6] dark:border-[#b9a6ff]/30 dark:bg-[#9278f5]/20 dark:text-[#dcd2ff]",
  neutral:
    "border-zinc-200/90 bg-zinc-100/75 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300",
  success:
    "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
  yellow:
    "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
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

export interface PealPlatformPillOptions {
  readonly className?: string;
  readonly key?: string;
  readonly label?: "short" | "full";
  readonly platform: SocialPlatform;
  readonly shape?: "pill" | "circle";
}

/** Consistent platform identity pill/avatar using `socialPlatformMeta`. */
export const PealPlatformPill = <M>(h: Html.H<M>, options: PealPlatformPillOptions) => {
  const meta = socialPlatformMeta[options.platform];
  const isCircle = options.shape === "circle";
  const span = h.span
    .attr("title", meta.label)
    .class(
      cx(
        isCircle
          ? "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold"
          : "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap",
        meta.badgeClass,
        options.className,
      ),
    );

  return (options.key !== undefined ? span.key(options.key) : span).children(
    options.label === "full" ? meta.label : meta.shortLabel,
  );
};
