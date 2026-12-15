import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealCalloutTone = "info" | "warning" | "danger" | "success" | "lavender";

const calloutClasses: Readonly<Record<PealCalloutTone, string>> = {
  danger: "border-red-200 bg-red-50 text-red-900",
  info: "border-[#c3cffc] bg-[#eef1fe] text-[#1e3a8a]",
  lavender: "border-[#dcd2ff] bg-[#f5f2ff] text-[#4c1d95]",
  success: "border-emerald-200 bg-emerald-50 text-emerald-950",
  warning: "border-[#ffe899] bg-[#fffbeb] text-[#78350f]",
};

export interface PealCalloutOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly body: string;
  readonly className?: string;
  readonly role?: "alert" | "status" | "note";
  readonly title: string;
  readonly tone?: PealCalloutTone;
}

/** High-signal callout banner for guardrails, warnings, verification states, and safety notices. */
export const PealCallout = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealCalloutOptions<M, A>,
) => {
  const tone = options.tone ?? "info";

  return h.div
    .attr("role", options.role ?? (tone === "danger" || tone === "warning" ? "alert" : "status"))
    .class(
      cx(
        "flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm",
        calloutClasses[tone],
        options.className,
      ),
    )
    .children(
      h.div
        .class("min-w-0 flex-1 space-y-0.5")
        .children(
          h.p.class("font-semibold").children(options.title),
          h.p.class("text-xs opacity-90 leading-relaxed").children(options.body),
        ),
      options.action !== undefined &&
        h.div.class("flex shrink-0 items-center gap-2").children(options.action),
    );
};
