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
      RequestedClose: ({ reason }) => (reason === "close-press" ? undefined : options.onClose),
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
                          .class(
                            "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/15 dark:focus-visible:ring-zinc-400/25 cursor-pointer",
                          )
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
