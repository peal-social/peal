import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";

/**
 * Dense single-line `43px` (`--workspace-view-bar-height`) secondary view/filter bar
 * directly under the `43px` location header: left pill tabs / inline filters, right layout switcher / CTAs.
 */
export const uiViewBar = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly left?: View.Input<Msg, R>;
    readonly right?: View.Input<Msg, R>;
    readonly bordered?: boolean;
    readonly className?: string;
  },
) =>
  h.div
    .attrs({ "data-hide-scrollbar": "", "data-slot": "view-bar" })
    .class(
      cx(
        "flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 md:h-(--workspace-view-bar-height) md:min-h-(--workspace-view-bar-height) md:flex-nowrap md:overflow-x-auto md:px-3.5 md:py-0",
        options.bordered !== false && "hairline-b",
        options.className,
      ),
    )
    .children(
      options.left !== undefined &&
        h.div
          .class("flex min-w-0 flex-wrap items-center gap-1.5 md:shrink-0 md:flex-nowrap")
          .children(options.left),
      options.right !== undefined &&
        h.div
          .class("flex shrink-0 flex-wrap items-center gap-1.5 md:flex-nowrap")
          .children(options.right),
    );
