import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { X } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiButton } from "../primitives";

/**
 * Two-column workspace split pane (`384px` left list / flexible right detail)
 * separated by a hairline `--hairline-tertiary` divider (zero drop shadow).
 */
export const uiSplitPane = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly list: View.Input<Msg, R>;
    readonly detail: View.Input<Msg, R>;
    readonly listAriaLabel?: string;
    readonly detailAriaLabel?: string;
    readonly listClassName?: string;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "split-pane")
    .class(cx("flex min-h-0 flex-1 flex-col md:flex-row", options.className))
    .children(
      h.div
        .attrs({
          ...(options.listAriaLabel !== undefined ? { "aria-label": options.listAriaLabel } : {}),
          "data-slot": "split-pane-list",
        })
        .class(
          cx(
            "flex min-h-0 w-full shrink-0 flex-col overflow-y-auto border-b border-hairline-tertiary md:border-r md:border-b-0",
            options.listClassName ?? "md:w-96",
          ),
        )
        .children(options.list),
      h.div
        .attrs({
          ...(options.detailAriaLabel !== undefined
            ? { "aria-label": options.detailAriaLabel }
            : {}),
          "data-slot": "split-pane-detail",
        })
        .class("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto")
        .children(options.detail),
    );

/**
 * Collapsible right-hand inspector pane (`380px` desktop width) with sticky
 * `44px` header and close control.
 */
export const uiInspectorPane = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly subtitle?: string;
    readonly onClose?: Msg;
    readonly closeLabel?: string;
    readonly actions?: View.Input<Msg, R>;
    readonly body: View.Input<Msg, R>;
    readonly className?: string;
  },
) =>
  h.aside
    .attrs({
      "aria-label": options.title,
      "data-slot": "inspector-pane",
    })
    .class(
      cx(
        "flex min-h-0 w-full shrink-0 flex-col border-t border-hairline-tertiary bg-surface-1 lg:w-96 lg:border-t-0 lg:border-l",
        options.className,
      ),
    )
    .children(
      h.header
        .attr("data-slot", "inspector-header")
        .class(
          "flex h-11 shrink-0 items-center justify-between gap-2 border-b border-hairline-tertiary px-3",
        )
        .children(
          h.div
            .class("flex min-w-0 items-center gap-2")
            .children(
              h.h2.class("truncate text-xs font-semibold text-foreground").children(options.title),
              options.subtitle !== undefined &&
                h.span
                  .class("truncate font-mono text-xs text-ink-tertiary")
                  .children(options.subtitle),
            ),
          h.div.class("flex shrink-0 items-center gap-1").children(
            options.actions !== undefined && options.actions,
            options.onClose !== undefined &&
              uiButton(h, {
                ariaLabel: options.closeLabel ?? "Close inspector",
                onPress: options.onClose,
                size: "icon-xs",
                variant: "ghost",
              }).children(icon(h, X, "size-3.5")),
          ),
        ),
      h.div
        .attr("data-slot", "inspector-body")
        .class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3")
        .children(options.body),
    );
