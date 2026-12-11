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
 * Collapsible inspector pane: a `380px` right-hand pane from `lg` (`1024px`)
 * up and a responsive bottom sheet overlay below `lg`. Keeps its `43px` header
 * clean (title, subtitle, and Close `X` button) and renders any action buttons
 * in a dedicated wrapping strip below the header so narrow viewports never
 * crush the title or overflow horizontally.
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
) => {
  const onClose = options.onClose;
  const backdropBase = h.div
    .attrs({ "aria-hidden": "true", "data-slot": "inspector-backdrop" })
    .class("fixed inset-0 z-40 lg:hidden");
  const backdrop = onClose === undefined ? backdropBase : backdropBase.on("click", () => onClose);

  return h.div.class("contents").children(
    backdrop,
    h.aside
      .attrs({
        "aria-label": options.title,
        "data-slot": "inspector-pane",
      })
      .class(
        cx(
          "flex min-h-0 flex-col overflow-hidden max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:w-full max-lg:rounded-t-xl max-lg:hairline-t max-lg:bg-popover max-lg:shadow-dialog lg:w-95 lg:shrink-0 lg:hairline-l lg:bg-surface-1",
          options.className,
        ),
      )
      .children(
        h.header
          .attr("data-slot", "inspector-header")
          .class(
            "hairline-b flex min-h-(--workspace-header-height) shrink-0 items-center justify-between gap-2 px-3.5 py-1.5",
          )
          .children(
            h.div
              .class("flex min-w-0 flex-1 items-center gap-2")
              .children(
                h.h2
                  .class("truncate text-ui font-semibold text-foreground")
                  .children(options.title),
                options.subtitle !== undefined &&
                  h.span
                    .class("truncate font-mono text-ui-xs text-ink-tertiary")
                    .children(options.subtitle),
              ),
            onClose !== undefined &&
              h.div
                .attr("data-slot", "inspector-close")
                .class("shrink-0")
                .children(
                  uiButton(h, {
                    ariaLabel: options.closeLabel ?? "Close inspector",
                    onPress: onClose,
                    size: "icon-xs",
                    variant: "ghost",
                  }).children(icon(h, X, "size-3.5")),
                ),
          ),
        options.actions !== undefined &&
          h.div
            .attr("data-slot", "inspector-actions")
            .class("hairline-b flex shrink-0 flex-wrap items-center gap-1.5 px-3.5 py-2")
            .children(options.actions),
        h.div
          .attr("data-slot", "inspector-body")
          .class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5")
          .children(options.body),
      ),
  );
};
