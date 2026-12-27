import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

export type PealCalloutTone = "info" | "warning" | "danger" | "success";

const neutralSurface =
  "border-gray-100 bg-gray-50 dark:border-obsidian-800 dark:bg-obsidian-800/60";

const toneStyles: Readonly<
  Record<
    PealCalloutTone,
    { readonly icon: PealIconNode; readonly iconClass: string; readonly surface: string }
  >
> = {
  danger: {
    icon: pealIcons.circleAlert,
    iconClass: "text-red-600 dark:text-red-400",
    surface: "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40",
  },
  info: {
    icon: pealIcons.info,
    iconClass: "text-gray-950 dark:text-white",
    surface: neutralSurface,
  },
  success: {
    icon: pealIcons.circleCheck,
    iconClass: "text-emerald-600 dark:text-emerald-400",
    surface: neutralSurface,
  },
  warning: {
    icon: pealIcons.triangleAlert,
    iconClass: "text-amber-600 dark:text-amber-400",
    surface: "border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40",
  },
};

export interface PealCalloutOptions<M, A extends View.Children<M> = []> {
  readonly action?: A;
  readonly body?: string;
  readonly className?: string;
  readonly key?: string;
  readonly role?: "alert" | "status" | "note";
  readonly title: string;
  readonly tone?: PealCalloutTone;
}

/** Notice about something on the page. The tone picks its icon and colour. */
export const PealCallout = <M, A extends View.Children<M> = []>(
  h: Html.H<M>,
  options: PealCalloutOptions<M, A>,
) => {
  const tone = options.tone ?? "info";
  const { icon, iconClass, surface } = toneStyles[tone];
  const root = options.key !== undefined ? h.div.key(options.key) : h.div;

  return root
    .attr("role", options.role ?? (tone === "danger" || tone === "warning" ? "alert" : "status"))
    .class(
      cx(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl border px-4 py-3 text-sm sm:px-6 sm:py-4",
        surface,
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 flex-1 basis-60 items-start gap-3")
        .children(
          PealIcon(h, icon, cx("mt-0.5 h-4 w-4 shrink-0", iconClass)),
          h.div
            .class("min-w-0 space-y-1")
            .children(
              h.p
                .class("font-medium text-pretty text-gray-950 dark:text-white")
                .children(options.title),
              options.body !== undefined &&
                h.p
                  .class("whitespace-pre-line text-gray-600 dark:text-obsidian-300")
                  .children(options.body),
            ),
        ),
      options.action !== undefined &&
        h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(options.action),
    );
};
