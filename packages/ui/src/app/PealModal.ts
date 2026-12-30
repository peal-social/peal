import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";
import { pealKbd } from "./PealKbd.ts";

export type PealModalSize = "sm" | "md" | "lg";

export interface PealModalOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
> {
  readonly children: C;
  readonly description?: string;
  readonly dismissOnEscape?: boolean;
  readonly dismissOnOutsidePress?: boolean;
  readonly footer?: F;
  readonly key?: string;
  readonly onClose: M;
  readonly open: boolean;
  readonly size?: PealModalSize;
  readonly submitting?: boolean;
  readonly title: string;
}

const modalWidthClasses: Readonly<Record<PealModalSize, string>> = {
  lg: "sm:max-w-2xl",
  md: "sm:max-w-[540px]",
  sm: "sm:max-w-[400px]",
};

/** Single-layer elevated dialog sheet built on `effect/ui/kit`'s `Dialog`. */
export const pealModal = <
  M,
  C extends View.Children<M, never> = [],
  F extends View.Children<M, never> = [],
>(
  h: Html.H<M>,
  options: PealModalOptions<M, C, F>,
) => {
  const size = options.size ?? "md";
  const hasFooter = options.footer !== undefined && options.footer.length > 0;
  const hasBody = options.children.some(Boolean);
  const isSubmitting = options.submitting === true;
  const dismissOnOutsidePress = options.dismissOnOutsidePress ?? true;
  const dismissOnEscape = options.dismissOnEscape ?? true;

  return Dialog(h, {
    key: options.key ?? "peal-modal",
    onEmit: {
      RequestedClose: ({ reason }) => {
        if (reason === "close-press" || isSubmitting) {
          return undefined;
        }
        if (!dismissOnOutsidePress && reason === "outside-press") {
          return undefined;
        }
        if (!dismissOnEscape && (reason === "escape-key" || reason === "close-watcher")) {
          return undefined;
        }
        return options.onClose;
      },
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: {
      disablePointerDismissal: isSubmitting || !dismissOnOutsidePress,
      modal: true,
      open: options.open,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(h.div.class("motion-backdrop fixed inset-0 z-50 bg-ui-bg-overlay")),
        dialog
          .viewport(
            h.div
              .attr("data-viewport-cap", "modal-safe-bottom")
              .class(
                "pointer-events-none fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-start sm:pt-16",
              ),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attr("data-viewport-cap", "modal-panel")
                  .class(
                    cx(
                      "motion-dialog pointer-events-auto relative flex w-full flex-col overflow-hidden rounded-lg border border-ui-border-base bg-ui-bg-base shadow-elevation-modal outline-hidden",
                      modalWidthClasses[size],
                    ),
                  ),
              )
              .children(
                h.header
                  .class("flex shrink-0 items-start justify-between gap-x-4 px-6 py-4")
                  .children(
                    h.div
                      .class("min-w-0 flex-1")
                      .children(
                        dialog.title(h.h2.class("h2-core text-ui-fg-base")).children(options.title),
                        options.description !== undefined &&
                          dialog
                            .description(
                              h.p.class("mt-0.5 txt-small text-pretty text-ui-fg-subtle"),
                            )
                            .children(options.description),
                      ),
                    h.div.class("flex shrink-0 items-center gap-x-2").children(
                      dismissOnEscape && pealKbd(h, { keys: "esc" }),
                      dialog
                        .close(
                          h.button
                            .attrs({
                              "aria-busy": isSubmitting ? "true" : undefined,
                              "aria-label": "Close modal",
                              "data-slot": "dialog-close",
                              disabled: isSubmitting ? "" : undefined,
                            })
                            .class(
                              "inline-flex h-7 w-7 pointer-coarse:-my-2.5 pointer-coarse:-mr-2.5 cursor-pointer items-center justify-center rounded-md text-ui-fg-subtle transition-fg hover:bg-ui-button-transparent-hover hover:text-ui-fg-base focus-visible:outline-none focus-visible:shadow-buttons-neutral-focus disabled:cursor-not-allowed disabled:opacity-50",
                            )
                            .on("click", () => (isSubmitting ? undefined : options.onClose)),
                        )
                        .children(pealIcon(h, pealIcons.x, "h-4 w-4")),
                    ),
                  ),
                hasBody &&
                  h.div
                    .class(
                      "min-h-0 flex-1 overflow-y-auto border-t border-ui-border-base px-6 py-4",
                    )
                    .children(options.children),
                hasFooter &&
                  options.footer !== undefined &&
                  h.footer
                    .class(
                      "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-ui-border-base px-6 py-4",
                    )
                    .children(options.footer),
              ),
          ),
      ) ?? h.text(""),
  });
};
