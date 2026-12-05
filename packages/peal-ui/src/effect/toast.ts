import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ToasterRelay, ToastProvider } from "effect/ui/kit";
import { X } from "lucide";

import { cx } from "./cx";
import { icon } from "./icon";

const toastBorderClass = (type: string | undefined): string => {
  if (type === "error") {
    return "border-destructive/40";
  }

  if (type === "success") {
    return "border-success/35";
  }

  return "border-hairline-strong";
};

/**
 * Wraps the app root in Effect UI's `ToastProvider` + `ToasterRelay`,
 * rendering toasts on Peal's floating overlay surface (`--popover` +
 * `--shadow-overlay`) inside a `region` named "Notifications".
 */
const withToasts = <Msg, R = never>(
  h: Html.H<Msg>,
  content: View.Content<Msg, R>
) =>
  ToastProvider(h, {
    props: { timeout: 5000 },
    view: (tp) =>
      h.div.class("contents").children(
        ToasterRelay(h, {}),
        content,
        tp
          .viewport(
            h.div
              .attrs({
                "aria-label": "Notifications",
                "data-slot": "toaster",
                role: "region",
              })
              .class(
                "pointer-events-none fixed right-4 bottom-14 z-50 flex w-full max-w-sm flex-col gap-2"
              )
          )
          .children(
            ...tp.toasts.map((toast) =>
              tp
                .root({
                  element: h.div
                    .attr("data-slot", "toast")
                    .class(
                      cx(
                        "bg-popover text-popover-foreground shadow-overlay pointer-events-auto relative overflow-hidden rounded-lg border p-3 text-sm",
                        toastBorderClass(toast.type)
                      )
                    ),
                  toast,
                })
                .children(
                  h.div
                    .class("flex items-start justify-between gap-2")
                    .children(
                      h.div.class("min-w-0 flex-1").children(
                        toast.title !== undefined &&
                          tp
                            .title({
                              element: h.p.class("font-medium text-foreground"),
                              toast,
                            })
                            .children(toast.title),
                        toast.description !== undefined &&
                          tp
                            .description({
                              element: h.p.class(
                                "mt-0.5 text-xs text-muted-foreground tabular-nums"
                              ),
                              toast,
                            })
                            .children(toast.description)
                      ),
                      tp
                        .close({
                          element: h.button
                            .attr("aria-label", "Close")
                            .class(
                              "cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            ),
                          toast,
                        })
                        .children(icon(h, X, "size-3.5"))
                    )
                )
            )
          )
      ),
  });

export { withToasts };
