import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import type { PealIconNode } from "./PealIcon.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

export type PealCalloutTone = "info" | "warning" | "danger" | "success";

const toneStyles: Readonly<
  Record<
    PealCalloutTone,
    { readonly icon: PealIconNode; readonly iconClass: string; readonly surface: string }
  >
> = {
  danger: {
    icon: pealIcons.circleAlert,
    iconClass: "text-ui-tag-red-icon",
    surface: "border-ui-tag-red-border bg-ui-bg-subtle text-ui-fg-subtle",
  },
  info: {
    icon: pealIcons.info,
    iconClass: "text-ui-fg-muted",
    surface: "border-ui-border-base bg-ui-bg-subtle text-ui-fg-subtle",
  },
  success: {
    icon: pealIcons.circleCheck,
    iconClass: "text-ui-tag-green-icon",
    surface: "border-ui-tag-green-border bg-ui-bg-subtle text-ui-fg-subtle",
  },
  warning: {
    icon: pealIcons.triangleAlert,
    iconClass: "text-ui-tag-orange-icon",
    surface: "border-ui-tag-orange-border bg-ui-bg-subtle text-ui-fg-subtle",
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
export const pealCallout = <M, A extends View.Children<M> = []>(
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
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border px-4 py-3 txt-small",
        surface,
        options.className,
      ),
    )
    .children(
      h.div
        .class("flex min-w-0 flex-1 basis-60 items-start gap-3")
        .children(
          pealIcon(h, icon, cx("mt-0.5 h-4 w-4 shrink-0", iconClass)),
          h.div
            .class("min-w-0 space-y-0.5")
            .children(
              h.p
                .class("txt-compact-small-plus text-pretty text-ui-fg-base")
                .children(options.title),
              options.body !== undefined &&
                h.p.class("whitespace-pre-line txt-small text-ui-fg-subtle").children(options.body),
            ),
        ),
      options.action !== undefined &&
        h.div.class("flex shrink-0 flex-wrap items-center gap-2").children(options.action),
    );
};
