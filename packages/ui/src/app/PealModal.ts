import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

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
  md: "sm:max-w-[520px]",
  sm: "sm:max-w-sm",
};

/**
 * Nested-shell modal dialog built on `effect/ui/kit`'s `Dialog`:
 * outer `rounded-3xl` gray/obsidian-950 chrome with title + close pill wrapping an inner
 * `rounded-[20px]` white/obsidian-900 surface sheet. Full ARIA, focus trap, and Escape dismissal.
 */
export const PealModal = <
  M,
  C extends View.Children<M, never> = [],
  F extends View.Children<M, never> = [],
>(
  h: Html.H<M>,
  options: PealModalOptions<M, C, F>,
) => {
  const size = options.size ?? "md";
  const hasFooter = options.footer !== undefined && options.footer.length > 0;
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
        dialog.backdrop(
          h.div.class("fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] dark:bg-black/75"),
        ),
        dialog
          .viewport(
            h.div
              .attr("data-viewport-cap", "modal-safe-bottom")
              .class(
                "pointer-events-none fixed inset-0 z-50 flex items-end justify-center p-2 sm:items-center sm:p-4",
              ),
          )
          .children(
            dialog
              .popup(
                h.div
                  .attr("data-viewport-cap", "modal-panel")
                  .class(
                    cx(
                      "pointer-events-auto relative flex w-full flex-col gap-y-1 overflow-hidden rounded-3xl bg-gray-100 p-1 shadow-xl focus:outline-none dark:border dark:border-obsidian-800 dark:bg-obsidian-950 dark:shadow-black/70",
                      modalWidthClasses[size],
                    ),
                  ),
              )
              .children(
                h.header
                  .class("flex items-start justify-between gap-3 pt-1.5 pr-1.5 pb-1 pl-4")
                  .children(
                    dialog
                      .title(
                        h.h2.class(
                          "min-w-0 py-1 text-sm leading-snug font-medium text-balance text-gray-600 dark:text-obsidian-300",
                        ),
                      )
                      .children(options.title),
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
                            cx(
                              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-obsidian-400",
                              isSubmitting
                                ? "cursor-not-allowed opacity-50"
                                : "cursor-pointer hover:bg-gray-200/80 hover:text-gray-800 dark:hover:bg-obsidian-800 dark:hover:text-white",
                            ),
                          )
                          .on("click", () => (isSubmitting ? undefined : options.onClose)),
                      )
                      .children(PealIcon(h, pealIcons.x, "h-4 w-4")),
                  ),
                h.div
                  .class(
                    "flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] bg-white dark:bg-obsidian-900",
                  )
                  .children(
                    options.description !== undefined &&
                      h.div
                        .class("border-b border-gray-100 px-6 pt-5 pb-4 dark:border-obsidian-800")
                        .children(
                          dialog
                            .description(
                              h.p.class(
                                "text-sm leading-relaxed text-gray-500 dark:text-obsidian-400",
                              ),
                            )
                            .children(options.description),
                        ),
                    h.div
                      .class("flex-1 space-y-4 overflow-y-auto px-6 py-5")
                      .children(options.children),
                    hasFooter &&
                      options.footer !== undefined &&
                      h.footer
                        .class(
                          "flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 px-6 py-4 dark:border-obsidian-800",
                        )
                        .children(options.footer),
                  ),
              ),
          ),
      ) ?? h.text(""),
  });
};
