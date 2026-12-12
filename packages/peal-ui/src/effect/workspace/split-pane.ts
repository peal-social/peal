import { Effect, Queue, Schema, Stream } from "effect";
import { Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Drawer } from "effect/ui/kit";
import { X } from "lucide";
import { inspectorWideQuery } from "../../lib/design-tokens";
import { cx } from "../cx";
import { icon } from "../icon";
import { buttonClasses, uiButton } from "../primitives";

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

const inspectorViewportStream = Stream.callback<boolean>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      if (typeof globalThis.matchMedia !== "function") {
        return () => {};
      }

      const query = globalThis.matchMedia(inspectorWideQuery);
      const emit = (wide: boolean) => {
        Queue.offerUnsafe(queue, !wide);
      };
      const listener = (event: MediaQueryListEvent) => {
        emit(event.matches);
      };

      query.addEventListener("change", listener);
      emit(query.matches);

      return () => {
        query.removeEventListener("change", listener);
      };
    }),
    (stop) => Effect.sync(stop),
  ),
);

const InspectorViewportMsg = UiSchema.TaggedEnum({
  ChangedViewport: { narrow: Schema.Boolean },
});

const InspectorViewport = Html.component({
  message: InspectorViewportMsg,
  model: Schema.Boolean,
  name: "PealInspectorViewport",
  props: Schema.Struct({}),
  restore: false,
}).make({
  init: () => false,
  parts: (_p, narrow) => ({ narrow }),
  subscriptions: () => [
    Subscription.make("inspector-viewport", "lg", () =>
      inspectorViewportStream.pipe(
        Stream.map((narrow) => InspectorViewportMsg.ChangedViewport({ narrow })),
      ),
    ),
  ],
  update: {
    ChangedViewport: ($, { narrow }) => ($.model === narrow ? $.model : $.set(narrow)),
  },
});

/**
 * Collapsible inspector pane: a `380px` right-hand `<aside>` pane from `lg`
 * (`1024px`) up and a modal `Drawer` bottom sheet (`role="dialog"`,
 * `aria-modal="true"`, `z-50`, focus trap/restore, `holdModal`, swipe-down,
 * topmost Escape, and backdrop dismissal when `onClose` is provided) below
 * `lg`. Keeps its `43px` header clean (title, subtitle, and Close `X` button)
 * and renders any action buttons in a dedicated wrapping strip below the header
 * so narrow viewports never crush the title or overflow horizontally.
 */
export const uiInspectorPane = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key?: string;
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
  const closeLabel = options.closeLabel ?? "Close inspector";
  const hasActions =
    options.actions !== undefined && options.actions !== false && options.actions !== null;
  const paneKey = options.key ?? "inspector-pane";

  return InspectorViewport(h, {
    key: paneKey,
    props: {},
    view: ({ narrow }) => {
      if (!narrow) {
        return h.aside
          .attrs({
            "aria-label": options.title,
            "data-slot": "inspector-pane",
          })
          .class(
            cx(
              "hidden min-h-0 flex-col overflow-hidden lg:flex lg:w-95 lg:shrink-0 lg:hairline-l lg:bg-surface-1",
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
                        .class("truncate text-ui-xs tabular-nums text-ink-tertiary")
                        .children(options.subtitle),
                  ),
                onClose !== undefined &&
                  h.div
                    .attr("data-slot", "inspector-close")
                    .class("shrink-0")
                    .children(
                      uiButton(h, {
                        ariaLabel: closeLabel,
                        onPress: onClose,
                        size: "icon-xs",
                        variant: "ghost",
                      }).children(icon(h, X, "size-3.5")),
                    ),
              ),
            hasActions &&
              h.div
                .attr("data-slot", "inspector-actions")
                .class("hairline-b flex shrink-0 flex-wrap items-center gap-1.5 px-3.5 py-2")
                .children(options.actions),
            h.div
              .attr("data-slot", "inspector-body")
              .class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5")
              .children(options.body),
          );
      }

      return Drawer(h, {
        key: `${paneKey}-drawer`,
        onEmit: (event) =>
          event._tag === "RequestedClose" && onClose !== undefined ? onClose : undefined,
        props: {
          disablePointerDismissal: onClose === undefined,
          modal: true,
          open: true,
          swipeDirection: "down",
        },
        view: (drawer) =>
          drawer.portal(h.div)?.children(
            drawer.backdrop(
              h.div.attr("data-slot", "inspector-backdrop").class("modal-backdrop z-50"),
            ),
            drawer
              .viewport(
                h.div
                  .attr("data-slot", "inspector-viewport")
                  .class("fixed inset-0 z-50 flex items-end justify-center"),
              )
              .children(
                drawer
                  .popup(
                    h.div
                      .attrs({
                        "data-side": "bottom",
                        "data-slot": "inspector-pane",
                      })
                      .class(
                        cx(
                          "overlay-motion relative flex min-h-0 w-full flex-col overflow-hidden rounded-t-overlay hairline-t bg-popover text-popover-foreground shadow-dialog outline-none",
                          options.className,
                        ),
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
                            drawer
                              .title(h.h2.class("truncate text-ui font-semibold text-foreground"))
                              .children(options.title),
                            options.subtitle !== undefined &&
                              h.span
                                .class("truncate text-ui-xs tabular-nums text-ink-tertiary")
                                .children(options.subtitle),
                          ),
                        onClose !== undefined &&
                          h.div
                            .attr("data-slot", "inspector-close")
                            .class("shrink-0")
                            .children(
                              drawer
                                .close(
                                  h.button
                                    .attrs({
                                      "aria-label": closeLabel,
                                      "data-size": "icon-xs",
                                      "data-slot": "button",
                                    })
                                    .class(buttonClasses("ghost", "icon-xs")),
                                )
                                .children(icon(h, X, "size-3.5")),
                            ),
                      ),
                    hasActions &&
                      h.div
                        .attr("data-slot", "inspector-actions")
                        .class(
                          "hairline-b flex shrink-0 flex-wrap items-center gap-1.5 px-3.5 py-2",
                        )
                        .children(options.actions),
                    drawer
                      .content(
                        h.div
                          .attr("data-slot", "inspector-body")
                          .class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5"),
                      )
                      .children(options.body),
                  ),
              ),
          ) ?? h.div.class("hidden"),
      });
    },
  });
};
