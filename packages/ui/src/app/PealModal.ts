import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { cx } from "../tokens/cx.ts";

export type PealModalSize = "sm" | "md" | "lg";

export interface PealModalOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
> {
  readonly children: C;
  readonly closeOnEscape?: boolean;
  readonly description?: string;
  readonly footer?: F;
  readonly key?: string;
  readonly onClose: M;
  readonly open: boolean;
  readonly size?: PealModalSize;
  readonly title: string;
}

const modalWidthClasses: Readonly<Record<PealModalSize, string>> = {
  lg: "sm:max-w-xl",
  md: "sm:max-w-[448px]",
  sm: "sm:max-w-sm",
};

const closeButtonClass =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer";

/**
 * Centered minimalist modal dialog (bottom-sheet style on mobile) built on `effect/ui/kit`'s `Dialog`.
 * Provides top-layer rendering, focus trap/restoration, non-focusable backdrop, `aria-labelledby`/
 * `aria-describedby`, and Escape/outside-press dismissal.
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

  return Dialog(h, {
    key: options.key ?? "peal-modal",
    onEmit: {
      RequestedClose: ({ reason }) => {
        if (reason === "close-press") {
          return undefined;
        }

        if (reason === "escape-key" && options.closeOnEscape === false) {
          return undefined;
        }

        return options.onClose;
      },
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: {
      modal: true,
      open: options.open,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(
          h.div.class("fixed inset-0 z-50 bg-zinc-100/60 backdrop-blur-md dark:bg-black/65"),
        ),
        dialog
          .viewport(
            h.div.class(
              "pointer-events-none fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4",
            ),
          )
          .children(
            dialog
              .popup(
                h.div.class(
                  cx(
                    "pointer-events-auto relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-xl shadow-zinc-950/12 focus:outline-none sm:rounded-2xl dark:shadow-black/70",
                    modalWidthClasses[size],
                  ),
                ),
              )
              .children(
                h.header
                  .class(
                    "flex items-start justify-between gap-3 border-b border-border bg-card px-6 py-4",
                  )
                  .children(
                    h.div
                      .class("min-w-0 space-y-1")
                      .children(
                        dialog
                          .title(
                            h.h2.class(
                              "text-[16px] font-semibold tracking-[-0.015em] text-foreground",
                            ),
                          )
                          .children(options.title),
                        options.description !== undefined &&
                          dialog
                            .description(
                              h.p.class("text-[13px] leading-relaxed text-muted-foreground"),
                            )
                            .children(options.description),
                      ),
                    dialog
                      .close(
                        h.button
                          .attrs({
                            "aria-label": "Close modal",
                            "data-slot": "dialog-close",
                          })
                          .class(closeButtonClass)
                          .on("click", options.onClose),
                      )
                      .children("×"),
                  ),
                h.div
                  .class("flex-1 space-y-4 overflow-y-auto bg-sidebar px-6 py-5")
                  .children(options.children),
                hasFooter &&
                  options.footer !== undefined &&
                  h.footer
                    .class(
                      "flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-6 py-3.5",
                    )
                    .children(options.footer),
              ),
          ),
      ) ?? h.text(""),
  });
};

export interface PealDrawerOptions<
  M,
  C extends View.Children<M> = [],
  F extends View.Children<M> = [],
  P extends View.Children<M> = [],
> {
  readonly children: C;
  readonly closeAriaLabel?: string;
  readonly closeOnEscape?: boolean;
  readonly footer?: F;
  readonly headerPrefix?: P;
  readonly key?: string;
  readonly maxWidthClass?: string;
  readonly onClose: M;
  readonly open: boolean;
  readonly title: string;
}

/**
 * Right-anchored slide-over drawer built on `effect/ui/kit`'s `Dialog`.
 * Guarantees focus trap, focus restoration, non-focusable backdrop, `aria-labelledby`, and Escape close.
 */
export const PealDrawer = <
  M,
  C extends View.Children<M, never> = [],
  F extends View.Children<M, never> = [],
  P extends View.Children<M, never> = [],
>(
  h: Html.H<M>,
  options: PealDrawerOptions<M, C, F, P>,
) =>
  Dialog(h, {
    key: options.key ?? "peal-drawer",
    onEmit: {
      RequestedClose: ({ reason }) => {
        if (reason === "close-press") {
          return undefined;
        }

        if (reason === "escape-key" && options.closeOnEscape === false) {
          return undefined;
        }

        return options.onClose;
      },
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    props: {
      modal: true,
      open: options.open,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog.backdrop(
          h.div.class("fixed inset-0 z-50 bg-zinc-100/60 backdrop-blur-md dark:bg-black/65"),
        ),
        dialog
          .viewport(h.div.class("pointer-events-none fixed inset-0 z-50 flex justify-end"))
          .children(
            dialog
              .popup(
                h.div.class(
                  cx(
                    "pointer-events-auto relative flex h-full w-full flex-col border-l border-border bg-background shadow-2xl focus:outline-none",
                    options.maxWidthClass ?? "max-w-5xl",
                  ),
                ),
              )
              .children(
                h.header
                  .class(
                    "flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-6",
                  )
                  .children(
                    h.div
                      .class("flex min-w-0 items-center gap-2.5 text-[14px]")
                      .children(
                        options.headerPrefix !== undefined && options.headerPrefix,
                        dialog
                          .title(h.h2.class("truncate font-semibold text-foreground"))
                          .children(options.title),
                      ),
                    dialog
                      .close(
                        h.button
                          .attrs({
                            "aria-label": options.closeAriaLabel ?? "Close drawer",
                            "data-slot": "dialog-close",
                          })
                          .class(closeButtonClass)
                          .on("click", options.onClose),
                      )
                      .children("×"),
                  ),
                h.div.class("flex-1 overflow-y-auto px-5 py-6 md:px-7").children(options.children),
                options.footer !== undefined && options.footer,
              ),
          ),
      ) ?? h.text(""),
  });
