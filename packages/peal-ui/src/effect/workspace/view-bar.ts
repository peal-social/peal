import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../cx";

/**
 * Dense single-line `44px` secondary view/filter bar directly under the `44px`
 * location header: left pill tabs / inline filters, right layout switcher / CTAs.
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
    .attr("data-slot", "view-bar")
    .class(
      cx(
        "flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto px-3.5",
        options.bordered === true && "hairline-b",
        options.className,
      ),
    )
    .children(
      options.left !== undefined &&
        h.div.class("flex shrink-0 items-center gap-1.5").children(options.left),
      options.right !== undefined &&
        h.div.class("flex shrink-0 items-center gap-1.5").children(options.right),
    );
