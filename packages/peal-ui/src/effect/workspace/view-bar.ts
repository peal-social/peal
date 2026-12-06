import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";

/**
 * Dense `40px` secondary view/filter bar directly under the `44px` location
 * header: left pill tabs / filter chips, right layout switcher / keyboard hints.
 */
export const uiViewBar = <
  Msg,
  LeftC extends View.Input<Msg, any> = undefined,
  RightC extends View.Input<Msg, any> = undefined,
>(
  h: Html.H<Msg>,
  options: {
    readonly left?: LeftC;
    readonly right?: RightC;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "view-bar")
    .class(
      cx(
        "flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline-tertiary px-3 py-1.5",
        options.className,
      ),
    )
    .children(
      options.left !== undefined &&
        h.div.class("flex flex-wrap items-center gap-1.5").children(options.left),
      options.right !== undefined &&
        h.div.class("flex flex-wrap items-center gap-1.5").children(options.right),
    );
