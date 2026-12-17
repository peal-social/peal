import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealCalloutTone = "info" | "warning" | "danger" | "success" | "lavender";

const calloutClasses: Readonly<Record<PealCalloutTone, string>> = {
  danger:
    "border-red-200/80 bg-red-50/50 text-zinc-900 dark:border-red-500/30 dark:bg-red-950/35 dark:text-zinc-100",
  info: "border-zinc-200/80 bg-zinc-50/70 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-100",
  lavender:
    "border-zinc-200/80 bg-zinc-50/70 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-100",
  success:
    "border-emerald-200/80 bg-emerald-50/50 text-zinc-900 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-zinc-100",
  warning:
    "border-amber-200/90 bg-amber-50/55 text-zinc-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-zinc-100",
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

/** Calm, low-noise status notice inspired by effectcn Alert. */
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
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-[13px]",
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
              h.p.class("font-medium text-zinc-900 dark:text-zinc-100").children(options.title),
              h.p
                .class("text-xs leading-relaxed text-zinc-500 dark:text-zinc-400")
                .children(options.body),
            ),
        ),
      options.action !== undefined &&
        h.div.class("flex shrink-0 items-center gap-1.5").children(options.action),
    );
};
