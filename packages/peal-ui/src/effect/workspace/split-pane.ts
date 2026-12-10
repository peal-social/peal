import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { X } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";
import { uiButton } from "../primitives";

/**
 * Two-column workspace split pane (`400px` left list / flexible right detail)
 * separated by a `0.5px` hairline divider (zero drop shadow).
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
            "flex max-h-72 min-h-0 w-full shrink-0 flex-col overflow-y-auto hairline-b md:max-h-none md:border-b-0 md:hairline-r",
            options.listClassName ?? "md:w-100",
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
 * `43px` header (`--workspace-header-height`) and close control.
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
        "flex max-h-80 min-h-0 w-full shrink-0 flex-col hairline-t bg-surface-1 lg:max-h-none lg:w-95 lg:border-t-0 lg:hairline-l",
        options.className,
      ),
    )
    .children(
      h.header
        .attr("data-slot", "inspector-header")
        .class(
          "hairline-b flex h-(--workspace-header-height) shrink-0 items-center justify-between gap-2 px-3.5",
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
