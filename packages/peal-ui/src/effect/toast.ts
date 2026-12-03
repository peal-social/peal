import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { ToasterRelay, ToastProvider } from "effect/ui/kit";
import { X } from "lucide";

import { cn } from "../lib/utils";
import { icon } from "./icon";

/**
 * Wraps the app root in Effect UI's `ToastProvider` + `ToasterRelay`,
 * rendering toasts inside a `region` named "Notifications".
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
                  element: h.div.class(
                    cn(
                      "bg-popover text-popover-foreground pointer-events-auto relative overflow-hidden rounded-xl border p-3 text-sm shadow-md",
                      toast.type === "error"
                        ? "border-destructive/30"
                        : "border-border"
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
                              element: h.p.class("font-medium"),
                              toast,
                            })
                            .children(toast.title),
                        toast.description !== undefined &&
                          tp
                            .description({
                              element: h.p.class(
                                "mt-0.5 text-xs text-muted-foreground"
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
                              "rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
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
