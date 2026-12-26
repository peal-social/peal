import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealCalloutTone = "info" | "warning" | "danger" | "success" | "lavender";

const calloutClasses: Readonly<Record<PealCalloutTone, string>> = {
  danger:
    "border-red-200/80 bg-red-50/60 text-gray-950 dark:border-red-500/30 dark:bg-red-950/35 dark:text-white",
  info: "border-gray-200 bg-gray-50/80 text-gray-950 dark:border-obsidian-700 dark:bg-obsidian-800/80 dark:text-white",
  lavender:
    "border-peal-lavender-200 bg-peal-lavender-50 text-gray-950 dark:border-peal-lavender-500/30 dark:bg-peal-lavender-600/15 dark:text-white",
  success:
    "border-emerald-200/80 bg-emerald-50/60 text-gray-950 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-white",
  warning:
    "border-amber-200/90 bg-amber-50/60 text-gray-950 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-white",
};

const dotClasses: Readonly<Record<PealCalloutTone, string>> = {
  danger: "bg-red-500",
  info: "bg-[#415eee]",
  lavender: "bg-[#9278f5]",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
};

export interface PealCalloutOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly body: string;
  readonly className?: string;
  readonly key?: string;
  readonly role?: "alert" | "status" | "note";
  readonly title: string;
  readonly tone?: PealCalloutTone;
}

/** Calm, low-noise status notice with elevated Peal surfaces. */
export const PealCallout = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealCalloutOptions<M, A>,
) => {
  const tone = options.tone ?? "info";
  const root = options.key !== undefined ? h.div.key(options.key) : h.div;

  return root
    .attr("role", options.role ?? (tone === "danger" || tone === "warning" ? "alert" : "status"))
    .class(
      cx(
        "flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-[13px]",
        calloutClasses[tone],
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 flex-1 items-start gap-2.5")
        .children(
          h.span
            .attr("aria-hidden", "true")
            .class(cx("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", dotClasses[tone])),
          h.div
            .class("min-w-0 space-y-0.5")
            .children(
              h.p.class("font-medium text-gray-950 dark:text-white").children(options.title),
              h.p
                .class("text-xs leading-relaxed text-gray-500 dark:text-obsidian-400")
                .children(options.body),
            ),
        ),
      options.action !== undefined &&
        h.div.class("flex shrink-0 flex-wrap items-center gap-1.5").children(options.action),
    );
};
