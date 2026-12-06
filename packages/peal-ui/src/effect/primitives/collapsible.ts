import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Collapsible } from "effect/ui/kit";
import { ChevronRight } from "lucide";
import { cx } from "../cx";
import { icon } from "../icon";

/**
 * Controlled collapsible section backed by `effect/ui/kit` `Collapsible`
 * (`data-open`, `data-closed`, `data-panel-open`, ARIA `aria-expanded`).
 */
export const uiCollapsible = <Msg, C extends View.Children<Msg> = []>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly onToggle: (open: boolean) => Msg;
    readonly title: string;
    readonly count?: number | string;
    readonly disabled?: boolean;
    readonly className?: string;
    readonly triggerClassName?: string;
    readonly panelClassName?: string;
    readonly children?: C;
  },
) =>
  Collapsible(h, {
    key: options.key,
    onEmit: {
      Settled: () => undefined,
      Toggled: ({ open }) => options.onToggle(open),
    },
    props: {
      ...(options.disabled !== undefined ? { disabled: options.disabled } : {}),
      open: options.open,
    },
    view: (collapsible) =>
      collapsible
        .root(h.div.attr("data-slot", "collapsible").class(cx("flex flex-col", options.className)))
        .children(
          collapsible
            .trigger(
              h.button
                .attrs({
                  "data-slot": "collapsible-trigger",
                  type: "button",
                })
                .class(
                  cx(
                    "group/collapsible flex h-7 w-full cursor-pointer items-center gap-1 rounded-lg px-1.5 text-ui-xs font-medium text-ink-tertiary outline-none select-none transition-colors duration-150 hover:text-ink-muted focus-visible:ring-1 focus-visible:ring-brand-focus/40 disabled:pointer-events-none disabled:opacity-50",
                    options.triggerClassName,
                  ),
                ),
            )
            .children(
              icon(
                h,
                ChevronRight,
                "size-3 shrink-0 transition-transform duration-100 group-data-[panel-open]/collapsible:rotate-90",
              ),
              h.span.class("truncate").children(options.title),
              options.count !== undefined &&
                h.span
                  .class("ml-auto font-mono text-xs tabular-nums text-ink-tertiary")
                  .children(String(options.count)),
            ),
          collapsible
            .panel(
              h.div
                .attr("data-slot", "collapsible-panel")
                .class(cx("flex flex-col gap-0.5 pt-0.5", options.panelClassName)),
            )
            ?.children(options.children ?? []),
        ),
  });
